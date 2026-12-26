"""SmartSave wallet service.

Moves money between a user's main wallet, normal savings and strict savings
inside one PostgreSQL transaction. Every balance row involved is locked with
SELECT ... FOR UPDATE, amounts use Decimal (never float), and an optional
`reference` makes a transfer idempotent: sending the same reference twice
moves the money only once, so callers can safely retry.
"""

import os
import sys
import threading
import time
import uuid
import logging
from contextlib import contextmanager
from datetime import datetime, timezone
from decimal import Decimal, ROUND_HALF_UP
from typing import Dict, Any, Optional

from pydantic import BaseModel, ConfigDict, Field, field_validator
from fastapi import FastAPI, HTTPException
from fastapi.responses import JSONResponse
from dotenv import load_dotenv
import psycopg2
import psycopg2.errors
from psycopg2.extras import RealDictCursor
from psycopg2.pool import ThreadedConnectionPool
import uvicorn

# Only this service's own .env (not a .env further up, which may set PORT for the API).
load_dotenv(os.path.join(os.path.dirname(os.path.abspath(__file__)), ".env"))

logging.basicConfig(level=logging.INFO, format="%(asctime)s [%(levelname)s] %(message)s")
logger = logging.getLogger("smartsave-wallet-server")

MAX_AMOUNT = Decimal("1000000000")
POOL_SIZE = int(os.getenv("WALLET_DB_POOL_SIZE", "10"))
# Longest a transfer waits for a free database connection (less if its deadline is sooner).
DB_WAIT_S = float(os.getenv("WALLET_DB_WAIT_S", "10"))
CENT = Decimal("0.01")

# account name -> (table, walletType label used in the Transaction table)
ACCOUNTS = {
    "MAIN_WALLET": ("Wallet", "MAIN"),
    "NORMAL_SAVINGS": ("NormalSavings", "SAVINGS"),
    "STRICT_SAVINGS": ("StrictSavings", "STRICT"),
}
EXTERNAL = "EXTERNAL"


def database_url() -> str:
    url = os.getenv("DATABASE_URL")
    if not url:
        logger.error("DATABASE_URL is not set. Copy .env.example and set it before starting the wallet service.")
        sys.exit(1)
    # psycopg2 does not understand Prisma's ?schema=public parameter
    return url.split("?")[0]


# ── Errors ─────────────────────────────────────────────────────────

class TransferError(Exception):
    status_code = 400


class AccountNotFound(TransferError):
    status_code = 404


class InsufficientFunds(TransferError):
    status_code = 409


class DeadlinePassed(TransferError):
    """The caller's deadline passed before the transfer could commit. Nothing was applied."""
    status_code = 504


class ServiceBusy(TransferError):
    """Every database connection stayed in use for too long. Nothing was applied."""
    status_code = 503


# ── Request / response models ─────────────────────────────────────

class TransferRequest(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    userId: str = Field(..., min_length=1, max_length=191)
    amount: Decimal = Field(..., description="Amount to move, up to 2 decimal places")
    fromWallet: str = Field(..., alias="from")
    toWallet: str = Field(..., alias="to")
    transactionType: str = Field("TRANSFER", description="TRANSFER, WITHDRAWAL or DEPOSIT")
    description: Optional[str] = Field(None, max_length=200)
    reference: Optional[str] = Field(None, max_length=191, description="Idempotency key")
    deadlineMs: Optional[int] = Field(
        None, gt=0,
        description="Unix time in ms. The transfer is never committed after it, so once it has "
                    "passed the caller knows for sure whether the money moved.",
    )

    @field_validator("amount")
    @classmethod
    def check_amount(cls, value: Decimal) -> Decimal:
        if not value.is_finite() or value <= 0:
            raise ValueError("amount must be greater than zero")
        if value > MAX_AMOUNT:
            raise ValueError("amount is too large")
        if value != value.quantize(CENT):
            raise ValueError("amount can have at most 2 decimal places")
        return value.quantize(CENT, rounding=ROUND_HALF_UP)

    @field_validator("fromWallet", "toWallet")
    @classmethod
    def check_account(cls, value: str) -> str:
        if value not in ACCOUNTS and value != EXTERNAL:
            raise ValueError(f"unknown account {value}")
        return value

    @field_validator("transactionType")
    @classmethod
    def check_type(cls, value: str) -> str:
        if value not in ("TRANSFER", "WITHDRAWAL", "DEPOSIT"):
            raise ValueError("transactionType must be TRANSFER, WITHDRAWAL or DEPOSIT")
        return value


class TransferResponse(BaseModel):
    success: bool
    duplicate: bool = False
    transactionId: str
    walletBalance: float
    strictSavingsBalance: float
    normalSavingsBalance: float
    message: str


# ── Database helpers ───────────────────────────────────────────────

class BoundedPool:
    """A connection pool that waits for a free connection.

    psycopg2's ThreadedConnectionPool raises "connection pool exhausted" at once
    when every connection is in use, so more parallel requests than connections
    failed with 500. Here callers wait their turn, up to a time limit.
    """

    def __init__(self, size: int, dsn: str):
        self._pool = ThreadedConnectionPool(1, size, dsn, connect_timeout=5)
        self._free = threading.BoundedSemaphore(size)

    def getconn(self, wait_s: float = DB_WAIT_S):
        if not self._free.acquire(timeout=max(wait_s, 0)):
            raise ServiceBusy("The wallet service is busy. Nothing was applied.")
        try:
            return self._pool.getconn()
        except Exception:
            self._free.release()
            raise

    def putconn(self, conn) -> None:
        try:
            self._pool.putconn(conn)
        finally:
            self._free.release()


_pool: Optional[BoundedPool] = None
_pool_lock = threading.Lock()


def get_pool() -> BoundedPool:
    global _pool
    if _pool is None:
        with _pool_lock:
            if _pool is None:
                _pool = BoundedPool(POOL_SIZE, database_url())
    return _pool


@contextmanager
def db_connection(wait_s: float = DB_WAIT_S):
    pool = get_pool()
    conn = pool.getconn(wait_s)
    try:
        yield conn
    finally:
        # Never hand a connection with an open transaction back to the pool.
        if conn.closed == 0 and conn.get_transaction_status() != psycopg2.extensions.TRANSACTION_STATUS_IDLE:
            conn.rollback()
        pool.putconn(conn)


def _now() -> datetime:
    return datetime.now(timezone.utc).replace(tzinfo=None)


LABELS = {"MAIN_WALLET": "your wallet", "NORMAL_SAVINGS": "normal savings", "STRICT_SAVINGS": "strict savings"}


def _label(account: str) -> str:
    """Account name as the app shows it, for messages and history."""
    return LABELS.get(account, account.replace("_", " ").lower())


def _lock_balance(cursor, account: str, user_id: str) -> Decimal:
    table, _ = ACCOUNTS[account]
    cursor.execute(f'SELECT balance FROM "{table}" WHERE "userId" = %s FOR UPDATE;', (user_id,))
    row = cursor.fetchone()
    if not row:
        raise AccountNotFound(f"No {_label(account).removeprefix('your ')} account found for this user")
    return Decimal(row["balance"])


def _insert_transaction(cursor, *, user_id, txn_type, direction, amount, description, wallet_type,
                        reference=None, transfer_id=None) -> str:
    txn_id = str(uuid.uuid4())
    now = _now()
    cursor.execute(
        """
        INSERT INTO "Transaction" (id, "userId", type, direction, amount, currency, description,
                                   status, "walletType", reference, "transferId", "createdAt", "updatedAt")
        VALUES (%s, %s, %s, %s, %s, 'USD', %s, 'COMPLETED', %s, %s, %s, %s, %s);
        """,
        (txn_id, user_id, txn_type, direction, amount, description, wallet_type, reference, transfer_id, now, now),
    )
    return txn_id


def _insert_notification(cursor, user_id: str, title: str, message: str) -> None:
    now = _now()
    cursor.execute(
        """
        INSERT INTO "Notification" (id, "userId", type, title, message, read, "createdAt", "updatedAt")
        VALUES (%s, %s, 'SUCCESS', %s, %s, false, %s, %s);
        """,
        (str(uuid.uuid4()), user_id, title, message, now, now),
    )


def _read_balances(cursor, user_id: str) -> Dict[str, float]:
    cursor.execute(
        """
        SELECT
          (SELECT balance FROM "Wallet" WHERE "userId" = %s) AS wallet,
          (SELECT balance FROM "StrictSavings" WHERE "userId" = %s) AS strict,
          (SELECT balance FROM "NormalSavings" WHERE "userId" = %s) AS normal;
        """,
        (user_id, user_id, user_id),
    )
    row = cursor.fetchone() or {}
    return {
        "walletBalance": float(row.get("wallet") or 0),
        "strictSavingsBalance": float(row.get("strict") or 0),
        "normalSavingsBalance": float(row.get("normal") or 0),
    }


def _apply_transfer(cursor, req: TransferRequest) -> str:
    """Runs inside an open transaction. Returns the id of the first transaction row."""
    src, dst = req.fromWallet, req.toWallet
    if src == dst:
        raise TransferError("source and destination must be different")
    if src == EXTERNAL and dst == EXTERNAL:
        raise TransferError("source and destination cannot both be EXTERNAL")

    amount = req.amount
    user_id = req.userId

    # Lock every involved row in a fixed order so two concurrent transfers
    # between the same accounts cannot deadlock.
    involved = sorted(a for a in (src, dst) if a != EXTERNAL)
    balances = {account: _lock_balance(cursor, account, user_id) for account in involved}

    if src != EXTERNAL and balances[src] < amount:
        raise InsufficientFunds(f"Not enough money in {_label(src)}. Available: ${balances[src]:.2f}")

    now = _now()
    for account in involved:
        table, _ = ACCOUNTS[account]
        delta = -amount if account == src else amount
        cursor.execute(
            f'UPDATE "{table}" SET balance = balance + %s, "updatedAt" = %s WHERE "userId" = %s;',
            (delta, now, user_id),
        )
    if dst == "STRICT_SAVINGS":
        cursor.execute(
            'UPDATE "StrictSavings" SET "totalSaved" = "totalSaved" + %s WHERE "userId" = %s;',
            (amount, user_id),
        )

    if src == EXTERNAL:
        txn_id = _insert_transaction(
            cursor, user_id=user_id, txn_type=req.transactionType, direction="CREDIT", amount=amount,
            description=req.description or "Added money", wallet_type=ACCOUNTS[dst][1], reference=req.reference,
        )
        _insert_notification(cursor, user_id, "Money added", f"Added ${amount:.2f} to {_label(dst)}.")
    elif dst == EXTERNAL:
        txn_id = _insert_transaction(
            cursor, user_id=user_id, txn_type=req.transactionType, direction="DEBIT", amount=amount,
            description=req.description or "Sent money", wallet_type=ACCOUNTS[src][1], reference=req.reference,
        )
        _insert_notification(cursor, user_id, "Money sent", f"Sent ${amount:.2f} from {_label(src)}.")
    else:
        is_transfer = req.transactionType == "TRANSFER"
        # Both rows of a move between the user's own accounts share a transferId,
        # so history can show them as one line.
        transfer_id = str(uuid.uuid4())
        txn_id = _insert_transaction(
            cursor, user_id=user_id, txn_type="TRANSFER_OUT" if is_transfer else req.transactionType,
            direction="DEBIT", amount=amount, description=req.description or f"Moved to {_label(dst)}",
            wallet_type=ACCOUNTS[src][1], reference=req.reference, transfer_id=transfer_id,
        )
        _insert_transaction(
            cursor, user_id=user_id, txn_type="TRANSFER_IN" if is_transfer else req.transactionType,
            direction="CREDIT", amount=amount, description=req.description or f"Moved from {_label(src)}",
            wallet_type=ACCOUNTS[dst][1], transfer_id=transfer_id,
        )
        _insert_notification(cursor, user_id, "Transfer done", f"Moved ${amount:.2f} from {_label(src)} to {_label(dst)}.")
    return txn_id


def _ms_left(req: TransferRequest) -> Optional[int]:
    if req.deadlineMs is None:
        return None
    return req.deadlineMs - int(time.time() * 1000)


def execute_db_transfer(req: TransferRequest) -> Dict[str, Any]:
    left = _ms_left(req)
    # Wait for a connection no longer than the caller waits for us, but at least
    # a moment, so a retry after the deadline can still look up its reference.
    wait_s = DB_WAIT_S if left is None else min(DB_WAIT_S, max(left / 1000, 1.0))
    with db_connection(wait_s) as conn:
        with conn.cursor(cursor_factory=RealDictCursor) as cursor:
            if req.reference:
                cursor.execute('SELECT id FROM "Transaction" WHERE reference = %s;', (req.reference,))
                existing = cursor.fetchone()
                if existing:
                    conn.rollback()
                    return _duplicate_result(cursor, req, existing["id"])
            left = _ms_left(req)
            if left is not None:
                if left <= 0:
                    raise DeadlinePassed("Deadline passed before the transfer started. Nothing was applied.")
                # Do not wait for row locks longer than the caller will wait for us.
                cursor.execute("SELECT set_config('lock_timeout', %s, true);", (f"{left}ms",))
            try:
                txn_id = _apply_transfer(cursor, req)
                left = _ms_left(req)
                if left is not None and left <= 0:
                    raise DeadlinePassed("Deadline passed before the transfer could commit. Nothing was applied.")
                conn.commit()
            except psycopg2.errors.UniqueViolation:
                # Another request with the same reference committed first.
                conn.rollback()
                cursor.execute('SELECT id FROM "Transaction" WHERE reference = %s;', (req.reference,))
                existing = cursor.fetchone()
                if not existing:
                    raise
                return _duplicate_result(cursor, req, existing["id"])
            except psycopg2.errors.LockNotAvailable:
                conn.rollback()
                raise DeadlinePassed("Timed out waiting for the account. Nothing was applied.")
            except Exception:
                conn.rollback()
                raise
            result = _read_balances(cursor, req.userId)
            conn.rollback()  # close the read-only transaction
    return {"success": True, "duplicate": False, "transactionId": txn_id, "message": "Transfer committed.", **result}


def _duplicate_result(cursor, req: TransferRequest, txn_id: str) -> Dict[str, Any]:
    result = _read_balances(cursor, req.userId)
    cursor.connection.rollback()
    logger.info("Transfer with reference %s already done; not applied again.", req.reference)
    return {"success": True, "duplicate": True, "transactionId": txn_id, "message": "Already processed.", **result}


# ── HTTP API ───────────────────────────────────────────────────────

app = FastAPI(title="SmartSave Wallet Service", version="1.1.0")


@app.post("/transfer", response_model=TransferResponse)
def transfer_endpoint(req: TransferRequest):
    # Plain `def` so FastAPI runs this blocking DB work in a thread pool.
    try:
        return TransferResponse(**execute_db_transfer(req))
    except TransferError as e:
        # A TransferError is always raised before commit: "applied": false tells
        # the caller for sure that no money moved.
        return JSONResponse(status_code=e.status_code, content={"detail": str(e), "applied": False})
    except psycopg2.OperationalError as e:
        logger.error("Database unavailable: %s", e)
        raise HTTPException(status_code=503, detail="Database unavailable")


@app.get("/health")
def health():
    try:
        with db_connection(wait_s=2) as conn:
            with conn.cursor() as cursor:
                cursor.execute("SELECT 1;")
            conn.rollback()
        return {"status": "UP", "database": "UP", "timestamp": _now().isoformat()}
    except Exception as e:  # noqa: BLE001 - health must never raise
        logger.warning("Health check: database not reachable: %s", e)
        return JSONResponse(status_code=503, content={"status": "DOWN", "database": "DOWN"})


def build_mcp():
    """Optional MCP (stdio) interface with the same transfer tool."""
    from mcp.server.fastmcp import FastMCP

    mcp = FastMCP("Wallet-Server")

    @mcp.tool()
    def execute_transfer(userId: str, amount: float, from_wallet: str, to_wallet: str,
                         transaction_type: str = "TRANSFER", reference: Optional[str] = None) -> dict:
        """Move money between a user's accounts atomically in PostgreSQL."""
        try:
            req = TransferRequest(userId=userId, amount=Decimal(str(amount)), fromWallet=from_wallet,
                                  toWallet=to_wallet, transactionType=transaction_type, reference=reference)
            return execute_db_transfer(req)
        except Exception as e:  # noqa: BLE001
            return {"success": False, "error": str(e)}

    return mcp


if __name__ == "__main__":
    if len(sys.argv) > 1 and sys.argv[1] == "mcp":
        build_mcp().run()
    else:
        uvicorn.run(app, host="0.0.0.0", port=int(os.getenv("PORT", "5003")))

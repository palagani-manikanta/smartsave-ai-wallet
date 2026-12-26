import os
import sys
import time
import uuid
import unittest
from concurrent.futures import ThreadPoolExecutor
from decimal import Decimal

from pydantic import ValidationError

sys.path.append(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from app import TransferRequest  # noqa: E402


def make_request(**overrides):
    data = {"userId": "user_test", "amount": "150.00", "from": "STRICT_SAVINGS", "to": "MAIN_WALLET"}
    data.update(overrides)
    return TransferRequest(**data)


class TestTransferRequestModel(unittest.TestCase):
    def test_valid_request(self):
        req = make_request()
        self.assertEqual(req.amount, Decimal("150.00"))
        self.assertEqual(req.fromWallet, "STRICT_SAVINGS")
        self.assertEqual(req.toWallet, "MAIN_WALLET")
        self.assertEqual(req.transactionType, "TRANSFER")

    def test_rejects_zero_and_negative(self):
        for bad in ("0", "-50", "-0.01"):
            with self.assertRaises(ValidationError):
                make_request(amount=bad)

    def test_rejects_more_than_two_decimals(self):
        with self.assertRaises(ValidationError):
            make_request(amount="10.001")

    def test_rejects_unknown_account(self):
        with self.assertRaises(ValidationError):
            make_request(**{"from": "CRYPTO"})

    def test_rejects_unknown_type(self):
        with self.assertRaises(ValidationError):
            make_request(transactionType="STEAL")


DB_URL = os.getenv("DATABASE_URL")


def now_ms() -> int:
    return int(time.time() * 1000)


@unittest.skipUnless(DB_URL, "DATABASE_URL not set; skipping database tests")
class TestTransfersAgainstDatabase(unittest.TestCase):
    """Runs against a real PostgreSQL database that has the Prisma schema applied."""

    @classmethod
    def setUpClass(cls):
        from app import db_connection, execute_db_transfer, InsufficientFunds, AccountNotFound, DeadlinePassed

        cls.db_connection = staticmethod(db_connection)
        cls.transfer = staticmethod(execute_db_transfer)
        cls.InsufficientFunds = InsufficientFunds
        cls.AccountNotFound = AccountNotFound
        cls.DeadlinePassed = DeadlinePassed

    def setUp(self):
        self.user_id = f"test_{uuid.uuid4().hex[:12]}"
        with self.db_connection() as conn, conn.cursor() as cur:
            cur.execute(
                'INSERT INTO "User" (id, "firstName", "lastName", email, "updatedAt") VALUES (%s, %s, %s, %s, now());',
                (self.user_id, "Test", "User", f"{self.user_id}@example.test"),
            )
            for table in ("Wallet", "NormalSavings", "StrictSavings"):
                cur.execute(
                    f'INSERT INTO "{table}" (id, "userId", balance, "updatedAt") VALUES (%s, %s, 0, now());',
                    (str(uuid.uuid4()), self.user_id),
                )
            conn.commit()

    def tearDown(self):
        with self.db_connection() as conn, conn.cursor() as cur:
            cur.execute('DELETE FROM "User" WHERE id = %s;', (self.user_id,))
            conn.commit()

    def balances(self):
        with self.db_connection() as conn, conn.cursor() as cur:
            out = {}
            for table in ("Wallet", "NormalSavings", "StrictSavings"):
                cur.execute(f'SELECT balance FROM "{table}" WHERE "userId" = %s;', (self.user_id,))
                out[table] = cur.fetchone()[0]
            conn.rollback()
            return out

    def count_transactions(self):
        with self.db_connection() as conn, conn.cursor() as cur:
            cur.execute('SELECT count(*) FROM "Transaction" WHERE "userId" = %s;', (self.user_id,))
            n = cur.fetchone()[0]
            conn.rollback()
            return n

    def req(self, amount, src, dst, **kw):
        return TransferRequest(userId=self.user_id, amount=amount, fromWallet=src, toWallet=dst, **kw)

    def test_deposit_then_move_to_savings(self):
        self.transfer(self.req("100.00", "EXTERNAL", "MAIN_WALLET", transactionType="DEPOSIT"))
        result = self.transfer(self.req("40.25", "MAIN_WALLET", "STRICT_SAVINGS"))
        self.assertEqual(result["walletBalance"], 59.75)
        self.assertEqual(result["strictSavingsBalance"], 40.25)
        b = self.balances()
        self.assertEqual(b["Wallet"], Decimal("59.75"))
        self.assertEqual(b["StrictSavings"], Decimal("40.25"))
        # 1 deposit row + 2 transfer rows
        self.assertEqual(self.count_transactions(), 3)
        # The two transfer rows share a transferId; the deposit has none.
        with self.db_connection() as conn, conn.cursor() as cur:
            cur.execute('SELECT type, "transferId" FROM "Transaction" WHERE "userId" = %s;', (self.user_id,))
            rows = dict(cur.fetchall())
            conn.rollback()
        self.assertIsNone(rows["DEPOSIT"])
        self.assertIsNotNone(rows["TRANSFER_OUT"])
        self.assertEqual(rows["TRANSFER_OUT"], rows["TRANSFER_IN"])

    def test_insufficient_funds_changes_nothing(self):
        self.transfer(self.req("10.00", "EXTERNAL", "MAIN_WALLET", transactionType="DEPOSIT"))
        with self.assertRaises(self.InsufficientFunds):
            self.transfer(self.req("10.01", "MAIN_WALLET", "NORMAL_SAVINGS"))
        b = self.balances()
        self.assertEqual(b["Wallet"], Decimal("10.00"))
        self.assertEqual(b["NormalSavings"], Decimal("0.00"))
        self.assertEqual(self.count_transactions(), 1)

    def test_same_reference_moves_money_once(self):
        self.transfer(self.req("100.00", "EXTERNAL", "STRICT_SAVINGS", transactionType="DEPOSIT"))
        first = self.transfer(self.req("30.00", "STRICT_SAVINGS", "MAIN_WALLET", transactionType="WITHDRAWAL", reference=f"ref-{self.user_id}"))
        second = self.transfer(self.req("30.00", "STRICT_SAVINGS", "MAIN_WALLET", transactionType="WITHDRAWAL", reference=f"ref-{self.user_id}"))
        self.assertFalse(first["duplicate"])
        self.assertTrue(second["duplicate"])
        self.assertEqual(first["transactionId"], second["transactionId"])
        self.assertEqual(self.balances()["StrictSavings"], Decimal("70.00"))

    def test_parallel_withdrawals_never_overdraw(self):
        self.transfer(self.req("50.00", "EXTERNAL", "MAIN_WALLET", transactionType="DEPOSIT"))

        def attempt(_):
            try:
                self.transfer(self.req("10.00", "MAIN_WALLET", "EXTERNAL", transactionType="WITHDRAWAL"))
                return True
            except self.InsufficientFunds:
                return False

        with ThreadPoolExecutor(max_workers=8) as pool:
            results = list(pool.map(attempt, range(12)))
        self.assertEqual(sum(results), 5)
        self.assertEqual(self.balances()["Wallet"], Decimal("0.00"))

    def test_parallel_same_reference_applies_once(self):
        self.transfer(self.req("100.00", "EXTERNAL", "STRICT_SAVINGS", transactionType="DEPOSIT"))
        ref = f"race-{self.user_id}"

        def attempt(_):
            return self.transfer(self.req("25.00", "STRICT_SAVINGS", "MAIN_WALLET", transactionType="WITHDRAWAL", reference=ref))

        with ThreadPoolExecutor(max_workers=6) as pool:
            results = list(pool.map(attempt, range(6)))
        self.assertEqual(sum(1 for r in results if not r["duplicate"]), 1)
        self.assertEqual(self.balances()["StrictSavings"], Decimal("75.00"))
        self.assertEqual(self.balances()["Wallet"], Decimal("25.00"))

    def test_deadline_in_the_past_applies_nothing(self):
        self.transfer(self.req("100.00", "EXTERNAL", "STRICT_SAVINGS", transactionType="DEPOSIT"))
        with self.assertRaises(self.DeadlinePassed):
            self.transfer(self.req("30.00", "STRICT_SAVINGS", "MAIN_WALLET", transactionType="WITHDRAWAL",
                                   reference=f"late-{self.user_id}", deadlineMs=now_ms() - 1))
        self.assertEqual(self.balances()["StrictSavings"], Decimal("100.00"))
        self.assertEqual(self.count_transactions(), 1)

    def test_deadline_passes_while_waiting_for_a_lock(self):
        """The caller gives up at the deadline; the transfer must not commit later."""
        self.transfer(self.req("100.00", "EXTERNAL", "STRICT_SAVINGS", transactionType="DEPOSIT"))
        with self.db_connection() as blocker, blocker.cursor() as cur:
            cur.execute('SELECT balance FROM "StrictSavings" WHERE "userId" = %s FOR UPDATE;', (self.user_id,))
            started = time.monotonic()
            with ThreadPoolExecutor(max_workers=1) as pool:
                pending = pool.submit(self.transfer, self.req(
                    "30.00", "STRICT_SAVINGS", "MAIN_WALLET", transactionType="WITHDRAWAL",
                    reference=f"blocked-{self.user_id}", deadlineMs=now_ms() + 500))
                time.sleep(1.0)  # hold the lock past the deadline
                blocker.rollback()
                with self.assertRaises(self.DeadlinePassed):
                    pending.result(timeout=5)
            self.assertLess(time.monotonic() - started, 3)
        self.assertEqual(self.balances()["StrictSavings"], Decimal("100.00"))
        self.assertEqual(self.count_transactions(), 1)

    def test_retry_after_the_deadline_still_reports_a_committed_transfer(self):
        self.transfer(self.req("100.00", "EXTERNAL", "STRICT_SAVINGS", transactionType="DEPOSIT"))
        ref = f"done-{self.user_id}"
        first = self.transfer(self.req("30.00", "STRICT_SAVINGS", "MAIN_WALLET", transactionType="WITHDRAWAL",
                                       reference=ref, deadlineMs=now_ms() + 5000))
        again = self.transfer(self.req("30.00", "STRICT_SAVINGS", "MAIN_WALLET", transactionType="WITHDRAWAL",
                                       reference=ref, deadlineMs=now_ms() - 1))
        self.assertTrue(again["duplicate"])
        self.assertEqual(first["transactionId"], again["transactionId"])
        self.assertEqual(self.balances()["StrictSavings"], Decimal("70.00"))

    def test_more_parallel_transfers_than_database_connections(self):
        """More requests at once than the pool has connections: they wait their turn, none fail."""
        from fastapi.testclient import TestClient
        from app import app, POOL_SIZE

        self.transfer(self.req("100.00", "EXTERNAL", "MAIN_WALLET", transactionType="DEPOSIT"))
        client = TestClient(app)
        body = {"userId": self.user_id, "amount": "1.00", "from": "MAIN_WALLET", "to": "NORMAL_SAVINGS",
                "deadlineMs": now_ms() + 10000}
        n = POOL_SIZE * 3
        with ThreadPoolExecutor(max_workers=n) as pool:
            codes = list(pool.map(lambda _: client.post("/transfer", json=body).status_code, range(n)))
        self.assertEqual(codes, [200] * n)
        self.assertEqual(self.balances()["NormalSavings"], Decimal(n))

    def test_no_free_connection_before_the_deadline_applies_nothing(self):
        """If every connection stays busy past the deadline, the answer says nothing was applied."""
        from fastapi.testclient import TestClient
        from app import app, get_pool, POOL_SIZE

        self.transfer(self.req("100.00", "EXTERNAL", "MAIN_WALLET", transactionType="DEPOSIT"))
        held = [get_pool().getconn() for _ in range(POOL_SIZE)]
        try:
            res = TestClient(app).post("/transfer", json={
                "userId": self.user_id, "amount": "5.00", "from": "MAIN_WALLET", "to": "NORMAL_SAVINGS",
                "deadlineMs": now_ms() + 300})
        finally:
            for conn in held:
                get_pool().putconn(conn)
        self.assertEqual(res.status_code, 503)
        self.assertIs(res.json()["applied"], False)
        self.assertEqual(self.balances()["Wallet"], Decimal("100.00"))

    def test_missing_account(self):
        with self.assertRaises(self.AccountNotFound):
            self.transfer(TransferRequest(userId="nobody", amount="1.00", fromWallet="EXTERNAL", toWallet="MAIN_WALLET"))


if __name__ == "__main__":
    unittest.main()

# SmartSave AI Wallet

A savings wallet with three accounts: a main wallet, normal savings, and strict savings.
Money in strict savings can only come out if you upload a bill for an essential expense
(medical, rent, utilities, education, insurance and similar). The server reads the bill
with OCR, classifies it, and approves or refuses the withdrawal.

This started as a team hackathon project. All money in it is pretend money; there is no
bank connection.

## Run it (one command)

You need Docker. No accounts or API keys are needed.

```bash
docker compose up --build
```

Then open http://localhost:3000 and click **Continue as demo user**.

This runs in **demo mode**: there is one shared demo account that starts with $1,000.
Sample bills to upload are in [`demo/`](demo/):

| File | Result |
|------|--------|
| `hospital_bill.png.txt`, `electricity_bill.png.txt`, `rent_receipt.png.txt` | approved |
| `shopping_receipt.png.txt`, `gaming_invoice.png.txt` | blocked |

You can also upload a real photo or scan (PNG, JPG) or a PDF with a text layer.

## What works

Checked end to end with `scripts/smoke-test.sh` (API) and `scripts/ui-smoke.mjs` (browser):

- Sign in (demo mode, or real accounts with Clerk)
- Wallet, normal savings and strict savings balances
- Add money to the wallet, move money into and out of normal savings, lock money in strict savings
- Strict withdrawal: start a request, upload a bill, OCR + classification, approve or block
- History of all transactions, including blocked withdrawals
- Notifications, mark all as read

Money safety:

- Every transfer runs in one PostgreSQL transaction with row locks; balances use exact decimals
- A strict withdrawal is approved by the server only. The browser cannot approve its own request
- Uploading twice, or a retry after a timeout, cannot pay out twice (idempotency key)
- If the OCR, AI or wallet service is down, the API returns an error and no money moves

## How it is built

```
Browser ──> Next.js web app (:3000) ──/api/v1──> Express API (:5000) ──> PostgreSQL
                                                       │
                              ┌────────────────────────┼────────────────────────┐
                              v                        v                        v
                     OCR service (:5001)      AI service (:5002)      Wallet service (:5003)
                     Tesseract + OpenCV       Gemini, or keyword      moves money in
                     reads the bill           rules without a key     PostgreSQL
```

| Folder | What it is |
|--------|-----------|
| `apps/web` | Next.js 15, Tailwind, Zustand, Clerk |
| `server` | Express, Prisma, zod, PostgreSQL |
| `mcp/ocr-server` | FastAPI, Tesseract, OpenCV, pypdf |
| `mcp/ai-server` | FastAPI, Google Gemini (optional) with a keyword fallback |
| `mcp/wallet-server` | FastAPI, psycopg2 |

The three Python services can also run as MCP tools over stdio: `python app.py mcp`.

API reference: http://localhost:5000/api-docs

## Environment variables

Copy `.env.example` to `.env` and change what you need. Docker Compose reads `.env`.
Without a `.env`, Compose uses demo mode and a local database password.

| Variable | Used by | What it does |
|----------|---------|--------------|
| `DEMO_MODE` | API | `true` lets the token `demo` act as the shared demo user. Off unless set. Do not turn it on for anything public. |
| `NEXT_PUBLIC_DEMO_MODE` | web (build time) | `true` shows the demo sign-in and runs without Clerk |
| `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB` | Compose | Database login |
| `DATABASE_URL` | API, wallet service | PostgreSQL connection (for running without Docker) |
| `CLERK_SECRET_KEY` | API, web | Clerk secret key (real sign-in) |
| `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` | web (build time) | Clerk publishable key (real sign-in) |
| `GEMINI_API_KEY` | AI service | Optional. Without it the keyword rules are used |
| `GEMINI_MODEL` | AI service | Default `gemini-2.5-flash` |
| `OCR_SERVICE_URL`, `AI_SERVICE_URL`, `WALLET_SERVICE_URL` | API | Where the Python services are. Defaults are localhost |
| `SERVICE_TIMEOUT_MS` | API | Timeout for each call to a Python service. Default 15000 |
| `CORS_ORIGIN` | API | Browser origins allowed to call the API directly |
| `RATE_LIMIT_PER_15_MIN` | API | Requests per IP per 15 minutes. Default 600 |
| `API_PROXY_URL` | web (build time) | Where Next.js forwards `/api/v1`. Default `http://localhost:5000` |
| `TESSERACT_CMD` | OCR service | Path to `tesseract.exe` on Windows if it is not on PATH |

### Use real accounts (Clerk) and Gemini

1. Create a Clerk application and copy its keys.
2. In `.env` set `DEMO_MODE=false`, `NEXT_PUBLIC_DEMO_MODE=false`,
   `CLERK_SECRET_KEY` and `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY`.
3. Optional: set `GEMINI_API_KEY`.
4. `docker compose up --build` (the web app must be rebuilt when `NEXT_PUBLIC_*` values change).

Real users start with $0 and add money with "Add money" (simulated).

## Run without Docker (for development)

Needs Node 20+, Python 3.10+, Tesseract and PostgreSQL.

```bash
cp .env.example .env            # then set DATABASE_URL to your PostgreSQL
for s in ocr-server ai-server wallet-server; do pip install -r mcp/$s/requirements.txt; done
./start-dev.sh                   # Linux / macOS
```

On Windows, `start-dev.ps1` opens one window per service. Each service reads its own env
file (`server/.env`, `apps/web/.env.local`, `mcp/<service>/.env`).

## Tests

```bash
npm ci
npm run typecheck
npm test                                   # API tests, needs DATABASE_URL to a test database
cd mcp/wallet-server && python -m pytest   # same for ocr-server and ai-server
./scripts/smoke-test.sh                    # against a running stack in demo mode
```

GitHub Actions runs all of these, plus `docker compose up` with the smoke test, on every push.

## Limits (demo only)

- No real bank or card. "Add money" and "Send money" only change numbers in the database.
- In demo mode everyone shares one account.
- The keyword rules are simple. They look for words like "hospital" or "rent". A bill for one
  thing can approve a withdrawal of a different amount; the amount on the bill is shown but
  not compared with the withdrawal.
- Scanned PDFs without a text layer are not read; upload them as images instead.
- The strict savings lock end date and threshold are stored and shown, but withdrawals do not
  depend on them. Every strict withdrawal needs a bill.

Design notes from the hackathon are in [`docs/blueprint`](docs/blueprint/) and
[`BLUEPRINT.md`](BLUEPRINT.md). They describe the original plan, not everything in them
was built.

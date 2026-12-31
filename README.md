# SmartSave AI Wallet

A savings wallet with three accounts: a main wallet, normal savings, and strict savings.
Money in strict savings can only come out if you upload a bill for an essential expense
(medical, rent, utilities, education, insurance and similar). The server reads the bill
with OCR, classifies it, and approves or refuses the withdrawal.

This started as a team hackathon project. All money in it is pretend money; there is no
bank connection.

<table>
  <tr>
    <td><img src="docs/screenshots/home.png" width="200" alt="Home: total, three accounts and recent activity"></td>
    <td><img src="docs/screenshots/strict-savings.png" width="200" alt="Strict savings: locked balance and lock end date"></td>
    <td><img src="docs/screenshots/withdrawal-approved.png" width="200" alt="A withdrawal approved with a hospital bill"></td>
    <td><img src="docs/screenshots/withdrawal-blocked.png" width="200" alt="A withdrawal blocked for a gaming invoice"></td>
  </tr>
</table>

<img src="docs/screenshots/home-desktop.png" width="640" alt="Home on a laptop screen, with the main links in the top bar">

Screenshots of the demo, taken by `scripts/screenshots.mjs` from the running app.

## Run it (one command)

You need Docker. No accounts or API keys are needed.

```bash
docker compose up --build
```

Then open http://localhost:3000 and click **Continue as demo user**.

This runs in **demo mode**: there is one shared demo account that starts with $1,000.
The **Reset demo** link in the yellow banner puts it back to the start.
Sample bills to upload are in [`demo/`](demo/):

| File | Total on the bill | Result |
|------|------|--------|
| `hospital_bill.png.txt` | $750.00 | approved |
| `rent_receipt.png.txt` | $1,200.00 | approved |
| `electricity_bill.png.txt` | $145.20 | approved |
| `shopping_receipt.png.txt` | $599.99 | blocked |
| `gaming_invoice.png.txt` | $59.99 | blocked |
| `pharmacy_receipt.png` | $20.20 | approved (read by Tesseract OCR) |
| `concert_ticket_scan.pdf` | $194.50 | blocked (scanned PDF, read by Tesseract OCR) |

The `.txt` bills are read as plain text. The PNG and the scanned PDF go through real OCR;
they are made by `scripts/make-demo-receipts.py`.

A bill is only approved if its total is at least the amount you withdraw, and each bill can
back one withdrawal. Use **Reset demo** to use the same bills again.

You can also upload your own photo or scan (PNG, JPG) or a PDF, with or without a text layer.
Photos taken at a slight angle (up to about 20 degrees) are straightened before OCR.

## What works

Checked end to end with `scripts/smoke-test.sh` (API) and `scripts/ui-smoke.mjs` (browser):

- Sign in (demo mode, or real accounts with Clerk)
- Wallet, normal savings and strict savings balances
- Add money to the wallet, move money into and out of normal savings, lock money in strict savings
- Strict withdrawal while the lock runs: start a request, upload a bill, OCR + classification,
  approve or block. A request waiting for a bill is kept after a page reload and can be
  finished or cancelled from the withdraw page
- Strict withdrawal after the lock end date: paid out at once, no bill needed
- History of all transactions, including blocked withdrawals. A move between two of your
  own accounts shows as one line. In one account's history (Wallet, Savings, Strict, or the
  History filter) a move shows `-` if money left that account and `+` if it came in
- Notifications: new ones are marked when you open the page, clear all (asks first)
- Every page checks sign-in on the server and sends you to `/sign-in` if you are signed out

Money safety:

- Every transfer runs in one PostgreSQL transaction with row locks; balances use exact decimals
- Many transfers at once wait their turn for a database connection instead of failing
  (the smoke test sends 30 at the same time)
- A strict withdrawal is approved by the server only. The browser cannot approve its own request
- Uploading twice, or a retry after a timeout, cannot pay out twice (idempotency key)
- Add money, send money, savings in and out, locking in strict savings, and starting a strict
  withdrawal accept an `Idempotency-Key` header. The web app sends one with each of these. If the
  answer is lost and you press the button again, the same key goes out and the money moves only
  once (a repeated strict withdrawal start returns the same request, or its result). The web app
  keeps the key for 15 minutes in the tab's sessionStorage, so this also holds after a reload. The
  same key with a different amount gets 409. Calls without the header work as before
- Each transfer has a deadline; the wallet service never commits after it. If a payout gets no
  answer, the API waits for the deadline and then looks it up, so a withdrawal is never shown as
  blocked or pending when the money did move
- If the OCR, AI or wallet service is down, the API returns an error and no money moves
- A bill with no total, or a total smaller than the withdrawal, is refused
- The same file cannot back two withdrawals (a unique index on the file's SHA-256)
- Open strict withdrawal requests together can never ask for more than the strict balance
  (checked under a row lock, so parallel requests cannot slip past)
- The lock end date can only be moved later, never earlier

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
| `CLERK_JWT_KEY` | API | Optional. Clerk's PEM public key; the API then checks tokens without calling Clerk. One line, `\n` for line breaks |
| `CLERK_AUTHORIZED_PARTIES` | API | Optional, comma separated. Web app origins allowed to use the API; tokens from other sites are refused |
| `GEMINI_API_KEY` | AI service | Optional. Without it the keyword rules are used |
| `GEMINI_MODEL` | AI service | Default `gemini-2.5-flash` |
| `GEMINI_TIMEOUT_S`, `GEMINI_BUDGET_S` | AI service | Seconds for one Gemini call (default 20) and for all attempts on one bill (default 30). After that the keyword rules answer |
| `OCR_SERVICE_URL`, `AI_SERVICE_URL`, `WALLET_SERVICE_URL` | API | Where the Python services are. Defaults are localhost |
| `SERVICE_TIMEOUT_MS` | API | Timeout for each call to a Python service. Default 15000 |
| `TRANSFER_DEADLINE_GRACE_MS` | API | Extra wait after a transfer deadline before checking if it went through. Default 2000 |
| `CORS_ORIGIN` | API | Browser origins allowed to call the API directly |
| `RATE_LIMIT_PER_15_MIN` | API | Requests per IP per 15 minutes. Default 600 |
| `API_PROXY_URL` | web (build time) | Where Next.js forwards `/api/v1`. Default `http://localhost:5000` |
| `TESSERACT_CMD` | OCR service | Path to `tesseract.exe` on Windows if it is not on PATH |
| `OCR_MAX_PDF_PAGES` | OCR service | Pages of a scanned PDF to OCR. Default 5 |
| `WALLET_DB_POOL_SIZE` | wallet service | Database connections it keeps open. Default 10 |
| `WALLET_DB_WAIT_S` | wallet service | Seconds a transfer waits for a free connection when all are busy. Default 10 |

### Use real accounts (Clerk) and Gemini

1. Create a Clerk application and copy its keys.
2. In `.env` set `DEMO_MODE=false`, `NEXT_PUBLIC_DEMO_MODE=false`,
   `CLERK_SECRET_KEY` and `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY`.
3. Recommended: set `CLERK_AUTHORIZED_PARTIES` to your web app's origin (for example
   `http://localhost:3000`). Optional: `CLERK_JWT_KEY` to check tokens without calling Clerk.
4. Optional: set `GEMINI_API_KEY`.
5. `docker compose up --build` (the web app must be rebuilt when `NEXT_PUBLIC_*` values change).

Real users start with $0 and add money with "Add money" (simulated).

## Run without Docker (for development)

Needs Node 20+, Python 3.10+, Tesseract and PostgreSQL.

```bash
cp .env.example .env            # then set DATABASE_URL to your PostgreSQL
for s in ocr-server ai-server wallet-server; do pip install -r mcp/$s/requirements.txt; done
./start-dev.sh                   # Linux / macOS
```

On Windows, `start-dev.ps1` does the same steps and opens one window per service. It has
not been tested on a Windows machine yet.

## Tests

```bash
npm ci
npm run typecheck
npm test                                   # API tests, needs DATABASE_URL to a test database
cd mcp/wallet-server && python -m pytest   # same for ocr-server and ai-server
./scripts/smoke-test.sh                    # against a running stack in demo mode
```

The API tests also cover real sign-in with `DEMO_MODE` off (`server/tests/auth.test.ts`): tokens
in Clerk's format, signed with a test key, checked through `CLERK_JWT_KEY`. They check that bad
tokens are refused and that two users cannot see or touch each other's money. This tests the API
side only; signing in on a real Clerk instance has not been tried yet.

GitHub Actions runs all of these, plus `docker compose up` with the API smoke test and the
browser smoke test (`scripts/ui-smoke.mjs`), on every push.

## Limits (demo only)

- No real bank or card. "Add money" and "Send money" only change numbers in the database.
- In demo mode everyone shares one account.
- Without Gemini, the keyword rules are simple. They score words like "hospital", "rent" or
  "concert" and pick the strongest category; a tie is refused. The `.txt` demo bills even say
  "classified as essential" in their text. Common receipt words such as "fee", "tax" or "VISA"
  do not count.
- The bill total is read with simple patterns ("Total Due", "Amount", or the largest number).
  A photo that OCR reads badly may be refused for "no total found". Straightening was tested on
  generated photos (tilt, shadow, slight perspective, blur), not yet on real phone photos.
- The "same bill" check compares exact file bytes. A re-saved or re-photographed copy of a bill
  is a different file.
- For scanned PDFs only the first 5 pages are read (`OCR_MAX_PDF_PAGES`).
- OCR confidence is reported but does not change the decision on its own.
- The withdrawal threshold is stored but not used. (The original plan let amounts above it skip
  the check, which would make the lock easy to get around.)

Design notes from the hackathon are in [`docs/blueprint`](docs/blueprint/) and
[`BLUEPRINT.md`](BLUEPRINT.md). They describe the original plan, not everything in them
was built.

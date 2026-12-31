# Progress

Work log. Read this first before continuing.

Nights 1 to 9 were on `smartsave-fix` (pull request #3). From night 10 each night has its
own branch `smartsave-YYYY-MM-DD-<topic>` and one pull request. While an earlier pull
request is still open, the new branch starts from it.

## Night 1 (2026-12-18)

Branch created from `master` (the remote has no `main` branch, only `master`).
The branches `feat/demo-mode-ui` and `fix/env-example-and-secrets` were read for context
and not changed. Some ideas from them were reused (pin `mcp<2`, server decides
withdrawals, no invented OCR text), but this branch does not contain their commits.

### Done

- **Install and build**: one root `package-lock.json` for the npm workspaces (`npm ci`
  failed before). Server build resolves `@/` aliases so `node dist/server.js` runs.
  Python services pin `mcp<2` (mcp 2.x broke all three). First Prisma migration committed.
- **Secrets**: removed the Clerk secret and publishable keys from `apps/web/env-bootstrap.ts`
  and `app/layout.tsx`, and the database password from `mcp/wallet-server/app.py`.
  Everything is read from env vars and documented in `.env.example`.
  The old Clerk keys are still in git history: **rotate them in Clerk**.
- **Docker Compose**: `docker compose up --build` starts all 6 services healthy, runs
  migrations, and works with no keys (demo mode). Verified with both smoke tests.
- **Demo mode**: `DEMO_MODE` (API) and `NEXT_PUBLIC_DEMO_MODE` (web). Off unless set.
  Replaces the old `mock_<id>` and `dev_bypass` bypasses, which let anyone act as any user.
- **Strict withdrawals**: the server decides after OCR + AI. Before, the browser sent
  APPROVED and the server paid out. Claiming, idempotent payout, release on service failure.
- **Wallet service**: Decimal money, validation, idempotency key, fixed lock order,
  connection pool, 404/409/503 errors.
- **OCR service**: removed fake "image signature" matches and invented fallback text;
  reads `.txt`; no longer reads arbitrary server paths; safe temp files.
- **API**: env-based service URLs, timeouts and safe retries, zod validation, clear errors,
  uploads kept in memory (were saved to disk and served publicly at `/uploads`),
  user sync in one transaction (no longer deletes users with the same email).
- **Web**: all data from the API (no mock balances, nothing in localStorage), fresh Clerk
  token per call, loading and error states, server error messages in forms, Clerk's own
  sign-in/up components, demo sign-in page and banner. Upload page shows the server's
  decision; the client-side "demo simulation" that approved by itself is gone.
- **Cleanup**: removed duplicate `/strict-savings` page (redirects), unused `services/`,
  `mock-data.ts`, fake "AI insight" cards. Calmer UI (no glow/blur/emoji/AI badges).
- **Tests and CI**: 29 API tests (vitest + supertest + Postgres), 11 wallet, 9 OCR, 8 AI
  tests, `scripts/smoke-test.sh` (12 curl checks), `scripts/ui-smoke.mjs` (Playwright),
  and `.github/workflows/ci.yml` (build, typecheck, tests, compose end to end).
- **Docs**: honest README, accurate Swagger at `/api-docs`.

## Night 2 (2026-12-19)

Continued on `smartsave-fix` from commit baa1a17 (CI was green).

### Done

- **Bill total check**: OCR now says if a total was really found (`amountFound`). The API
  refuses a bill with no total, or a total smaller than the withdrawal, without calling the AI.
- **One bill, one withdrawal**: SHA-256 of each upload is stored. A partial unique index on
  `(userId, documentHash)` for VERIFYING/APPROVED rows blocks reuse, also for parallel uploads.
  Migration `20261219010000_document_hash`. The API returns 409 with `code: DOCUMENT_ALREADY_USED`
  and the request stays open so another bill can be uploaded.
- **Lock end date**: after it passes, a strict withdrawal is paid out at once with no bill. A
  failed payout is retried on the same request (same idempotency reference). The end date can
  only be moved later; before, it could be moved earlier, which would have unlocked the money.
- **Threshold**: decided to leave it unused (see README). The blueprint's "above threshold skips
  the check" rule was not added because it defeats the lock.
- **Demo reset**: `POST /api/v1/demo/reset` (demo mode only) and a Reset demo link in the banner.
  The smoke tests call it, so they can run again and again.
- **AI service**: moved from deprecated `google-generativeai` to `google-genai`. Gemini path now
  has tests with a fake client.
- **UI**: fixed a real bug: Tailwind v4 never read `tailwind.config.ts`, so `z-modal`, `z-nav`,
  `text-2xs` and `text-3xs` did not exist and the deposit modal was covered by the strict card.
  Savings pages rewritten plainly; removed fake "2.4% APY", hard-coded $10,000 goal, "AI Shield"
  badges, decorative circles and glows (the gradients were invalid CSS anyway); entry
  animations are short fades; history shows readable labels; modal has `role="dialog"`.
- Deleted unused `AIComponents.tsx` and `PageWrapper.tsx`.

### Tested tonight

- API tests: 41 passed (10 new for bill total, reuse, lock end date, end date rules; 2 for reset).
- Python: OCR 10, AI 12, wallet 11 passed.
- Typecheck web and API; `next build` (demo mode) and API build pass.
- Ran all 5 services on this machine with a local PostgreSQL 16:
  `scripts/smoke-test.sh` 14/14 checks, run twice in a row; `scripts/ui-smoke.mjs` 11 steps
  passed in Chromium. Lock-ended withdrawal and end-date rules also checked with curl.
- Docker: the daemon ran, but image builds here fail because Alpine's package mirror is behind
  this sandbox's TLS proxy. Not a repo problem; the CI compose job is the check for Docker.

### Still broken or not done

- Real Clerk sign-in was not tested end to end (no Clerk keys). Demo mode was tested.
- Gemini was not called for real (no key). The new client code is tested with a fake.
- `start-dev.ps1` (Windows) was not changed or tested.
- Scanned PDFs (no text layer) are not OCR'd.
- OCR confidence is a fixed 0.9 placeholder.
- History shows both sides of each internal transfer (for example a -$20 and a +$20
  "Withdrawal"). Correct, but could be grouped.
- Clerk warns that `createRouteMatcher` in middleware is deprecated.
- UI: Home, Wallet, Settings and Profile pages still have some framer-motion use and
  uppercase section labels. Not reviewed one by one yet.
- `docs/blueprint` describes the original plan and differs from the code in places.

### Next steps (in order)

1. Keep CI green (all 5 jobs passed on commit 4e6f501, including Docker Compose end to end).
2. Test real Clerk sign-in with test keys.
3. UI pass on Home, Wallet, Settings, Profile.
4. Group the two rows of an internal transfer in history.
5. Real OCR confidence from Tesseract word data; OCR for scanned PDFs.
6. Update or test `start-dev.ps1` on Windows.

## Night 3 (2026-12-20)

Continued from commit b795edf. Its CI run failed only because GitHub returned 503 during
`git checkout` (all jobs passed on the commit before, and b795edf only changed this file).

### Done

- **AI keyword rules (money bug)**: they took the first match and the essential rules
  included words found on almost any receipt ("fee", "tax", "visa", "policy", "ticket",
  "care", "er"). A concert ticket with a booking fee, a game receipt with sales tax, or a
  Gucci receipt with a return policy were all approved and unlocked strict savings. Now every
  category is scored, generic words are gone, and a tie is refused. Flights moved to Vacation,
  as the Gemini prompt already said. 9 new tests.
- **OCR**: real confidence (mean Tesseract word confidence; 1.0 for exact text) and a new
  `method` field ("text" or "ocr"). Scanned PDFs are rendered with pypdfium2 and OCR'd
  (first 5 pages). Damaged PDFs and images give 400, not 500.
- **Demo bills**: `demo/pharmacy_receipt.png` and `demo/concert_ticket_scan.pdf` (no text
  layer), made by `scripts/make-demo-receipts.py`, so the demo uses real OCR.
- **History**: a move between two of the user's own accounts is one line. New column
  `Transaction.transferId` (migration `20261220010000_transfer_id`, backfills older rows).
- **UI**: Home, Wallet, Settings, Profile and History rewritten plainly. Removed invented
  things: "change %" on balances, "SmartSave Pro/Premium/Verified/Level 3 Saver" badges, fake
  achievements, placeholder Receive QR, card number, and rows that did nothing (Security, Help,
  Privacy). Wallet "this month" stats were wrong (no date filter, counted a type never written);
  now "In/Out, last 30 days" from real rows. Notification cards use icons, not emoji.
- **Dead code**: removed about 950 unused lines (Feedback.tsx and unused components and
  animation variants).
- **start-dev.ps1**: now does the same steps as start-dev.sh (load .env, install, Prisma
  generate and migrate). Not tested on Windows.

### Tested tonight

- API tests 41 passed. Python: OCR 15, AI 21, wallet 11 passed. Typecheck, API build and
  `next build` (demo mode) pass.
- All 5 services on this machine with local PostgreSQL 16: `scripts/smoke-test.sh` 16/16
  checks (now includes the PNG receipt approved via Tesseract and the scanned PDF rejected),
  run 3 times. `scripts/ui-smoke.mjs` 15 steps passed in Chromium. Looked at screenshots of
  Home (dark and light), Wallet, History, Settings and Profile.
- Backfill migration checked on a scratch database with old-style rows.
- Docker images were not built here (same sandbox mirror problem as night 2). CI checks Docker.

### Still broken or not done

- Real Clerk sign-in not tested (no keys). Gemini not called for real (no key).
- `start-dev.ps1` not run on Windows.
- Clerk warns that `createRouteMatcher` in middleware is deprecated.
- Notifications, Savings overview and Strict pages were not reviewed again tonight.
- OCR of phone photos with shadows or skew is untested beyond the generated demo PNG.
- `docs/blueprint` describes the original plan and differs from the code in places.

### Next steps (in order)

1. Check CI on tonight's push (including the Docker Compose job, which installs pypdfium2).
2. Test real Clerk sign-in with test keys; fix the `createRouteMatcher` warning.
3. Test `start-dev.ps1` on Windows.
4. UI pass on Notifications, Savings overview, Strict savings pages.
5. Try OCR on a few real phone photos of bills (deskew if needed).

## Night 4 (2026-12-21)

Continued from commit fefdebc (CI was green on it, all jobs).

### Done

- **Clerk deprecation**: `createRouteMatcher` is gone. The `(dashboard)` layout is now a server
  component that redirects to `/sign-in` when there is no Clerk session (or no demo cookie in demo
  mode). Middleware only makes `auth()` work. The client layout moved to `components/layout/DashboardShell.tsx`.
- **Re-renders**: pages read the whole Zustand store, so any update re-rendered every page. New
  `useStoreFields(...)` picks fields with a shallow compare; all 8 pages use it.
- **OCR, tilted photos**: Tesseract read nothing from a bill photo turned 12 degrees. The skew is
  now measured (row profile of the ink, -20 to 20 degrees) and the image straightened first.
- **OCR, invented date**: a bill with no date got today's date. Now `null`. "2026-11 -03" is joined.
  The AI service accepts `null` merchant and date (it would have answered 422), and Gemini is
  told the date was not found.
- **UI**: Strict savings page rewritten plainly; it showed invented July/August 2026 dates when
  dates were missing. Notifications page keeps unread ones labelled "New", Clear all asks first,
  no "Real-time" claim. One `AccountCard` replaces three copies (one had a fake "**** 4291").
  History rows are no longer buttons that do nothing. Removed unused animation variants and CSS.
- **Wallet service text**: "Main Wallet"/"Strict Savings" became "your wallet"/"strict savings".

### Tested tonight

- API tests 41 passed. Python: OCR 19 (4 new), AI 22 (1 new), wallet 11 passed.
  The new tilted-photo test fails without the deskew step (checked).
- Typecheck, API build and `next build` (demo mode) pass. `next build` with Clerk mode and
  placeholder keys also passes; signed out, `/`, `/wallet` and `/savings/strict` redirect to
  `/sign-in` and no deprecation warning is printed.
- OCR on 8 generated photo-like bills (flat, 4/8/12 degree tilt, shadow, shadow + tilt,
  perspective, blur + tilt): before, 7 of 8 found the total and the 12 degree one read no words;
  now all 8 find the total and 12 or 13 of 13 key words. About 0.3 s each.
- All 5 services on this machine with PostgreSQL 16: `scripts/smoke-test.sh` 16/16;
  `scripts/ui-smoke.mjs` 15 steps (now also checks the Strict page figures, the "New" label, the
  bell count going to 0 and Clear all). Looked at screenshots of Strict savings, Notifications, Wallet.

### Still broken or not done

- Real Clerk sign-in not tested with real keys (only the signed-out redirect). Gemini not called for real.
- OCR straightening tested only on generated photos, not real phone photos.
- `start-dev.ps1` not run on Windows.
- Each strict withdrawal makes two notifications ("Document needed", then the result). Noisy but correct.
- `docs/blueprint` describes the original plan and differs from the code in places.

### Next steps (in order)

1. Keep CI green (all 5 jobs passed on commit 5f910c8, including Docker Compose end to end).
2. Real Clerk sign-in with test keys.
3. Try OCR on real phone photos of bills.
4. Test `start-dev.ps1` on Windows.
5. Consider dropping the "Document needed" notification (the upload page already says it).

## Night 5 (2026-12-22)

Continued from commit 5bbde23 (CI was green on it, all jobs).

### Done

- **Security update**: `npm audit` flagged Next.js 15.5.20 as critical (remote code execution,
  cache poisoning and SSRF advisories). Updated to 15.5.29, which clears every advisory against
  `next` itself. 15.5.31 also exists but was only 7 days old, so I chose the older patch.
  The image optimizer (`/_next/image`) is now off; the app has no `next/image`.
- **One notification per strict withdrawal**: the "Document needed" one is gone. The API test
  now checks there is exactly one notification after an approved withdrawal (it fails on the old code).
- **Split a deposit**: the two parts are worked out in whole cents, so they always add up to the
  amount typed (a goal like 500.555 could make them one cent too much). New UI smoke step.
- **Top bar total**: shows $1,025.00, not "$1.0K". Short form only from $100,000.
- **Dead styles**: deleted `tailwind.config.ts` (Tailwind v4 never read it), 9 unused animations,
  4 glow shadows, the `.glass` class, unused button variants and the purple hover glow, the
  unused `@tailwindcss/typography` package, and font weights 300 and 900. About 300 lines.
- **BLUEPRINT.md**: now says it is the original plan and points to the README.

### Tested tonight

- API tests 41 passed. Python: OCR 19, AI 22, wallet 11 passed. Typecheck web and API pass.
  `next build` (demo mode) and API build pass.
- All 5 services on this machine with PostgreSQL 16: `scripts/smoke-test.sh` 16/16;
  `scripts/ui-smoke.mjs` 15 steps passed (09-savings now also does a split deposit). Looked at
  screenshots of Home, Wallet, Savings and the approved withdrawal page.
- `pip-audit` on the three Python services: no known vulnerabilities.

### Still broken or not done

- Real Clerk sign-in not tested with real keys. Gemini not called for real.
- OCR straightening tested only on generated photos, not real phone photos.
- `start-dev.ps1` not run on Windows.
- `npm audit` still lists (none critical):
  - `zod` 3.x (high): memory use on huge arrays. The API's schemas have no arrays and the JSON
    body size is limited, so the risk here is low. The fix needs zod 4 (a breaking change).
  - `postcss` and `sharp` inside Next.js (high): `postcss` runs only at build time on our own CSS;
    `sharp` is only used by the image optimizer, which is now off. They go away with a later Next.js.
  - `swagger-jsdoc` (moderate, through `glob`): only reads our own route files at start up.

### Next steps (in order)

1. Keep CI green.
2. Real Clerk sign-in with test keys.
3. Move the API to zod 4 (clears the last high `npm audit` item in our own code).
4. Try OCR on real phone photos of bills.
5. Test `start-dev.ps1` on Windows.

## Night 6 (2026-12-23)

Continued from commit 85febb3 (CI was green on it, all jobs).

### Done

- **zod 3 -> 4** in the API. Clears the high `npm audit` advisory for zod. Same rules and the same
  error messages. 7 new API tests check the messages, the strict settings object, email and the
  cancel rule. They pass on both zod 3 and zod 4 (checked both).
- **sharp 0.34.5 -> 0.35.6** inside Next.js (lockfile only; Next 15.5.29 already allows it).
  Clears the high libvips advisories.
- **vitest 3 -> 4.1.12** (test only). vitest 3 pulled in `tinypool`, which had two critical
  advisories. No test or config change was needed. Note: `npm install` with npm 10.9 crashed
  ("Cannot read properties of null (reading 'edgesOut')") on this change, so the lockfile was
  made with npm 11.6.2. Plain `npm ci` with npm 10 installs it fine.
- **docs/blueprint/README.md**: says the files are the original plan and lists how the code differs.

### Tested tonight

- API tests 48 passed (41 before). Python: OCR 19, AI 22, wallet 11 passed.
  Typecheck and API build pass.
- All 5 services on this machine with PostgreSQL 16 (`start-dev.sh`): `scripts/smoke-test.sh`
  16/16; `scripts/ui-smoke.mjs` 15 steps passed. Looked at screenshots of Home and the blocked
  withdrawal page.
- `npm audit`: 5 left (4 moderate, 1 high), none critical. Before tonight: 8 (2 critical).

### Still broken or not done

- Real Clerk sign-in not tested with real keys. Gemini not called for real.
- OCR straightening tested only on generated photos, not real phone photos.
- `start-dev.ps1` not run on Windows.
- `npm audit` still lists:
  - `postcss` inside Next.js (high): build time only, on our own CSS. Needs Next 16 to clear.
  - `swagger-jsdoc` through `glob`/`minimatch` (moderate): only reads our own route files at start up.

### Next steps (in order)

1. Keep CI green (check the run on tonight's push).
2. Real Clerk sign-in with test keys.
3. Try OCR on real phone photos of bills.
4. Test `start-dev.ps1` on Windows.
5. Plan the move to Next 16 (clears the last high advisory); not urgent.

## Night 7 (2026-12-24)

Continued from commit fbbd40e (CI was green on it, all jobs).

### Done

- **History filters**: with the Wallet, Savings or Strict filter (and on each account page), a move
  between two accounts showed only one side, as a bare "Transfer out" or "From savings". Now both
  rows are kept and it shows as one line, for example "Wallet to strict savings". Search matches
  either side of a move. New helper `forAccount()` in `components/shared/Lists.tsx`.
- **Top bar**: showed the user's name ("Demo") next to a wallet icon, so it read as the app name.
  Now it shows "SmartSave" with the same mark as the sign-in page and links home.
- **Dates**: savings pages used 24/12/2026 while the rest used January 23, 2027. Now one style
  (Jan 23, 2027 in narrow columns, January 23, 2027 in sentences).
- **Dev badge**: the Next.js dev "N" badge sat on the Home tab. Turned off (`devIndicators: false`).
- **README screenshots**: four real screens in `docs/screenshots`, made by `scripts/screenshots.mjs`
  from the running demo (reset, lock $300, one approved and one blocked withdrawal).
- **npm audit is clean (0)**: an npm override gives Next.js postcss 8.5.35 instead of 8.4.31
  (the last high item), and the unused `swagger-jsdoc` is removed (the last moderate items).
  No Next 16 upgrade was needed. Lockfile made with npm 11.6.2 again; `npm ci` with npm 10 works.

### Tested tonight

- API tests 48 passed. Python: OCR 19, AI 22, wallet 11 passed. Typecheck, API build and
  `next build` (demo mode) pass. `npm audit`: 0 vulnerabilities.
- All 5 services on this machine with PostgreSQL 16 (`start-dev.sh`): `scripts/smoke-test.sh`
  16/16; `scripts/ui-smoke.mjs` 15 steps passed (10-history now checks the Wallet filter keeps a
  move as one line and that search finds it). `/api-docs` still loads. Looked at screenshots of
  Home, Wallet, Strict savings, History and the approved and blocked withdrawal pages.
- Note: running the smoke tests many times in a row hits the API rate limit (600 requests per
  15 minutes per IP) and the app then says "Too many requests". Restarting the API clears it.

### Still broken or not done

- Real Clerk sign-in not tested with real keys. Gemini not called for real.
- OCR straightening tested only on generated photos, not real phone photos.
- `start-dev.ps1` not run on Windows.

### Next steps (in order)

1. Keep CI green (check the run on tonight's push).
2. Real Clerk sign-in with test keys.
3. Try OCR on real phone photos of bills.
4. Test `start-dev.ps1` on Windows.

## Night 8 (2026-12-25)

Continued from commit d1b8b93 (CI was green on it, all jobs).

### Done

- **Lost payout answers (money records bug)**: if the wallet service committed a strict payout
  but answered after the API's timeout, the request went back to pending. A later upload of a
  non-essential bill then marked it REJECTED, with a "Withdrawal blocked" row and notification,
  although the money had moved. Reproduced with the real wallet service by holding the
  StrictSavings row lock. Fixed in three parts:
  - Wallet service: optional `deadlineMs` per transfer. It waits for row locks only until then
    and never commits after it (504, nothing applied). A retry with the same reference after the
    deadline still reports a transfer that did commit.
  - API: every transfer sends a deadline. When a payout gets no answer, the API waits until the
    deadline (+ `TRANSFER_DEADLINE_GRACE_MS`, default 2 s), then looks up the payout reference.
    Paid: the user sees "approved" at once. Not paid: the 503 "No money was moved" is now true.
  - Safety net for an API crash between payout and saving: the decision is saved before the
    payout, and a paid request is marked APPROVED (one notification) when the app loads, a
    withdrawal starts, or the request gets another upload. Requests stuck in VERIFYING after their
    end time with no payout become EXPIRED.
  - Deposits and other transfers without a reference that get no answer now say "check your
    balance" instead of claiming no money moved.
- **Next.js proxy timeout**: Next cuts proxied API calls off after 30 s with a bare 500. A slow
  strict withdrawal took longer. `experimental.proxyTimeout` is now 180 s, so the user sees the
  API's own message.
- **UI**: one `PageHeader` for the 5 inner pages (titles did not line up). Account card buttons
  are white on a light tint (they were purple on the green savings card) and no longer bounce;
  the Strict page's hand-copied button uses `ActionButton href`. The top bar total is hidden on
  Home, which already shows it. README screenshots retaken.

### Tested tonight

- API tests 56 passed (48 before; 7 new fail on the old code, checked). Python: OCR 19, AI 22,
  wallet 14 (3 new deadline tests) passed. Typecheck, API build and `next build` (demo mode) pass.
- All 5 services on this machine with PostgreSQL 16 (`start-dev.sh`): `scripts/smoke-test.sh`
  16/16 (it caught a bug in my first version: a second upload to an approved request got 200;
  fixed, and the API test now checks it); `scripts/ui-smoke.mjs` 15 steps passed.
- With the real wallet service and the strict row locked from psql:
  lock 5 s: upload approved, one payout. Lock 20 s: 503 "No money was moved" after 11.8 s
  (API timeout set to 3 s), no payout after the lock was released, retry approved.
  Through the web proxy with default settings and a 55 s lock: before, a 500 at 30 s; after, the
  API's 503 message at about 47 s.
- Looked at screenshots of every page at 360 px and 1440 px wide.

### Still broken or not done

- Real Clerk sign-in not tested with real keys. Gemini not called for real.
- OCR straightening tested only on generated photos, not real phone photos.
- `start-dev.ps1` not run on Windows.
- With every service slow, a strict upload can take up to about 3 minutes before the error shows.
  The timeouts could be tightened (for example one retry for the AI service instead of two
  attempts of 45 s).
- On a wide screen the app is a 480 px column in the middle (mobile layout). Works, but a
  wider desktop layout was not attempted.

### Next steps (in order)

1. Keep CI green (check the run on tonight's push).
2. Real Clerk sign-in with test keys.
3. Try OCR on real phone photos of bills.
4. Test `start-dev.ps1` on Windows.
5. Consider shorter worst-case timeouts for the strict upload.

## Night 9 (2026-12-26)

Continued from commit 63b763f (CI was green on it, all jobs).

### Done

- **Shorter worst case for a strict upload** (next step 5 from night 8):
  - API: OCR and the AI check are no longer called a second time after a timeout (a timeout
    means the service is busy; the retry only doubled the wait). 503 and network errors are
    still retried once. New `retryOnTimeout` option in `callService`.
  - AI service: a second Gemini attempt is made only if it fits in `GEMINI_BUDGET_S` (default
    30 s); otherwise the keyword rules answer. Before, two 20 s attempts could take 41 s,
    close to the API's 45 s limit.
  - Worst case with every service slow: about 110 s instead of about 170 s.
- **Compose**: `GEMINI_MODEL` and `OCR_MAX_PDF_PAGES` were in `.env.example` but never passed to
  the containers, so setting them did nothing in Docker. Now passed, with `GEMINI_TIMEOUT_S` and
  `GEMINI_BUDGET_S`. All four documented in `.env.example` and the README.
- **Wide screens**: from 1024 px the bottom bar is hidden and the five main links are in a
  full-width top bar; the page column is 560 px (was 480). Phones look the same. The bottom bar
  lost its spring animation, fade and blur. One shared list of links (`nav-items.ts`).
- **README**: new laptop-width screenshot; phone screenshots retaken.

### Tested tonight

- API tests 59 passed (3 new; the two timeout tests fail on the old code, checked).
  Python: OCR 19, AI 23 (1 new, fails on the old code), wallet 14 passed.
  Typecheck web and API, API build and `next build` (demo mode) pass.
- All 5 services on this machine with PostgreSQL 16 (`start-dev.sh`): `scripts/smoke-test.sh`
  16/16; `scripts/ui-smoke.mjs` 15 steps passed, before and after the layout change.
- Live check: froze the OCR service (SIGSTOP) during an upload. The API answered 503 "No money
  was moved" after 15.0 s with one OCR call (before: two calls, about 30 s). After resuming it,
  the same request was processed normally.
- Looked at screenshots at 1440 px (Home, Strict) and 390 px (Home, Wallet).

### Still broken or not done

- Real Clerk sign-in not tested with real keys. Gemini not called for real (budget logic tested
  with a fake client).
- OCR straightening tested only on generated photos, not real phone photos.
- `start-dev.ps1` not run on Windows.
- Docker images not built on this machine (sandbox mirror problem); CI runs Compose end to end.

### Next steps (in order)

1. Keep CI green (check the run on tonight's push).
2. Real Clerk sign-in with test keys.
3. Try OCR on real phone photos of bills.
4. Test `start-dev.ps1` on Windows.

## Night 10 (2026-12-27)

Branch `smartsave-2026-12-27-checks`, made from `smartsave-fix` (commit 1c6f027,
CI green), because that branch is not merged yet. Opened pull request #3 for `smartsave-fix`
first, since it never had one.

### Done

- **Wallet service failed under load (money path bug)**: 20 savings deposits sent at the same time
  gave 5 errors. psycopg2's pool raises "connection pool exhausted" at once when its 10
  connections are busy, so the service answered 500, and the API told the user "check your
  balance". No money was lost (balances stayed right), but real requests failed. Now a transfer
  waits for a free connection (up to `WALLET_DB_WAIT_S`, default 10 s, and never past its
  deadline). If none frees up it answers 503 with `applied: false`. Pool creation is behind a lock.
- **API**: when a single-attempt transfer gets `applied: false`, the user sees "No money was
  moved" instead of "check your balance". Transfers with retries still use the reference lookup.
- **Smoke test**: new check, 30 parallel savings deposits must all succeed and the totals add up.
- **CI**: the browser smoke test (`scripts/ui-smoke.mjs`) now runs in the Docker Compose job and
  keeps its screenshots as a build artifact. Before, it only ran by hand.
- `WALLET_DB_POOL_SIZE` and `WALLET_DB_WAIT_S` documented in `.env.example`, Compose and README.

### Tested tonight

- API tests 61 passed (2 new; the "busy" one fails on the old code, checked).
  Python: OCR 19, AI 23, wallet 16 (2 new; both fail on the old code, checked).
  Typecheck web and API and API build pass.
- All 5 services on this machine with PostgreSQL 16 (`start-dev.sh`): `scripts/smoke-test.sh`
  17/17; `scripts/ui-smoke.mjs` 15 steps passed. With the old wallet service the new smoke check
  fails (20 x 200, 10 x 503); with the new one it passes.
- By hand: 40 parallel deposits of $25 from a $1,000 wallet: 40 succeeded, savings $1,000.
  Then 40 parallel withdrawals of $30: 33 succeeded, 7 refused for lack of money, no 500s.

### Still broken or not done

- Real Clerk sign-in not tested with real keys. Gemini not called for real.
- OCR straightening tested only on generated photos, not real phone photos.
- `start-dev.ps1` not run on Windows.
- A user can open several strict withdrawal requests at once that add up to more than the
  strict balance. Only one at a time can be paid (the wallet service refuses the rest), so no
  money is lost, but the extra requests are only refused at upload time.

### Next steps (in order)

1. Check that CI passes with the new browser test job.
2. Real Clerk sign-in with test keys.
3. Consider refusing a new strict request when open ones already cover the balance.
4. Try OCR on real phone photos of bills.
5. Test `start-dev.ps1` on Windows.

## Night 11 (2026-12-28)

Branch `smartsave-2026-12-28-open-withdrawals`, made from `smartsave-2026-12-27-checks`
(commit f4716d7, CI green), because pull request #4 is not merged yet. #3 was merged into `master`.

### Done

- **Open strict requests could ask for more than the balance** (next step 3 from night 10). Starting
  a strict withdrawal now locks the user's `StrictSavings` row, adds up requests waiting for a bill or
  being checked, and answers 409 `OPEN_WITHDRAWALS_EXCEED_BALANCE` if the new amount does not fit.
  Before, the extra requests were only refused at upload time, after OCR and the AI check had run.
- **An open request was lost on page reload.** The upload page kept it only in memory, so after a
  reload it said "No withdrawal in progress" and the request could not be finished or cancelled for
  30 minutes. The profile and `GET /strict-savings` now return `openWithdrawals`; the store restores
  the current request from it. The withdraw page lists requests waiting for a bill (Upload bill,
  Cancel) and the Strict savings page shows a short notice that links there.
- Cancel on the upload page uses the router instead of a full page reload, and shows an error if
  the cancel fails.
- README and Swagger describe the new rule and field.

### Tested tonight

- API tests 66 passed (5 new). Three of them fail on the old code (checked). The parallel test also
  fails if the row lock is removed (checked 3 times), so the lock is needed, not just the sum.
- Python: OCR 19, AI 23, wallet 16 passed. Typecheck, API build and `next build` (demo mode) pass.
  `npm audit`: 0 vulnerabilities.
- All 5 services on this machine with PostgreSQL 16 (`start-dev.sh`): `scripts/smoke-test.sh` 18/18
  (new check: the open $20 request blocks asking for the whole balance on top, is listed, and is
  cancelled). The first run, before updating the script, failed exactly where a request was left open,
  which is the new rule working. `scripts/ui-smoke.mjs` 16 steps passed (new step 07c: reload the
  upload page, find the request again, see the over-balance message, cancel from both pages).
- Looked at screenshots of the withdraw page and the Strict savings page with an open request.

### Still broken or not done

- Real Clerk sign-in not tested with real keys. Gemini not called for real.
- OCR straightening tested only on generated photos, not real phone photos.
- `start-dev.ps1` not run on Windows.
- Docker images not built on this machine (sandbox mirror problem); CI runs Compose end to end.

### Next steps (in order)

1. Check CI on tonight's push.
2. Real Clerk sign-in with test keys.
3. Try OCR on real phone photos of bills.
4. Test `start-dev.ps1` on Windows.

## Night 12 (2026-12-29)

Branch `smartsave-2026-12-29-signin`, made from `master` (commit 9167d79, CI green).
Pull requests #3, #4 and #5 are all merged, so there was nothing to build on top of.

Real Clerk keys are still not available, so tonight tested the API side of real sign-in
(DEMO_MODE off) with tokens in Clerk's format signed by a test key.

### Done

- **API sign-in options**: `CLERK_JWT_KEY` (Clerk's PEM public key; tokens are checked locally,
  no call to Clerk) and `CLERK_AUTHORIZED_PARTIES` (tokens made for another site are refused).
  Both optional. Passed through Compose, documented in `.env.example` and the README.
  The log now says why a token was refused (expired, wrong site, ...); the client still gets a plain 401.
- **Email locked people out (real-mode bug)**: `User.email` was unique. A user deleted and made
  again in Clerk (new id, same email) got 409 on every sign-in and could not use the app, and
  anyone could send another person's email first and block them. Phone-only Clerk accounts (no
  email) got 400. Now the email is plain profile info: not unique (migration
  `20261229010000_email_not_unique` drops the unique index, the normal index stays) and may be empty.
- **Web**: Profile and Settings show the email, or "Your account", when the Clerk account has no name.
- **Tests** `server/tests/auth.test.ts` (21 tests, DEMO_MODE off): first sign-in creates $0 accounts;
  expired, not-yet-valid, wrong key, wrong site, edited, no-subject and garbage tokens get 401; the
  demo token and demo reset do not work; user B cannot upload a bill for or cancel A's request,
  and cannot see A's history or notifications; transfers are sent for the signed-in user only.

### Tested tonight

- API tests 87 passed (21 new). Before the email fix, the 3 email tests failed (409, 409, 400). Checked.
- Python: OCR 19, AI 23, wallet 16 passed. Typecheck, API build and `next build` (demo mode) pass.
- All 5 services on this machine with PostgreSQL 16 (`start-dev.sh`, demo mode):
  `scripts/smoke-test.sh` 18/18, `scripts/ui-smoke.mjs` 16 steps passed.
- A second API on port 5100 with `DEMO_MODE=false` and `CLERK_JWT_KEY`, using the real Python
  services, with curl and self-signed tokens: two users signed in with the same email (both 200),
  a user with no email signed in (200), demo token and wrong-site token got 401. User A added $200,
  locked $150, asked for $100 and uploaded `demo/hospital_bill.png.txt`: approved (Medical), A ended
  with wallet $150 and strict $50. User B uploading to A's request got 404; B's balances stayed $0.

### Still broken or not done

- Signing in on a real Clerk instance (the web side, Clerk's own pages) not tried: no keys.
  Gemini not called for real.
- OCR straightening tested only on generated photos, not real phone photos.
- `start-dev.ps1` not run on Windows.
- Docker images not built on this machine; CI runs Compose end to end.

### Next steps (in order)

1. Check CI on tonight's push.
2. Real Clerk sign-in with test keys (set `CLERK_AUTHORIZED_PARTIES` too).
3. Try OCR on real phone photos of bills.
4. Test `start-dev.ps1` on Windows.

## Night 13 (2026-12-30)

Branch `claude/smartsave-2026-12-30-history-direction`, made from `master` (commit 3ac4a5c, CI green).
Pull request #6 was merged, so there was nothing to build on top of.

The next steps from night 12 all need things this run does not have (real Clerk keys, real
phone photos, Windows). So tonight looked at every page again on desktop and phone sizes.

### Done

- **Direction of moves in account histories**: on the Wallet page, "Wallet to savings $39.54"
  looked the same as money coming in. Each account's history (Wallet, Savings, Strict, and
  History filtered to one account) now shows `-$39.54` when money left that account and
  `+$39.54` in green when it came in, with a matching arrow. The all-accounts list keeps no sign.
- **See all**: Strict and normal savings now show the last 5 rows and a "See all" link, like the
  Wallet page (normal savings showed 5 rows with no way to see the rest). Each "See all" opens
  History on that account's filter.
- **History filter in the address**: `/history?account=MAIN|SAVINGS|STRICT`. A reload or Back
  keeps the filter.
- **UI smoke test**: new step `09b-account-history-signs`, plus a reload check on the History filter.
  On the old code it fails (checked).

### Tested tonight

- Typecheck, API build and `next build` (demo mode) pass. API tests 87 passed.
  Python: OCR 19, AI 23, wallet 16 passed.
- All 5 services on this machine with PostgreSQL 16 (`start-dev.sh`, demo mode):
  `scripts/smoke-test.sh` 18/18, `scripts/ui-smoke.mjs` all steps passed (including the new one).
- Docker: the daemon ran here for the first time, but image builds fail inside this sandbox
  (its network proxy breaks TLS for `apk` and `pip` inside containers). Not a repo problem;
  CI builds and runs Compose end to end.

### Still broken or not done

- Same as night 12: real Clerk sign-in on the web side and Gemini not tried (no keys);
  OCR only tested on generated photos; `start-dev.ps1` not run on Windows.
- History is grouped under "Settings" in the nav (on purpose, from an earlier night). Fine on
  phones, a little odd on desktop.

### Next steps (in order)

1. Check CI on tonight's pull request.
2. Real Clerk sign-in with test keys (set `CLERK_AUTHORIZED_PARTIES` too).
3. Try OCR on real phone photos of bills.
4. Test `start-dev.ps1` on Windows.

## Night 14 (2026-12-31)

Branch `claude/smartsave-2026-12-31-idempotency`, made from `claude/smartsave-2026-12-30-history-direction`
(commit 5d891f1, CI green), because pull request #7 is not merged yet.

The open next steps still need things this run does not have (Clerk keys, real phone photos,
Windows). So tonight looked for a money-path gap instead.

### Done

- **A lost answer could move money twice.** Add money, send money, savings in and out, and the
  strict lock had no idempotency key. If the answer to "Add $50" was lost (timeout, network drop)
  the page said it failed, and pressing Add again added another $50. Now:
  - The API accepts an `Idempotency-Key` header on those 5 routes (8 to 64 of `A-Z a-z 0-9 - _`).
    It becomes the wallet service's unique `reference`, scoped to the user and the action, so the
    money moves at most once per key. With a key the API also retries the wallet call (it may not
    without one). A replay answers 200 with `Idempotent-Replayed: true`. The same key with a different
    amount gets 409 `IDEMPOTENCY_KEY_REUSED`. A malformed key gets 400. No header: works as before.
  - The web app sends a key with each of those moves. After an unknown failure (no answer, timeout,
    5xx) a retry with the same amount reuses the key. A success or a 4xx starts a new key.
  - If a move worked but reloading balances afterwards failed, the page said the move failed.
    It now counts as done (and tries the reload again).
- CORS allows the header and exposes `Idempotent-Replayed`. Swagger documents it.
- Tests: 6 new API tests (all 6 fail on the old code, checked). `smoke-test.sh` new check (same key
  3 times in parallel and once later: money added once; other amount: 409). `ui-smoke.mjs` new step
  `14-lost-answer-retry`: the first Add money reaches the server but the browser never gets the answer;
  pressing Add again adds the money once. On the old web code this step fails (checked).

### Tested tonight

- Typecheck, API build and `next build` (demo mode) pass. API tests 93 passed.
  Python: OCR 19, AI 23, wallet 16 passed.
- All 5 services on this machine with PostgreSQL 16 (`start-dev.sh`, demo mode):
  `scripts/smoke-test.sh` 19/19, `scripts/ui-smoke.mjs` all steps passed.
- Through the web proxy on port 3000 with curl: the same key twice gave 200 then 200 with
  `idempotent-replayed: true`, and only one transaction row.
- Docker images not built here (sandbox network problem, same as before); CI runs Compose.

### Still broken or not done

- Same as night 13: real Clerk sign-in on the web side and Gemini not tried (no keys);
  OCR only tested on generated photos; `start-dev.ps1` not run on Windows.
- The key lives in the page's memory. If you reload the page after a lost answer, the next try
  gets a new key. The balance shown after the reload already includes the first move, so this is
  visible, but it is not blocked.
- Starting a strict withdrawal and uploading a bill do not take a key; they have their own
  protection (one open request per amount, one payout per request).

### Next steps (in order)

1. Check CI on tonight's pull request.
2. Real Clerk sign-in with test keys (set `CLERK_AUTHORIZED_PARTIES` too).
3. Try OCR on real phone photos of bills.
4. Test `start-dev.ps1` on Windows.

## Night 15 (2027-01-01)

Branch `claude/smartsave-2027-01-01-strict-start-key`, made from `claude/smartsave-2026-12-31-idempotency`
(commit 22f2af9, CI green), because pull requests #7 and #8 are not merged yet.

The open next steps still need things this run does not have (Clerk keys, real phone photos,
Windows). So tonight closed the two gaps left open on night 14.

### Done

- **Starting a strict withdrawal could happen twice (money bug after the lock ends).** It took no
  Idempotency-Key. After the lock end date this call pays out at once, so a lost answer and a second
  press moved the money twice. Before the end date it opened a second request for the same amount.
  Now `POST /strict-savings/withdraw` accepts the header:
  - New column `VerificationRequest.idempotencyKey`, unique per user (migration
    `20270101010000_withdrawal_idempotency_key`; NULLs do not clash, so old rows are fine).
  - A repeat returns the same request: still open gives `PENDING_VERIFICATION` and the same
    `requestId`; decided gives `APPROVED` or `REJECTED`; a lock-ended payout that failed is retried
    with the same payout reference. A repeat is answered before the balance check (after a payout the
    balance is lower). Cancelled or expired: 409, so the app makes a new key. Other amount: 409
    `IDEMPOTENCY_KEY_REUSED`. Header `Idempotent-Replayed: true` on a repeat.
  - The same key sent in parallel: before the end date the second call waits for the strict row lock
    and finds the first request. After it, the unique index stops a second row and that call answers
    503 "still being processed, safe to try again".
- **Keys survive a reload.** Night 14 kept the key only in page memory. Now keys of moves whose
  answer was lost are kept in sessionStorage for 15 minutes (per tab), and cleared on sign-out.
  After 15 minutes the same amount counts as a new action.
- Swagger and README updated.

### Tested tonight

- API tests 103 passed (10 new; 9 of them fail on the old code, checked; the tenth, a failed payout
  retried, already passed through the old "reuse the failed request" path). Ran 4 times in a row, all
  passed. Typecheck web and API, API build and `next build` (demo mode) pass.
  Python: OCR 19, AI 23, wallet 16 passed.
- All 5 services on this machine with PostgreSQL 16 (`start-dev.sh`, demo mode):
  `scripts/smoke-test.sh` 20/20 (new check: the same key on strict start 3 times in parallel and once
  later opens one request), run 3 times. `scripts/ui-smoke.mjs` all steps passed, including new
  `15-lost-answer-reload` and `16-lost-answer-strict-withdrawal`. On the old web code both fail
  (15: a new key after the reload; 16: no key sent).
- With the real wallet service and the lock end date moved into the past in the database: the same
  key sent 4 times (3 in parallel) moved $100 once (two parallel calls got 503, then 200 and a 200
  replay). Without a key, two sends of $50 moved $100, which is the old behaviour the app no longer uses.
- Note: the very first API test run on a fresh, empty database had 1 failure that did not come back
  in 5 later runs. I did not find which test it was (the log was not kept). CI has been green.
- Note: the smoke tests run many times hit the API rate limit (429). For testing I set
  `RATE_LIMIT_PER_15_MIN=100000` in my local `.env` (not committed).

### Still broken or not done

- Same as night 14: real Clerk sign-in on the web side and Gemini not tried (no keys); OCR only
  tested on generated photos; `start-dev.ps1` not run on Windows.
- Uploading a bill takes no key; it has its own protection (one claim per request, one payout per
  request, one bill per withdrawal).
- Docker images not built here (sandbox network problem, same as before); CI runs Compose.

### Next steps (in order)

1. Check CI on tonight's pull request. Merge #7, #8 and this one in order (each builds on the last).
2. Real Clerk sign-in with test keys (set `CLERK_AUTHORIZED_PARTIES` too).
3. Try OCR on real phone photos of bills.
4. Test `start-dev.ps1` on Windows.

## Env variables to set for real keys

In `.env` at the repo root (see `.env.example`):

- `DEMO_MODE=false`, `NEXT_PUBLIC_DEMO_MODE=false`
- `CLERK_SECRET_KEY`, `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` (new keys, after rotating the leaked ones)
- Recommended: `CLERK_AUTHORIZED_PARTIES` (your web app origin, for example `http://localhost:3000`)
- Optional: `CLERK_JWT_KEY` (Clerk's PEM public key, one line with `\n`)
- `POSTGRES_PASSWORD` (anything strong)
- Optional: `GEMINI_API_KEY` (and `GEMINI_MODEL`, default `gemini-2.5-flash`;
  `GEMINI_TIMEOUT_S` default 20, `GEMINI_BUDGET_S` default 30)
- Optional: `OCR_MAX_PDF_PAGES` (default 5)
- Optional: `SERVICE_TIMEOUT_MS` (default 15000), `TRANSFER_DEADLINE_GRACE_MS` (default 2000)
- Optional: `WALLET_DB_POOL_SIZE` (default 10), `WALLET_DB_WAIT_S` (default 10)

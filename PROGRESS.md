# Progress

Work log for the `claude/smartsave-fix` branch. Read this first before continuing.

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

Continued on `claude/smartsave-fix` from commit baa1a17 (CI was green).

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

## Env variables to set for real keys

In `.env` at the repo root (see `.env.example`):

- `DEMO_MODE=false`, `NEXT_PUBLIC_DEMO_MODE=false`
- `CLERK_SECRET_KEY`, `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` (new keys, after rotating the leaked ones)
- `POSTGRES_PASSWORD` (anything strong)
- Optional: `GEMINI_API_KEY` (and `GEMINI_MODEL`, default `gemini-2.5-flash`)

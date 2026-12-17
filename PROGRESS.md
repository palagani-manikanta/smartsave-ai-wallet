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

### Still broken or not done

- `start-dev.ps1` (Windows) was not changed or tested.
- Real Clerk sign-in was not tested end to end (no Clerk keys in this run). The code path
  builds; demo mode was tested.
- Gemini path was not tested (no key). The keyword fallback was tested.
- The amount on the bill is not compared with the withdrawal amount.
- Strict savings lock end date and threshold do not affect withdrawals.
- Scanned PDFs (no text layer) are not OCR'd.
- `google-generativeai` is deprecated upstream; should move to `google-genai`.
- Clerk warns that `createRouteMatcher` in middleware is deprecated.
- UI: only a first pass. Pages still have a lot of framer-motion entry animations and
  uppercase labels; Savings and Wallet pages were not reviewed one by one.
- `docs/blueprint` describes the original plan and differs from the code in places.

### Next steps (in order)

1. Keep CI green (all 5 jobs passed on commit 18543be, including the Docker Compose end-to-end job).
2. Test real Clerk sign-in with test keys.
3. Compare the bill amount with the withdrawal amount (needs a decision: refuse if the
   bill is smaller?).
4. Decide whether the lock end date or threshold should change the withdrawal rule.
5. Second UI pass page by page; reduce animations.
6. Move the AI service to `google-genai`; test with a real Gemini key.
7. Update or test `start-dev.ps1` on Windows.

## Env variables to set for real keys

In `.env` at the repo root (see `.env.example`):

- `DEMO_MODE=false`, `NEXT_PUBLIC_DEMO_MODE=false`
- `CLERK_SECRET_KEY`, `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` (new keys, after rotating the leaked ones)
- `POSTGRES_PASSWORD` (anything strong)
- Optional: `GEMINI_API_KEY`

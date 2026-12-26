// Safe defaults for non-secret settings only.
// Clerk keys are never hard-coded. Set them in apps/web/.env.local
// (see .env.example at the repository root), or run in demo mode.
if (!process.env.NEXT_PUBLIC_API_URL) {
  process.env.NEXT_PUBLIC_API_URL = "/api/v1";
}

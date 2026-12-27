#!/usr/bin/env bash
# Run every service on this machine for development (no Docker for the apps).
# Needs: Node 20+, Python 3.10+, Tesseract, and a PostgreSQL you can reach.
# Settings come from .env at the repo root (copy .env.example first).
# For a one-command run with nothing installed but Docker, use: docker compose up --build
set -euo pipefail
cd "$(dirname "$0")"

if [ ! -f .env ]; then
  echo "No .env found. Creating one from .env.example (demo mode)."
  cp .env.example .env
fi
set -a; source .env; set +a

# Next.js reads NEXT_PUBLIC_* from its own folder.
grep -E '^(NEXT_PUBLIC_|API_PROXY_URL|CLERK_SECRET_KEY)' .env > apps/web/.env.local

[ -d node_modules ] || npm ci
npm run prisma:generate --workspace=server >/dev/null
(cd server && npx prisma migrate deploy)

pids=()
for svc in wallet-server:5003 ocr-server:5001 ai-server:5002; do
  name=${svc%%:*}; port=${svc##*:}
  (cd "mcp/$name" && PORT=$port python3 app.py) &
  pids+=($!)
done
npm run dev --workspace=server &
pids+=($!)
PORT=3000 npm run dev --workspace=apps/web &
pids+=($!)

trap 'kill "${pids[@]}" 2>/dev/null' EXIT INT TERM
echo "Starting... web on http://localhost:3000, API on http://localhost:5000 (Ctrl+C stops everything)"
wait

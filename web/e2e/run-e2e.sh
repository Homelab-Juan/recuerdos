#!/usr/bin/env bash
# Slice-2 PoC e2e runner: production web build -> Go embed -> Go server
# (POC_DEV_MODE=1) -> Playwright (system Chrome).
set -euo pipefail

cd "$(dirname "$0")/../.."
PORT="${POC_PORT:-18080}"

echo "==> web build"
(cd web && npm run build)

echo "==> sync static embed + build server"
make static-sync
(cd server && CGO_ENABLED=0 go build -o bin/recuerdos ./cmd/recuerdos)

echo "==> start server on :$PORT (APP_ENV=development POC_DEV_MODE=1; refused in production)"
APP_ENV=development POC_DEV_MODE=1 PORT="$PORT" server/bin/recuerdos > /tmp/recuerdos-poc-e2e.log 2>&1 &
SERVER_PID=$!
trap 'kill "$SERVER_PID" 2>/dev/null || true' EXIT

for _ in $(seq 1 50); do
  if curl -fs "http://127.0.0.1:$PORT/api/v1/healthz" >/dev/null 2>&1; then
    break
  fi
  sleep 0.2
done
curl -fs "http://127.0.0.1:$PORT/api/v1/healthz"

echo "==> playwright"
cd web
POC_BASE_URL="http://127.0.0.1:$PORT" npx playwright test e2e/poc.spec.ts "$@"

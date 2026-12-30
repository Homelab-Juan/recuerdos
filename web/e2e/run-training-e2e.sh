#!/usr/bin/env bash
# Training e2e runner (slice A, walker-audit emulations): production web
# build -> Go embed -> CLI bootstrap -> Go server (APP_ENV=test) ->
# Playwright training spec. Mirrors run-shell-e2e.sh.
set -euo pipefail

cd "$(dirname "$0")/../.."
PORT="${TRAINING_PORT:-18092}"
DATA_DIR="$(mktemp -d "${TMPDIR:-/tmp}/recuerdos-training-e2e.XXXXXX")"  # /tmp/opencode exists locally but not on CI runners
echo "==> training e2e data dir: $DATA_DIR"

echo "==> web build"
(cd web && npm run build)

echo "==> sync static embed + build server"
make static-sync
(cd server && CGO_ENABLED=0 go build -o bin/recuerdos ./cmd/recuerdos)

echo "==> CLI bootstrap: recuerdos admin bootstrap (piped stdin, no argv secrets)"
printf 'owner1\nE2E Household\nowner-password-123\nowner-password-123\n' \
  | DATA_DIR="$DATA_DIR" server/bin/recuerdos admin bootstrap

echo "==> start server on :$PORT (APP_ENV=test)"
APP_ENV=test DATA_DIR="$DATA_DIR" PORT="$PORT" server/bin/recuerdos > /tmp/recuerdos-training-e2e.log 2>&1 &
SERVER_PID=$!
trap 'kill "$SERVER_PID" 2>/dev/null || true' EXIT

for _ in $(seq 1 50); do
  if curl -fs "http://127.0.0.1:$PORT/api/v1/healthz" >/dev/null 2>&1; then
    break
  fi
  sleep 0.2
done
curl -fs "http://127.0.0.1:$PORT/api/v1/healthz"
echo

echo "==> playwright (training spec)"
cd web
POC_BASE_URL="http://127.0.0.1:$PORT" npx playwright test e2e/training.spec.ts "$@"

#!/usr/bin/env bash
# Slice-3 Litestream backup/restore demonstrator (local only).
#
# Proves: notes written to the Go server's SQLite database are replicated by
# Litestream to a file replica, and a restore into an EMPTY directory yields
# a database that passes PRAGMA integrity_check and serves the same notes.
#
# Usage: ./scripts/litestream-poc.sh
# Env:   WORKDIR (default /tmp/opencode/litestream-poc)
#        LITESTREAM_BIN (default: litestream on PATH, else
#                        /tmp/opencode/litestream/litestream)
#        PORT (default 18082)
set -euo pipefail

cd "$(dirname "$0")/.."
WORKDIR="${WORKDIR:-/tmp/opencode/litestream-poc}"
PORT="${PORT:-18082}"
LITESTREAM_BIN="${LITESTREAM_BIN:-$(command -v litestream || echo /tmp/opencode/litestream/litestream)}"
BIN="${BIN:-server/bin/recuerdos-linux-amd64}"

[ -x "$LITESTREAM_BIN" ] || { echo "FAIL: litestream binary not found at $LITESTREAM_BIN"; exit 1; }
"$LITESTREAM_BIN" version
if [ ! -x "$BIN" ]; then
  echo "==> building server binary (CGO_ENABLED=0)"
  (cd server && CGO_ENABLED=0 GOOS=linux GOARCH=amd64 go build -o bin/recuerdos-linux-amd64 ./cmd/recuerdos)
fi

rm -rf "$WORKDIR"
mkdir -p "$WORKDIR/data" "$WORKDIR/replica" "$WORKDIR/restored-data"
DB_PATH="$WORKDIR/data/recuerdos.sqlite"
NOTE1="litestream-note1-$(date +%s)"
NOTE2="litestream-note2-$(date +%s)"

cat > "$WORKDIR/litestream.yml" <<EOF
dbs:
  - path: $DB_PATH
    replicas:
      - type: file
        path: $WORKDIR/replica
EOF

SERVER_PID=""
LITE_PID=""
cleanup() {
  [ -n "$LITE_PID" ] && kill "$LITE_PID" 2>/dev/null || true
  [ -n "$SERVER_PID" ] && kill "$SERVER_PID" 2>/dev/null || true
}
trap cleanup EXIT

post_note() {
  local id="$1" text="$2" key="$3"
  curl -fs -X POST "http://127.0.0.1:$PORT/api/v1/poc/notes" \
    -H 'X-Poc-Principal: alice' -H "Idempotency-Key: $key" \
    -H 'Content-Type: application/json' \
    -d "{\"id\":\"$id\",\"text\":\"$text\"}" >/dev/null
}

echo "==> start server (DATA_DIR=$WORKDIR/data)"
DATA_DIR="$WORKDIR/data" POC_DEV_MODE=1 PORT="$PORT" "$BIN" > "$WORKDIR/server.log" 2>&1 &
SERVER_PID=$!
for _ in $(seq 1 50); do
  curl -fs "http://127.0.0.1:$PORT/api/v1/healthz" >/dev/null 2>&1 && break
  sleep 0.2
done

echo "==> write note1 (before replication starts)"
post_note "ls-1" "$NOTE1" "ls-k1"

echo "==> start litestream replicate"
"$LITESTREAM_BIN" replicate -config "$WORKDIR/litestream.yml" > "$WORKDIR/litestream.log" 2>&1 &
LITE_PID=$!
sleep 2

echo "==> write note2 (WAL streaming window)"
post_note "ls-2" "$NOTE2" "ls-k2"
sleep 6

echo "==> stop litestream + server"
kill "$LITE_PID"; wait "$LITE_PID" 2>/dev/null || true; LITE_PID=""
kill "$SERVER_PID"; wait "$SERVER_PID" 2>/dev/null || true; SERVER_PID=""
trap - EXIT

echo "==> replica contents:"
find "$WORKDIR/replica" -type f | sort | head -20

echo "==> restore into EMPTY directory: $WORKDIR/restored-data"
"$LITESTREAM_BIN" restore -config "$WORKDIR/litestream.yml" \
  -o "$WORKDIR/restored-data/recuerdos.sqlite" "$DB_PATH"

echo "==> integrity check + contents (python sqlite3)"
python3 - "$WORKDIR/restored-data/recuerdos.sqlite" "$NOTE1" "$NOTE2" <<'PY'
import sqlite3, sys
path, n1, n2 = sys.argv[1], sys.argv[2], sys.argv[3]
c = sqlite3.connect(path)
integrity = c.execute("PRAGMA integrity_check").fetchone()[0]
notes = [r[0] for r in c.execute("SELECT text FROM poc_notes ORDER BY id")]
print("integrity_check:", integrity)
print("notes:", notes)
assert integrity == "ok", f"integrity_check failed: {integrity}"
assert n1 in notes and n2 in notes, f"missing notes: {notes} want {n1},{n2}"
print("sqlite-level restore OK")
PY

echo "==> boot server on restored DB and read notes over HTTP"
DATA_DIR="$WORKDIR/restored-data" POC_DEV_MODE=1 PORT="$PORT" "$BIN" > "$WORKDIR/server2.log" 2>&1 &
SERVER_PID=$!
trap cleanup EXIT
for _ in $(seq 1 50); do
  curl -fs "http://127.0.0.1:$PORT/api/v1/healthz" >/dev/null 2>&1 && break
  sleep 0.2
done
curl -fs "http://127.0.0.1:$PORT/api/v1/poc/notes" -H 'X-Poc-Principal: alice' | tee "$WORKDIR/restored-notes.json"
echo
python3 - "$WORKDIR/restored-notes.json" "$NOTE1" "$NOTE2" <<'PY'
import json, sys
body = json.load(open(sys.argv[1]))
texts = [n["text"] for n in body["notes"]]
assert sys.argv[2] in texts and sys.argv[3] in texts, texts
print("http-level restore OK:", texts)
PY

echo "PASS: litestream backup/restore demonstrator"

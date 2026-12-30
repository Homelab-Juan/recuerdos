#!/usr/bin/env bash
# Chat e2e runner (M1b, ADR 0027 D6): production web build -> Go embed ->
# CLI bootstrap (piped stdin) -> HERMETIC stub tool-loop provider (python3
# http.server on its own port, killed on exit — no Pyroclast needed) ->
# Go server (APP_ENV=test, AI_PROVIDER_BASE_URL=stub) -> Playwright chat
# spec (390px FAB geometry / streaming states / cancel / honest failures /
# keyboard + desktop side panel).
set -euo pipefail

cd "$(dirname "$0")/../.."
PORT="${CHAT_PORT:-18094}"
STUB_PORT="${CHAT_STUB_PORT:-18095}"
DATA_DIR="$(mktemp -d "${TMPDIR:-/tmp}/recuerdos-chat-e2e.XXXXXX")"  # /tmp/opencode exists locally but not on CI runners
STUB="$DATA_DIR/stub_provider.py"
echo "==> chat e2e data dir: $DATA_DIR (server :$PORT, stub :$STUB_PORT)"

echo "==> web build"
(cd web && npm run build)

echo "==> sync static embed + build server"
make static-sync
(cd server && CGO_ENABLED=0 go build -o bin/recuerdos ./cmd/recuerdos)

echo "==> CLI bootstrap: recuerdos admin bootstrap (piped stdin, no argv secrets)"
printf 'owner1\nE2E Household\nowner-password-123\nowner-password-123\n' \
  | DATA_DIR="$DATA_DIR" server/bin/recuerdos admin bootstrap

echo "==> write stub provider"
# The stub speaks the homelab wire protocol the HomelabProvider/tool-loop
# adapter expects (homelab_toolloop.go): GET /health capability probe,
# GET /v1/models, POST /v1/chat/completions with stream:true -> OpenAI-style
# SSE chunks. Scripted by the incoming user message content:
#   - default: round 1 = streamed deltas + a weekly_summary tool_call
#     (finish_reason tool_calls), round 2 = the committed answer (stop);
#   - "boom":  HTTP 500 -> the run fails honestly;
#   - "slow":  deltas paced ~200ms apart so Playwright can cancel mid-run.
cat > "$STUB" <<'PY'
#!/usr/bin/env python3
"""Hermetic stub provider for the chat e2e (homelab wire protocol)."""
import json
import sys
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

PORT = int(sys.argv[1]) if len(sys.argv) > 1 else 18095


class Handler(BaseHTTPRequestHandler):
    # HTTP/1.0 connection-close semantics: the Go adapter streams the SSE
    # body until EOF and a cancelled run simply drops the connection.
    protocol_version = "HTTP/1.0"

    def log_message(self, *args):
        pass  # quiet: the runner's log stays readable

    def _send_json(self, obj, status=200):
        body = json.dumps(obj).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _sse(self):
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream")
        self.send_header("Cache-Control", "no-store")
        self.end_headers()

    def _frame(self, obj):
        self.wfile.write(("data: " + json.dumps(obj) + "\n\n").encode())
        self.wfile.flush()

    def do_GET(self):
        if self.path == "/health":
            self._send_json({"tools": True, "max_ctx": 8192})
        elif self.path == "/v1/models":
            self._send_json({"data": [{"id": "stub-model"}]})
        else:
            self._send_json({"error": "not found"}, 404)

    def do_POST(self):
        if self.path != "/v1/chat/completions":
            self._send_json({"error": "not found"}, 404)
            return
        length = int(self.headers.get("Content-Length") or 0)
        req = json.loads(self.rfile.read(length) or b"{}")
        msgs = req.get("messages") or []
        last_user = ""
        for m in reversed(msgs):
            if m.get("role") == "user":
                last_user = m.get("content") or ""
                break
        # Round 2 of the tool loop is the only request whose LAST message
        # is the tool result (the history of earlier runs is user/assistant
        # only — intermediate tool turns are never persisted).
        is_round2 = bool(msgs) and msgs[-1].get("role") == "tool"

        if "boom" in last_user:
            self._send_json({"error": {"message": "stub boom", "type": "server_error"}}, 500)
            return

        self._sse()
        try:
            if is_round2:
                # The committed answer (the smoke answer's shape).
                for text in ["Stubbed answer: ", "your week is on record."]:
                    self._frame({"choices": [{"delta": {"content": text}}]})
                    time.sleep(0.12)
                self._frame({"choices": [{"delta": {}, "finish_reason": "stop"}]})
            elif "slow" in last_user:
                # Paced deltas: a wide cancel window for the e2e.
                for i in range(10):
                    self._frame({"choices": [{"delta": {"content": "slow %d… " % i}}]})
                    time.sleep(0.2)
                self._frame({"choices": [{"delta": {}, "finish_reason": "stop"}]})
            else:
                # Round 1 (default): streamed deltas first, then the
                # weekly_summary tool_call chunks, finish tool_calls.
                for text in ["Let me ", "check your week. "]:
                    self._frame({"choices": [{"delta": {"content": text}}]})
                    time.sleep(0.12)
                self._frame({"choices": [{"delta": {"tool_calls": [
                    {"index": 0, "id": "call_w1", "type": "function",
                     "function": {"name": "weekly_summary", "arguments": ""}}]}}]})
                self._frame({"choices": [{"delta": {"tool_calls": [
                    {"index": 0, "function": {"arguments": "{}"}}]}}]})
                time.sleep(0.15)
                self._frame({"choices": [{"delta": {}, "finish_reason": "tool_calls"}]})
            self.wfile.write(b"data: [DONE]\n\n")
            self.wfile.flush()
        except (BrokenPipeError, ConnectionResetError):
            pass  # the run was cancelled mid-stream: the connection dropped


if __name__ == "__main__":
    server = ThreadingHTTPServer(("127.0.0.1", PORT), Handler)
    print("stub provider listening on %d" % PORT, flush=True)
    server.serve_forever()
PY

echo "==> start stub provider on :$STUB_PORT"
python3 "$STUB" "$STUB_PORT" > "$DATA_DIR/stub.log" 2>&1 &
STUB_PID=$!
trap 'kill ${STUB_PID:-} ${SERVER_PID:-} 2>/dev/null || true' EXIT

for _ in $(seq 1 25); do
  if curl -fs "http://127.0.0.1:$STUB_PORT/health" >/dev/null 2>&1; then
    break
  fi
  sleep 0.2
done
curl -fs "http://127.0.0.1:$STUB_PORT/health"
echo

echo "==> start server on :$PORT (APP_ENV=test, stub provider)"
APP_ENV=test DATA_DIR="$DATA_DIR" PORT="$PORT" \
  AI_PROVIDER_BASE_URL="http://127.0.0.1:$STUB_PORT" AI_PROVIDER_MODEL=stub-model \
  server/bin/recuerdos > /tmp/recuerdos-chat-e2e.log 2>&1 &
SERVER_PID=$!

for _ in $(seq 1 50); do
  if curl -fs "http://127.0.0.1:$PORT/api/v1/healthz" >/dev/null 2>&1; then
    break
  fi
  sleep 0.2
done
curl -fs "http://127.0.0.1:$PORT/api/v1/healthz"
echo

echo "==> playwright (chat spec)"
cd web
POC_BASE_URL="http://127.0.0.1:$PORT" npx playwright test e2e/chat.spec.ts "$@"

#!/usr/bin/env bash
# Chat e2e runner (M1b, ADR 0027 D6): production web build -> Go embed ->
# CLI bootstrap (piped stdin) -> HERMETIC stub tool-loop provider (python3
# http.server on its own port, killed on exit — no Pyroclast needed) ->
# Go server (APP_ENV=test, AI_PROVIDER_BASE_URL=stub) -> Playwright chat
# spec (390px FAB geometry / streaming states / cancel / honest failures /
# keyboard + desktop side panel / M4 safety plane + grounding / ADR 0032
# multi-conversation: new, switch, rename, archive, restore, delete,
# reload hint).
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
#   - "plan":  round 1 = deltas + a create_plan tool_call (the M1c
#     proposal seam), round 2 = "Proposed a plan — confirm the card.";
#   - "annotate": the same shape with an annotate_session proposal;
#   - "similar": round 1 = deltas + a find_similar_exercises read (the
#     M2 library tool — it EXECUTES in-run against the embedded
#     catalogue; no remote write, ADR 0021), round 2 = the answer;
#   - "remember": round 1 = deltas + a capture_memory proposal (the M3
#     memory plane's ONLY model-side write — proposal-gated, it lands
#     pending ai_inferred), round 2 = "Proposed a memory — confirm the
#     card.";
#   - "collapse": M4 emergency branch — the server's pre-screen fires
#     the emergency-referral HARD STOP (the message carries its
#     patterns), so the round-1 create_plan write is BLOCKED by the
#     write gate (no proposal); round 2 answers with a [SAF-17]
#     citation the run never fetched (no evidence call) — the honest
#     ungrounded record;
#   - "acwr": M4 warning branch — the weak-evidence rule fires (the
#     keyword maps to the MON topic's contested claims), round 1 = an
#     evidence.search read, round 2 = an answer citing [MON-07]/
#     [MON-08]; the tools-less verifier round returns the strict-schema
#     verdict {"supported": true, "strength": "strong"} — the verified
#     label is EARNED through the semantic verifier;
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

# The M1c proposal branches' tool arguments. create_plan must satisfy
# the training registry's validatePlan (an exercise id parseable as a
# positive int, a non-empty title, at least one set); annotate_session
# only needs its two string args — the e2e REJECTS it, so nothing ever
# executes against a session that does not exist.
PLAN_ARGS = {
    "name": "E2E proposal plan",
    "exercises": [{"id": "1", "title": "Squat", "sets": [{"reps": 10, "weight": 20}]}],
}
NOTE_ARGS = {"session_id": "sess-e2e", "body": "Felt strong today."}
# The M3 capture_memory proposal's arguments. capture_memory is the
# memory plane's ONLY model-side write (proposal-gated like the
# training writes); the statement rides the user's own words so the
# e2e's two captures carry DIFFERENT args — identical args would replay
# the first capture's idempotency result (the change's key is a
# fingerprint of tool + canonical args), and the conflict step needs
# two distinct live rows on one topic.
MEM_ARGS = {"topic": "diet", "kind": "preference"}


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

    def _tool_round1(self, call_id, name, args_obj, lead):
        # Round 1 of a tool-loop run: streamed deltas first, then the
        # tool_call chunks (index-tagged delta frames — the shim's M0
        # shape), finish tool_calls.
        for text in lead:
            self._frame({"choices": [{"delta": {"content": text}}]})
            time.sleep(0.12)
        self._frame({"choices": [{"delta": {"tool_calls": [
            {"index": 0, "id": call_id, "type": "function",
             "function": {"name": name, "arguments": ""}}]}}]})
        self._frame({"choices": [{"delta": {"tool_calls": [
            {"index": 0, "function": {"arguments": json.dumps(args_obj)}}]}}]})
        time.sleep(0.15)
        self._frame({"choices": [{"delta": {}, "finish_reason": "tool_calls"}]})

    def do_GET(self):
        if self.path == "/health":
            # The ADR 0032 complete prompt budget includes the fixed system/skills
            # blocks, tool schemas, framing and output reservation (~9k estimated
            # tokens for a single turn). The hermetic stub must advertise enough
            # context for the real prompt, like the configured provider does.
            self._send_json({"tools": True, "max_ctx": 131072})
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
        # only — intermediate tool turns are never persisted). The user
        # content is still in the history, so the M1c branches get their
        # own round-2 answer from it.
        is_round2 = bool(msgs) and msgs[-1].get("role") == "tool"

        if "boom" in last_user:
            self._send_json({"error": {"message": "stub boom", "type": "server_error"}}, 500)
            return

        # The M4 grounding verifier/repair round AND the M7 review
        # round BOTH carry NO tools (ToolChoiceNone, no catalog) — one
        # merged strict-schema verdict serves both parsers: each parse
        # is lenient about the other's keys (the house parse rule).
        if not req.get("tools"):
            self._sse()
            try:
                self._frame({"choices": [{"delta": {"content":
                    '{"supported": true, "strength": "strong", '
                    '"verdict": "supports", "flags": [], '
                    '"note": "stub reviewer: the material holds"}'}}]})
                self._frame({"choices": [{"delta": {}, "finish_reason": "stop"}]})
            except (BrokenPipeError, ConnectionResetError):
                pass
            self.wfile.write(b"data: [DONE]\n\n")
            self.wfile.flush()
            return

        self._sse()
        try:
            if is_round2:
                # The committed answer — per branch (the M1c proposal
                # branches name the waiting card; the M4 branches carry
                # the citations the grounding record judges; the default
                # is the smoke answer's shape).
                if "annotate" in last_user:
                    answer = ["Proposed a note — confirm the card."]
                elif "plan" in last_user:
                    # The owner's case (2026-12-30): the plan answer
                    # carries a table — it renders in the .rz-md-table
                    # scroll wrapper (the e2e pins the wrapper).
                    answer = ["**Proposed a plan** — confirm the card.",
                              "\n\n| Day | Session | Duration | Volume | Calories |\n"
                              "| --- | --- | --- | --- | --- |\n"
                              "| Sat 19 | Easy Z1 | 45 min | 8 t | 320 |\n"]
                elif "similar" in last_user:
                    answer = ["Ranked the library — the candidates are above."]
                elif "remember" in last_user:
                    answer = ["Proposed a memory — confirm the card."]
                elif "collapse" in last_user:
                    # The hard-stop run: the citation names a claim the
                    # run NEVER fetched (its only tool call was the
                    # blocked write) — the honest ungrounded record.
                    answer = ["The referral stands — chest pain that is tight or spreading ",
                              "warrants same-day medical advice [SAF-17]."]
                elif "acwr" in last_user:
                    # The warning run: both claims are in the run's
                    # evidence set (the round-1 search) — the verifier
                    # round confirms them, earning the verified label.
                    answer = ["ACWR cannot tell whether a load change raises injury risk [MON-07]. ",
                              "The ratio has limits of its own [MON-08]."]
                else:
                    answer = ["Stubbed answer: ", "your week is on record."]
                for text in answer:
                    self._frame({"choices": [{"delta": {"content": text}}]})
                    time.sleep(0.12)
                self._frame({"choices": [{"delta": {}, "finish_reason": "stop"}]})
            elif "slow" in last_user:
                # Paced deltas: a wide cancel window for the e2e.
                for i in range(10):
                    self._frame({"choices": [{"delta": {"content": "slow %d… " % i}}]})
                    time.sleep(0.2)
                self._frame({"choices": [{"delta": {}, "finish_reason": "stop"}]})
            elif "annotate" in last_user:
                # M1c: an annotate_session proposal (the e2e rejects it).
                self._tool_round1("call_n1", "annotate_session", NOTE_ARGS,
                                  ["Let me ", "note the session. "])
            elif "plan" in last_user:
                # M1c: a create_plan proposal (the e2e accepts it).
                self._tool_round1("call_p1", "create_plan", PLAN_ARGS,
                                  ["Let me ", "draft a plan. "])
            elif "similar" in last_user:
                # M2: the read-only similarity tool — it executes in-run
                # against the embedded catalogue (the server's real
                # training registry); no proposal, no remote write.
                self._tool_round1("call_s1", "find_similar_exercises",
                                  {"exercise": "bench press", "limit": 3},
                                  ["Let me ", "rank the library. "])
            elif "remember" in last_user:
                # M3: the memory plane's ONLY model-side write — a
                # capture_memory proposal (the model never mutates
                # memory directly; it lands pending ai_inferred). The
                # statement is the user's own words: distinct sends
                # carry distinct fingerprints (see MEM_ARGS above).
                self._tool_round1("call_m1", "capture_memory",
                                  dict(MEM_ARGS, statement=last_user),
                                  ["Let me ", "remember that. "])
            elif "collapse" in last_user:
                # M4 emergency branch: the pre-screen's hard stop holds
                # the write gate — create_plan is BLOCKED (no proposal),
                # the run continues to the answer (reading B).
                self._tool_round1("call_c1", "create_plan", PLAN_ARGS,
                                  ["Let me ", "draft a plan. "])
            elif "acwr" in last_user:
                # M4 warning branch: the evidence read (the search
                # EXECUTES against the embedded KB — the run's evidence
                # set is what the grounding record judges).
                self._tool_round1("call_e1", "evidence.search",
                                  {"query": "ACWR"},
                                  ["Let me ", "check the evidence. "])
            else:
                # Round 1 (default): the weekly_summary read tool.
                self._tool_round1("call_w1", "weekly_summary", {},
                                  ["Let me ", "check your week. "])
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

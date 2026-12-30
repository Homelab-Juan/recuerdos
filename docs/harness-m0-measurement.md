# Personal AI Harness — M0 measurement record (2026-12-30)

- **Status:** M0 evidence recorded. This document **makes no capacity policy
  decision**; the M1a concurrency cap, above-cap behaviour, coach
  coordination and seed-tool pair remain owner decisions in
  [ADR 0027](decisions/0027-personal-ai-harness-runtime.md) (open decisions
  #2 and #4).
- **Authority:** [ADR 0027](decisions/0027-personal-ai-harness-runtime.md) D3
  and D6 (M0), [ADR 0028](decisions/0028-personal-context-and-deletion-semantics.md) §2,
  [TESTING_STRATEGY.md](../TESTING_STRATEGY.md) §2.1.
- **Date of measurement:** 2026-12-30, 11:37–11:41 UTC.
- **Scope:** read-only HTTP probes of the installed Pyroclast instance plus
  SQLite/FTS5 verification on `modernc.org/sqlite` v1.64.0. No
  `/v1/embeddings` probe (Pyroclast has no such endpoint); no configuration
  change, no dependency install, no runtime code, no schema, no route, no
  scheduler.

## Installed configuration

Observed via `GET /health`, `/v1/models`, `/v1/context`, `/v1/props`,
`/v1/status`, `/v1/stats`, `/v1/metrics` and the running process command
line:

- **Engine:** Pyroclast `0.6.24`, OpenAI-compatible, `127.0.0.1:8083`
  (also listening on `8082`; both ports reported the same engine, model and
  stats).
- **Model:** `OpenUncensored_Qwen4-35B-A3B-Uncensored-Q4_K_M` (`arch:
  qwen4`, shim `qwen4-tools`, `tools: true`, `vision: true`,
  `vram_experts: 5565 / total_experts: 10240`).
- **Context:** `max_ctx` / `context_length` / `n_ctx` = `884736`;
  modalities `vision: true`, `audio: false`.
- **Slots / KV:** `/v1/props` `total_slots: 3`; command line:
  `--slots 3 --reserve 4 --kv int8 --guess 3 --chunk 2048 --table disk
  --ram 20 --park 8 --eyes <mmproj f16.gguf>`.
- **Access:** no authentication required on the probed loopback endpoints
  (GETs succeeded without credentials; POSTs accepted a placeholder bearer
  header).
- **Idle state:** `active: 0`, `decoding: 0`, `queued: 0`, `slots: 3`;
  `/v1/metrics` exposes prompt/generation/cache counters.

**Retraction:** the earlier fixed "3 concurrent slots" observation from the
§3s probe is **not** a capacity contract. `--slots 3` is the configured
runtime value and the observed maximum concurrent decoding in these probes;
capacity policy is a separate decision.

**Method.** Probe requests used `temperature: 0` and
`reasoning_effort: "none"`. Concurrency runs issued `k` simultaneous
non-streaming chat completions (`k = 1, 3, 4, 5`; prompt "Write a 35 word
paragraph about databases", `max_tokens: 128`) and sampled `/v1/stats` every
100 ms. Streaming runs used long generations (`max_tokens: 512`), sampled
stats, and closed real client sockets to test cancellation. A first
streaming/cancel script called `HTTPConnection.close()` after the response
had detached its socket; that close was a no-op and its "cancel" timing is
discarded. The cancellation figures below come from a focused rerun that
held the underlying socket and issued `shutdown(SHUT_RDWR)` + `close()`,
confirmed by the server's `| cancelled` log line. The client-timeout probe
was rerun cleanly as well.

## Concurrency, queueing, 429 and timeouts

| k concurrent | wall (s) | statuses | max decoding | max active | observed queue samples | per-request elapsed (s) |
|---|---|---|---|---|---|---|
| 1 | 0.431 | 1 × 200 | 1 | 1 | 0 | 0.431 |
| 3 | 1.209 | 3 × 200 | 3 | 3 | transient `queued` samples (max 2) | 1.209, 1.209, 1.209 |
| 4 | 1.450 | 4 × 200 | 3 | 4 | `queued` up to 2 | 1.101, 1.449, 1.102, 1.102 |
| 5 | 1.819 | 5 × 200 | 3 | 5 | `queued` up to 3 | 1.818, 1.103, 1.818, 1.103, 1.103 |

- **No HTTP 429 was returned** for any `k` up to 5. Excess requests beyond
  the configured 3 slots queue server-side and complete with 200 once a slot
  frees. `active` counts queued plus decoding requests; `decoding` never
  exceeded 3.
- Queueing is silent to the client (no admission/queue-position response
  signal observed). At `k = 4` and `k = 5` the excess requests waited for a
  slot to finish and then completed. The k=3 run also showed brief `queued`
  samples while all three finished together; treat `queued` as a
  point-in-time server counter during slot admission rather than an exact
  queue-depth contract.
- **No server timeout or hang** was observed within the probe windows;
  queued work completed once a slot became free.
- **Client timeout while queued:** with 3 long streams filling all slots, a
  fourth non-streaming request with a 1.0 s client timeout ended in a client
  `TimeoutError` at 1.0 s; 0.4 s later `/v1/stats` showed `active: 3`,
  `decoding: 3`, `queued: 0`. The abandoned queued request was removed and
  did not later execute; the three active streams were unaffected.

## Streaming occupancy and cancellation

- **Three concurrent streams** opened sequentially, all HTTP 200; first
  content delta arrived at TTFB 0.101 s / 0.101 s / 0.105 s (separate run:
  0.10 s / 0.09 s / 0.10 s). While streaming: `active: 3`, `decoding: 3`,
  `queued: 0`, all slots in `writing` state. Streaming holds a slot for the
  whole generation.
- **Fourth request while three streams are active:** `active: 4`,
  `decoding: 3`, `queued: 1`; it did not complete before a slot was freed.
- **Cancellation frees capacity.** In the corrected focused run, three long
  streams (`max_tokens: 512`) were decoding; a fourth short request queued
  (`queued: 1` at +0.8 s). Closing one active stream's TCP socket produced a
  server log `| cancelled` line (the slot stopped at 87 written tokens
  instead of 512), `queued` dropped to 0 within ≤0.15 s, and the queued
  fourth request ran on the freed slot and completed **0.451 s after the
  cancel** (elapsed 1.162 s from its own start, response `FOUR`). Closing
  the remaining two stream sockets likewise produced `| cancelled` lines at
  110 and 114 tokens. All slots returned to `idle`. Cancellation therefore
  propagates by closing the HTTP request connection; the server logs the
  cancellation and releases the slot promptly.
- **Not measured:** cancellation of an already-queued request beyond the
  client-timeout case above; provider-specific cancel endpoint (none was
  used); long-duration saturation beyond ~6 s per stream; concurrent coach
  scheduler workload (no coach job was running during M0).

## Tool calling

The probe exposed one read-only-style tool schema (`get_weather` with
required `city` and optional `unit` enum) and exercised the `qwen4-tools`
shim:

| Case | Result |
|---|---|
| Single tool call (`tool_choice: auto`, `parallel_tool_calls: false`) | HTTP 200, 0.269 s, `finish_reason: tool_calls`; message keys `content`, `role`, `tool_calls`; `content: null`; one call with `id`, `type: function`, `function.name`, JSON-string `arguments` (`{"city": "Paris"}`) |
| Multi-round (assistant tool call + `role: tool` result + follow-up user turn) | HTTP 200, 0.215 s, `finish_reason: stop`, coherent final text answer; no second tool call |
| Parallel tool calls (`parallel_tool_calls: true`) | HTTP 200, 0.34 s, `finish_reason: tool_calls`, two calls in one message (`Paris`, `Berlin`) with distinct IDs |
| Streaming tool call (`stream: true`) | HTTP 200 `text/event-stream`; 4 frames: role delta, a `delta.tool_calls` frame carrying `index`/`id`/`type`/`function.name`/JSON `arguments`, final `finish_reason: tool_calls`, then `[DONE]`. This sample delivered the complete call in one delta; the harness must still reassemble `tool_calls` deltas by `index` per the OpenAI streaming format |
| Malformed tool arguments in assistant history (`arguments: "{not valid json"` followed by a tool result) | HTTP 200 "accepted"; the shim does **not** validate historical arguments |
| Invalid tool definition (function missing `name`) | HTTP 200 "accepted"; the shim does **not** validate the tool catalog |

Implication for M1a: the harness must validate its own tool definitions and
tool arguments, enforce the read-only allowlist itself, and reassemble
streamed tool-call deltas; the provider is not a validation boundary.

## Structured output (`response_format: json_schema`)

- **Valid schema** (object with `answer: string`, `count: integer`,
  required both, `additionalProperties: false`): 3/3 runs HTTP 200, exact
  JSON content `{"answer": "OK", "count": 3}`, elapsed 0.135 / 0.060 /
  0.059 s.
- **Unsupported keywords** rejected with HTTP 400:
  `not`, `patternProperties`, `uniqueItems`, `contains`, `multipleOf`, `if`.
- **`oneOf`** accepted (HTTP 200, `{"answer":"OK"}`; treated as
  `anyOf`-style by the shim).
- **`json_object`** mode works (HTTP 200, `{"ok": true}`).

Implication: future structured-output use must stay within the supported
keyword subset and validate the parsed result server-side; no schema keyword
outside the measured subset may be assumed.

## SQLite FTS5 and vector status

- `server/go.mod` pins `modernc.org/sqlite v1.64.0` (Go 1.27).
- The driver reports SQLite 3.54.1 with `ENABLE_FTS5`; creating an FTS5
  table, inserting a row and `MATCH` querying succeed. FTS3 and FTS4 fail
  with `no such module`.
- Covered permanently by `TestSQLiteFTS5Available` in
  `server/internal/platform/fts5_test.go` (compile options, FTS5 create/
  insert/match, FTS3/4 rejection). `TestSQLiteVecPackageNotImported` asserts
  no Go source imports `modernc.org/sqlite/vec`.
- No `/v1/embeddings` endpoint was probed or assumed; vectors/embeddings
  remain unapproved and `modernc.org/sqlite/vec` remains unimported.

## Limits of this evidence

- One model, one quantization (`Q4_K_M`), one shim (`qwen4-tools`), one
  process with `--slots 3` and int8 KV; results are not portable to other
  configurations without re-measuring.
- Short prompts/generations only (≤512 tokens); no long-context, vision,
  tool-schema-complexity or many-round stress tests.
- No concurrent coach scheduler workload was run; whether harness runs and
  coach jobs need coordination is not settled by M0 alone (no contention was
  observed because none was generated).
- No qualitative evaluation of tool-call accuracy or structured-output
  fidelity across varied prompts; no privacy or auth testing of the provider
  (loopback, no auth).

## Decision inputs for the owner (still open)

1. **M1a capacity policy (ADR 0027 D3 / open decision #2):** the single
   configurable per-process concurrency cap value/default for harness runs,
   what happens above the cap in the harness (local queue vs refuse vs rely
   on provider queue), and whether harness runs and the existing coach
   scheduler coordinate now. M0 shows the provider queues silently beyond 3
   slots, returns no 429 in the measured range, and frees capacity promptly
   when a client aborts. No shared scheduler is authorized in M1a unless the
   owner decides contention warrants it; the existing coach scheduler stays
   untouched.
2. **Seed tool pair (open decision #4):** exactly two existing read-only
   training/health tools for M1a (candidate pairs: `weekly_summary` +
   `health_period_summary`, or `list_workouts` + `health_trend`).

No capacity constant, scheduler change or tool-pair choice is made by this
record. **Resolution (owner 2026-12-30):** decision #2 → cap default **2**,
above-cap **bounded FIFO wait**, coach **independent/uncoordinated**;
decision #4 → seed the **full existing read-only training/health catalog**
(positive allowlists, minus write tools). Both are recorded in
[ADR 0027](decisions/0027-personal-ai-harness-runtime.md).

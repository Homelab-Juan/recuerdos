# AI architecture

- **Status:** *Accepted boundaries (ADR 0019, owner decision 2026-12-28);
  **Slices 2a + 2b implemented (2026-12-28/29)** — `server/internal/ai`
  serves `POST /api/v1/ai/ask` (+ save-as-insight), `GET /api/v1/ai/status`,
  `GET/DELETE /api/v1/ai/insights` behind the session seam, with the
  deterministic baseline + homelab LLM provider classes, the full intent
  router, the consent gate, `AiInsight` persistence (migration `00013`)
  with invalidation labelling, and the response validator with one
  bounded repair retry. No new dependency (`server/go.mod` unchanged).
  Slice 2a was live-verified against the owner's pyroclast endpoint
  (capabilities negotiated via `/health`, model auto-resolved via
  `/v1/models`, cited narration, payload-free audit). Slice 3
  implemented (health tool registry + the ADR 0020 side-by-side bundle;
  U-54 resolved). Slice 4 implemented (versioned AI plans record —
  migration `00014`, deterministic draft composition, idempotent
  confirmation, revision-guarded immutable versions, plan-linked
  feedback; the confirmation UI lives with openGym's Coach per ADR 0022
  D4). Slice 5 recorded ([ADR 0023](docs/decisions/0023-external-ai-provider-egress-programme.md)
  external-egress closure programme + [ADR 0024](docs/decisions/0024-offline-training-working-set.md)
  offline working set, both Proposed; fail-closed egress + health-scope
  gate tests landed). **All five slices implemented or recorded**; the
  remaining Open items are owner/device-gated (external provider
  selection, GM2 publishing checks, U-36 scope, Speediance reconnect).
  This document fixes the boundaries so the AI milestone cannot accidentally
  widen data access.
- **Companion ADRs:** [ADR 0019](docs/decisions/0019-ai-foundation-and-provider-classes.md)
  (**Accepted 2026-12-28**) splits U-20 so the local AI foundation
  (`DeterministicPlanner` + operator-configured homelab LLM — validated
  instance: the owner's `pyroclast` server) proceeds without an external
  provider choice; [ADR 0020](docs/decisions/0020-cross-domain-training-health-side-by-side-analysis.md)
  (**Accepted 2026-12-29** — U-54 resolved; Slice 3 implements the
  side-by-side bundle).
  Target design: [docs/AI_PERSONAL_TRAINER_ARCHITECTURE.md](docs/AI_PERSONAL_TRAINER_ARCHITECTURE.md).
  External-provider selection (U-20, narrowed) and U-53 remain Open;
  U-54 is resolved by ADR 0020's acceptance.
- Normative companions: [SECURITY_AND_PRIVACY.md](SECURITY_AND_PRIVACY.md)
  §§7, 10 (AI inherits visibility; never bypasses it),
  [DOMAIN_MODEL.md](DOMAIN_MODEL.md) §5.3 (AiInsight provenance),
  [DATA_GOVERNANCE.md](DATA_GOVERNANCE.md) (training consent default-off).

## 1. Principles

1. **AI is optional and subordinate.** Every number the UI shows as fact
   comes from deterministic server computation. The model narrates,
   explains, and drafts — it never becomes the ledger.
2. **No arbitrary SQL, ever.** Models never compose or execute SQL (or any
   query language) and never receive database credentials, file paths, or
   raw table access (AGENTS.md §2.7).
3. **Authorization precedes context.** Context assembly runs server-side
   through the same visibility/scope machinery as API queries
   (SECURITY §3). If a principal cannot read a record via the API, the
   model cannot receive it via a tool.
4. **Consent precedes egress.** Data leaving the homelab to an external
   provider requires operator configuration *and* the requesting user's
   explicit consent for that data scope (§4).
5. **Provenance or it didn't happen.** Answers that cite financial/health
   facts carry structured references to the records/tools that produced
   them (DOMAIN_MODEL §5.3); uncited quantitative claims are a defect.

## 2. Provider classes and deterministic baseline (one adapter contract, three inference deployments)

| Class | Where inference runs | Data egress | Status |
|---|---|---|---|
| Local deterministic baseline (`DeterministicPlanner`) | Go server; server-computed summaries + rule-based plan drafts, no model | None | **Accepted** baseline (ADR 0019 D1, 2026-12-28); unblocks foundation without U-20 |
| Local browser inference | On-device (WebGPU/WASM runtimes — candidates only, none selected) | None (data never leaves device) | Future; capability-gated by device/browser (esp. iOS) |
| Local homelab inference | A model server on the household LAN (operator-configured endpoint) | LAN only (operator configuration obligation, verified at deployment) | **Accepted** first LLM class (ADR 0019 D1); validated instance: the owner's `pyroclast` server (2026-12-28 probe recorded in the ADR); endpoint via operator env, cluster reachability deferred |
| External providers | Third-party API | **Consent-gated egress of authorized scope** | Future; provider identity/costs/training terms remain *Unresolved* (narrowed U-20, ADR 0019 D2) |

The deterministic baseline is not an inference provider. The three inference
deployments sit behind one server-side **provider adapter interface**
(capability negotiation §3). The browser never calls a provider directly
with credentials: API keys live server-side, calls are attributed to a
principal + consent record, and egress is auditable. (Browser inference
is the exception by definition — there the *model*, not data egress, is
local; credentials still never ship to the client.)

## 3. Provider adapters and capability negotiation

Adapter capabilities (negotiated per provider/config, cached server-side):

- `chat` (plain completion), `toolCalling` (typed tool invocation),
  `structuredOutput` (schema-constrained JSON), `maxContextTokens`,
  `vision` (future; attachments analysis — not v1), `streaming`.

The orchestration layer picks the cheapest sufficient provider *the user
has consented to for the requested scope* and degrades honestly:
no tool calling ⇒ deterministic tool results are pre-fetched by the
server and injected as context instead of model-invoked tools; no
structured output ⇒ server-side schema validation + repair/retry policy,
and free-text fallbacks are labelled unvalidated. Capability absence is
surfaced in UI, never papered over by sending raw data instead.

## 4. Consent and data disclosure

- Consent is **per provider × per data scope** (e.g. "shared finance
  summaries", "my private finance", "my health"), granted by the user
  whose data it is (both members must consent for shared-scope egress;
  either member's private scope needs only theirs). Default: **no egress**.
  Training scopes are distinct and granular (ADR 0012 D8): training
  summaries / session detail / feedback effort / feedback notes —
  free-text notes are **excluded from external-provider egress by
  default** even when a broader training scope is consented. GMVoice's
  own Coach consent never transfers to Recuerdos.
- Before first egress (and whenever scope/provider changes) the UI shows
  exactly what categories/aggregates will be sent. Raw transaction dumps
  to external providers are discouraged by design: prefer server-computed
  aggregates/citations as context.
- Consent revocation stops new egress immediately; already-sent prompts
  are outside retrieval (disclosed in UI text at consent time).
- Local-browser and local-homelab providers need no egress consent but
  still require the scope rules of §5 (a local model can still leak
  across principals if context assembly is sloppy — it must not be).

## 5. Context assembly and deterministic tools

The model receives two kinds of input, both built server-side:

1. **Deterministic tool results** — typed, authorized functions, e.g.
   (proposed names): `getAccountBalances(scope)`,
   `listTransactions(filter, scope)`, `spendingByCategory(period, scope)`,
   `cashflowSeries(period, scope)`, `listWorkouts(range)`,
   `healthTrend(kind, range)`. **The principal is never a tool
   argument** (ADR 0012 D8 supersedes any `user`-parameter example for
   training, and the same rule should be read into the finance/health
   examples): scope derives server-side from the authenticated session
   (ADR 0006 seam) and is re-derived per request — a model-supplied user
   id must have no effect. Each tool enforces §3/SECURITY scoping
   internally, returns bounded structured data, and records the source
   references it touched. **All arithmetic lives in tools/server code**
   — the model may format totals it was given; it must not invent or
   recompute them in prose arithmetic.

   **Training tool set (target remains Proposed under ADR 0012 D8; a
   read-only seam is implemented in M13, but no AI runtime is connected):**
   `list_workouts` (bounded summaries), `get_workout` (normalized
   exercises/sets and allowlisted reported fields; archived raw payloads
   excluded), `exercise_progression`, `weekly_summary`, `compare_periods`,
   `list_plans`, `list_plan_versions`, `list_preferences`, `list_exercises`,
   and `preview_plan_publish` (dry run only). The registry derives scope
   from the server-resolved principal and applies the same owner SQL checks
   as the API. It intentionally does not expose plan create/update,
   annotations, preference writes, or remote publication to a model; those
   remain explicit user/API flows. The planned catalogue-gated
   `muscle_distribution`, feedback consent scopes, model citations, and
   complete AI orchestration are not implemented. **Completeness metadata is
   returned on current tool results:** last-sync snapshot, covered windows,
   owner session count, unreadable count, derivation/contract versions, and
   UTC timestamp basis; bounded list/progression summaries also label
   truncation. These summaries do not claim account-local timezone or verified
   load units. The fuller metadata contract
   remains mandatory before quantitative tools are connected to a model.
   Un-citable training questions (injury prediction, medical diagnosis,
   precise recovery scores, exact 1RM as measurement, causation) are refused
   or labelled estimates-only, never narrated as facts (discovery §11).

   **Health tool set (Proposed, ADR 0013 D8; gated on Roadmap 9 provider
   class + principal-derived scope authorization per Accepted ADR 0019 D1/D3
   and on health data existing; external health egress additionally requires
   U-53/U-20 + explicit consent — none is implemented):**
   `list_health_measurements` (kind/range → bounded summaries with
   class badges and bucket labels), `get_health_measurement` (one
   event as in the detail projection; profile-snapshot fields only
   under the H3 scope below), `health_trend` (point series +
   deterministic calculations, each value-or-`insufficient_data`
   with distinct-day counts), `health_period_summary` (counts,
   coverage, gaps — no interpretation), `compare_health_periods`
   (two-range deltas, single-bucket only; bucket change inside a
   range refuses with a labelled reason). **Completeness metadata
   is mandatory on every health tool output:** ingestion snapshot
   time, covered/requested range, point + distinct-day counts,
   gap summary, the single comparability bucket used (incl. client
   `calculator_id` or `unknown_legacy` — composition values are
   frozen client-calculated outputs, audited M10.1.1, never
   provider-reported or server-recalculated),
   `timezone_basis`, `derivation_version` (H-8/H-12) — quantitative
   claims without it are defects per §1.5. All arithmetic is
   server-side; sparse data is reported as `insufficient_data`,
   never filled narratively. Consent scopes are granular and
   distinct (ADR 0013 D8): **H1** trend summaries, **H2**
   measurement detail, **H3** profile-snapshot fields + raw
   impedance inputs — H3 is excluded from external-provider egress
   by default even under H1/H2 and needs its own explicit opt-in
   (confirmation U-53); device/external refs are never egressed
   under any scope. Diagnosis, healthy-range verdicts,
   metabolic-age interpretation, BMR-based prescriptions, weight
   targets, injury/illness prediction, and causation claims are
   refused or labelled estimate-only (restating the labelled tool
   value, adding no grading). AI interpretations are never adopted
   as measurements (DATA_GOVERNANCE §8) and never enter trends.

   **Kitchen AI — deferred, withdrawn from active AI scope (M10.2.1):**
   the M10.2 discovery §8 kitchen tool set and its proposed K1/K2/K3
   consent scopes are **not** part of the active AI roadmap and
   authorize nothing: no kitchen tool, scope, composite or write
   proposal exists or is sequenced. Kitchen/Grocy/Mealie/Cookidoo are
   deferred future exploration together with their AI layer (not a
   permanent exclusion); the §8 research is retained in the discovery
   as historical/future-reference material only. Any future kitchen AI
   would require Kitchen itself to be reopened first (fresh owner
   decision + Kitchen ADR + instance inspection, ROADMAP "Deferred"),
   then its own consent scopes and tools defined under §§1–5 above.
    Cross-domain composites generally remain side-by-side panels only
    (U-54, §7). **Amendment ([ADR 0020](docs/decisions/0020-cross-domain-training-health-side-by-side-analysis.md),
    Accepted 2026-12-29; Slice 3 implements it):** a deterministic Training + Health side-by-side bundle
    (`compare_training_health_periods`) with independent metrics, provenance and
    completeness metadata per block plus date-alignment only. Each block remains
    explicitly labelled by domain and scope; unconsented/underivable components are
    omitted-and-labelled. Causal narration is refused; no merged cross-domain metric,
    flattened/unlabelled/pooled context or household Training/Health aggregate is
    allowed. U-54 itself remains Open pending owner decision.
2. **Bounded conversational context** — the user's question, prior
   turns within the same consented scope, and tool results. Context is
   assembled fresh per request from the principal's current rights
   (membership revoked mid-conversation ⇒ next request re-scopes).

Tools are read-only in v1. Any future write-capable tool (e.g. "draft a
transaction") must produce a **proposal** the user confirms through the
normal offline-mutation path — models never mutate directly.

## 6. Structured responses, provenance, errors

- Responses that feed UI facts or saved insights must validate against a
  JSON schema (adapter `structuredOutput` where available); failures
  follow a bounded repair/retry policy, then an honest error state.
- Every quantitative claim in a saved `AiInsight` carries `source_refs`
  (entity IDs + tool names + scope digest, DOMAIN_MODEL §5.3).
  *Proposed generalisation (M10.2, discovery §8.3):* `scope_digest`
  covers per-domain `source_snapshots[]` (domain, tool, scope label,
  as-of, derivation/normalization version, contract version, snapshot
  ref, covered range, bucket) invalidated independently per domain —
  DOMAIN_MODEL §5.3 text itself is unchanged until its own gate, as it
  today mandates snapshots only for training-citing insights.
  (Kitchen snapshot/version analogues from M10.2 discovery §8.3 are
  deferred with Kitchen itself, M10.2.1 — not active AI scope.)
  Ephemeral chat answers show citations inline where the
  provider/UI supports it.
- **Model limitations are stated in-product:** hallucination risk,
  staleness (context is a snapshot), and "not financial/medical advice"
  labelling, especially for health. Errors (provider down, timeout,
  rate-limit, refusal) degrade to deterministic features — the app must
  remain fully usable with AI disabled entirely.
- Cost/latency budgets and provider failover order are *Unresolved* (U-20)
  until an **external** provider is chosen; no budget is invented here. The
  local provider classes accepted in
  [ADR 0019](docs/decisions/0019-ai-foundation-and-provider-classes.md)
  D1 require no external budget and do not resolve U-20.

## 7. Future analytics (finance, workouts, health)

The same tool/consent/provenance machinery extends by domain. **Sequence
(Accepted ADR 0019 D3):** provider-agnostic AI foundation with local provider
classes (`DeterministicPlanner` + homelab LLM) alongside canonical
Training core, then training tools (over Recuerdos-normalized training
data, regardless of acquisition source — ADR 0012 D1/D5/D5′/D5″; never over
GMVoice-held data directly), then health tools (over canonical-unit
measurements; Health initially weight tracking/body composition, distinct
from Training) and side-by-side cross-domain bundles, then versioned
AI workout plans. Finance tools remain available early via the existing
`finance.Service`. Kitchen AI tools are **not** in this sequence
(deferred with Kitchen, M10.2.1; §5). Cross-domain questions use
side-by-side panels only — and, per
[ADR 0020](docs/decisions/0020-cross-domain-training-health-side-by-side-analysis.md)
(Accepted 2026-12-29; Slice 3 implemented), independent Training + Health side-by-side bundles with
date alignment only — never a merged metric or merged/pooled context
(U-54, discovery §8.1).
**Explicitly out of scope for the initial AI implementation:** fine-tuning,
embeddings, vector databases, RAG over raw documents, and any model
infrastructure beyond calling a provider adapter. Attachments/vision and
bank-statement parsing are future features requiring their own consent
and accuracy gates.

## 8. Security invariants specific to AI (release blockers)

1. A tool result never contains data outside the requester's visible
   scope; the transfer projection (SECURITY §4) applies inside tools too.
2. External-provider requests are impossible without operator config +
   current user consent for that scope; CSP `connect-src` exceptions, if
   ever needed, are reviewed per SECURITY §6.
3. Model output is untrusted: rendered as text, schema-validated where
   factual, never executed as SQL/HTML/code, never auto-applied as a
   mutation.
4. Prompts/contexts containing private data are never logged
   (SECURITY §8); provider-side retention is disclosed at consent time.

# AI architecture

- **Status:** *Proposed*. No AI code, provider, model, or dependency exists
  in the repository today (verified: `web/package.json`, `server/go.mod`
  contain no AI packages). This document fixes the boundaries so a future
  AI milestone cannot accidentally widen data access.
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

## 2. Provider classes (one adapter contract, three deployments)

| Class | Where inference runs | Data egress | Status |
|---|---|---|---|
| Local browser inference | On-device (WebGPU/WASM runtimes — candidates only, none selected) | None (data never leaves device) | Future; capability-gated by device/browser (esp. iOS) |
| Local homelab inference | A model server on the household LAN (operator-configured endpoint) | LAN only | Future; endpoint/config *Unresolved* (U-20) |
| External providers | Third-party API | **Consent-gated egress of authorized scope** | Future; no provider selected |

All three sit behind one server-side **provider adapter interface**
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

   **Training tool set (Proposed, ADR 0012 D8; gated on Roadmap 9/U-20 —
   none is implemented):** `list_workouts` (date range → bounded session
   summaries), `get_workout` (session id → exercises/sets; reported vs
   derived labelled, hidden≡missing, **no telemetry in v1**),
   `exercise_progression` (catalogue key preferred; name-based lookup
   labelled fuzzy — name strings have no stable identity; Recuerdos-
   calculated PRs included here, always labelled apart from
   device-reported PR flags), `weekly_summary` (week in the recorded
   per-record timezone), `muscle_distribution` (catalogue-gated —
   unavailable until ADR 0012 D7's catalogue milestone; attribution
   version + snapshot pinned), `compare_periods` (deterministic deltas
   of the above over two ranges), `get_feedback` (owner-only; notes
   egress per §4 scopes above). **Completeness metadata is mandatory on
   every training tool output:** sync snapshot time, covered range,
   unreadable-session count, `derivation_version`, and catalogue
   snapshot when used — without it, progression/weekly claims silently
   undercount (e.g. deleted-template sessions) and are defects per §1.5.
   Saved-insight `scope_digest` (DOMAIN_MODEL §5.3) must carry that
   derivation/sync snapshot so derivation changes invalidate stale
   numbers. Un-citable training questions (injury prediction, medical
   diagnosis, precise recovery scores, exact 1RM as measurement,
   causation) are refused or labelled estimates-only, never narrated
   as facts (discovery §11).

   **Health tool set (Proposed, ADR 0013 D8; gated on Roadmap 9/U-20
   and on health data existing — none is implemented):**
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

   **Kitchen tool set (Proposed, M10.2 discovery §8; gated on Roadmap 9/U-20
   AND on a Kitchen v1 existing — none is implemented, no kitchen ADR yet):**
   `stock_snapshot` (Grocy-projected quantities as reported, source +
   contract version, `fetched_at`, `source_up`/`last_success_at`),
   `get_recipe` (ingredients as reported, recipe version/hash, per-ingredient
   completeness flags), `find_recipes_with_stock` (recipe snapshot per match,
   match-rule version, matched/missing counts, corpus searched, stock
   freshness), `meal_suggestions_from_stock` (deterministic server ranking
   rule + version — the model narrates, never silently ranks), `shopping_gap`
   (required-vs-on-hand units as reported, conversion version, unknown units
   preserved). **Stale is a first-class outcome:** stock is
   external-authoritative and continuously changing (unlike
   Recuerdos-owned training/health copies), so outputs refuse
   (`source_unavailable`) or degrade to a snapshot explicitly labelled
   STALE with age — cached stock is never presented as current, and
   unknown quantity ≠ 0. Consent scopes (Proposed): **K1** stock/shopping
   aggregates, **K2** recipe/meal-plan detail (household-shared; both
   members for external egress), **K3** preferences/free-text notes —
   excluded from external egress by default, H3-class (dietary/allergy
   notes can reveal health conditions). Precise kcal/protein totals are
   refused unless every ingredient carries quantity + known unit + source
   nutrition; allergen "safe for you" verdicts are refused (restate
   labelled source data only). Cross-domain composites
   (`finance_month_summary`, `training_vs_health_period_compare`) present
   side-by-side panels only (U-54): per-component scopes labelled,
   unconsented/underivable components omitted-and-labelled, causation
   narration refused, no merged cross-domain metric and no household
   training/health aggregate. Meal-plan write proposals confirm through
   the kitchen provider API after Recuerdos-side preview (offline/
   idempotency semantics depend on the inspected contract — Kitchen ADR
   must state them); routine proposals are blocked until a training
   planning object exists (discovery §7/§8.4).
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
  today mandates snapshots only for training-citing insights. Kitchen
  analogues of `derivation_version`: match-rule/conversion versions,
  stock/recipe snapshot hashes. Ephemeral
  chat answers show citations inline where the provider/UI supports it.
- **Model limitations are stated in-product:** hallucination risk,
  staleness (context is a snapshot), and "not financial/medical advice"
  labelling, especially for health. Errors (provider down, timeout,
  rate-limit, refusal) degrade to deterministic features — the app must
  remain fully usable with AI disabled entirely.
- Cost/latency budgets and provider failover order are *Unresolved* (U-20)
  until a provider is chosen; no budget is invented here.

## 7. Future analytics (finance, workouts, health)

The same tool/consent/provenance machinery extends by domain: finance
trends/anomaly narration first, then workout summaries (over
Recuerdos-normalized training data, regardless of acquisition source —
ADR 0012 D1/D5; never over GMVoice-held data directly), then health
trends (over canonical-unit measurements), then kitchen tools (§5,
M10.2 Proposed) only after a Kitchen v1 domain exists. Cross-domain
questions use side-by-side panels only (U-54) — never a merged metric
or merged context (discovery §8.1).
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

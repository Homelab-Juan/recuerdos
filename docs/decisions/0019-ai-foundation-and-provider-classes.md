# ADR 0019 — AI foundation provider classes and consent-gated external egress (U-20 split)

## Status

**Accepted (owner decision, 2026-12-28).** D1–D3 are accepted: U-20 is split, the
local foundation (`DeterministicPlanner` + `HomelabLLMProvider`) is authorized, and
external providers stay fail-closed. At acceptance no AI code, provider, model or
dependency existed in the repository (`AI_ARCHITECTURE.md` status; verified in
`server/go.mod` and `web/package.json`); implementation proceeds as AI Personal
Trainer sub-slices 2a/2b (`docs/AI_PERSONAL_TRAINER_ARCHITECTURE.md` §7). U-20
remains **Open** in its narrowed form: external-provider identity, cost/latency
budgets, failover order and train-on-your-data terms.

## Owner decision record (2026-12-28)

The owner accepted D1–D3 and directed the AI integration to start on the
household's own always-on local inference server:

- **Validated homelab instance:** `pyroclast-serve` — Pyroclast engine 0.6.24,
  `OpenUncensored_Qwen4-35B-A3B-Uncensored-Q4_K_M` on the owner's RX 7900 XTX
  desktop, 24/7 (it also doubles as the room heater). Probed live 2026-12-28:
  OpenAI-compatible `/v1/chat/completions`, `/v1/models`, `/health`; capabilities
  `chat` ✓, `toolCalling` ✓ (`qwen4-tools` shim), `structuredOutput` ✓
  (`response_format: json_schema`), `streaming` ✓ (SSE), `maxContextTokens` =
  884,736; `vision` ✗ (mmproj fetchable on demand); prefix-cache telemetry
  (`cached_tokens`) and 3 concurrent chat slots; ~58–89 tok/s generation with
  speculative decoding. Binds `127.0.0.1:8083`, no auth.
- **Endpoint configuration:** operator env — `AI_PROVIDER_BASE_URL`,
  `AI_PROVIDER_MODEL`, `AI_PROVIDER_API_KEY`, `AI_PROVIDER_TIMEOUT`,
  `AI_ENABLED` — server-side only, no browser-held keys; an unconfigured or
  unreachable provider degrades honestly to `DeterministicPlanner`. LAN/tailnet
  exposure for the production cluster is **deferred** to the k8s wiring decision
  (the namespace's egress policies are in flux during the M13 self-test).
- **Implementation shape:** sub-slice **2a** — provider adapter +
  `DeterministicPlanner` + one end-to-end cited `training_summary` intent over
  the implemented `training.ToolRegistry` (`POST /api/v1/ai/ask` +
  `GET /api/v1/ai/status`), then **2b** — full intent catalogue, consent gate,
  `AiInsight` persistence and the full response validator. Each sub-slice is an
  independently verifiable commit series with `make check` green.
- **No external egress** is authorized by this record; D2 stays fail-closed.
- **Slice 2a record (2026-12-28):** implemented as described above and
  live-verified against the pyroclast endpoint (status negotiation, cited
  `training_summary` narration, payload-free audit; `server/go.mod`
  unchanged — zero new dependencies).
- **Slice 2b record (2026-12-29):** the full intent router (five served
  training intents — `training_summary`, `workout_detail`,
  `exercise_progression`, `weekly_review`, `plan_request` — plus
  labelled staged refusals for the slice-3/4 intents), the consent gate
  (local classes allow without egress consent; external fail-closed),
  `AiInsight` persistence (migration `00013`; save-on-ask, requester-only
  visibility, snapshot/scope-digest invalidation labelling, payload-free
  audit rows) and the response validator (numeric traceability against
  the request's tool output, one bounded repair retry, then labelled —
  never silently passed). Save/list/delete + invalidation + the retry
  path are covered by unit and HTTP tests. Live: save/list/delete
  verified against the real stack; under engine contention with the
  sibling agent's 150k–520k-token calls the 90 s/240 s budgets
  degraded honestly (`provider_timeout`, deterministic answer,
  insight still saved), and a 600 s budget completed the full happy
  path — homelab narration naming the tool and its completeness
  metadata, validator clean on the first pass, insight saved (880
  tokens; the 231 s duration is queue time behind the sibling's
  calls, not model time).
  Capability-honesty note (Slice 2a review): `structuredOutput` and
  `streaming` were probed live (json_schema + SSE both work on
  pyroclast) but are reported false until 2b's per-endpoint negotiation;
  `toolCalling` is negotiated true while 2a routes by server-side
  pre-fetch only — the model-invoked tool loop is 2b work. Config
  validation is folded into `ConfigFromEnv` + the provider constructor
  (fail-closed, covered in `main_test`) rather than identity's separate
  `Validate()` posture.
- **Slice 4 record (2026-12-29):** the versioned AI-plan record landed
  (migration `00014`: `ai_workout_plans`, immutable
  `ai_workout_plan_versions`, `ai_plan_feedback`, `ai_idempotency`).
  Draft composition is deterministic — `GET /api/v1/ai/plans/draft`
  walks the owner's recent sessions (bounded at 5) and seeds one
  exercise per movement with its best reported set, citing the supplying
  tools; no model composes it. Confirmation is the only mutation:
  session+CSRF+Origin+`Idempotency-Key`, one transaction (plan + version
  1 + payload-free audit row), replay-safe. Edits append immutable
  versions under an `expected_revision` guard (stale = explicit
  `record_conflict`, never silent LWW); deletion is a soft tombstone
  (hidden ≡ missing). Feedback is plan-linked and owner-scoped. An AI
  plan is `source='ai'` and never enters training measurements or PR
  calculations. **Scope deviation recorded:** §6.1's "owner
  confirmation/versioning/acceptance UI" is not built in the PWA —
  ADR 0022 D4 gives training coaching/UI to openGym's Coach, so the
  Recuerdos surface is the household record + API; a native confirmation
  UI remains a future shell item if the owner wants one. The
  proposal-only `draft_workout_plan` registry tool likewise ships as a
  read endpoint (the plan draft mutates nothing, so a write tool would
  misrepresent the M13 boundary).

Origin: [docs/AI_PERSONAL_TRAINER_ARCHITECTURE.md](../AI_PERSONAL_TRAINER_ARCHITECTURE.md)
§§3.2, 9.1 and the decision review following commit `4b06baaa`.

Normative companions: [AI_ARCHITECTURE.md](../../AI_ARCHITECTURE.md) §§2–3/§7,
[SECURITY_AND_PRIVACY.md](../../SECURITY_AND_PRIVACY.md) §§7/8/10,
[DATA_GOVERNANCE.md](../../DATA_GOVERNANCE.md) §§6/9,
[DOMAIN_MODEL.md](../../DOMAIN_MODEL.md) §5.3,
[ADR 0012](0012-canonical-training-domain-and-provider-neutral-architecture.md) D8,
[ADR 0013](0013-canonical-health-domain-and-body-composition-architecture.md) D8,
[ROADMAP.md](../../ROADMAP.md) Milestone 9,
[SPECIFICATION_REVIEW.md](../SPECIFICATION_REVIEW.md) U-20/U-53.

## Context

- U-20 is currently recorded as "AI provider(s), homelab endpoint, costs, provider
  training terms — None selected; consent default-off — Milestone 9"
  (`SPECIFICATION_REVIEW.md:86`). `ROADMAP.md:28` makes "U-20 provider choice" an exit
  criterion of the entire AI foundation milestone; ADR 0012 D8 and ADR 0013 D8 both say
  their future AI tools are "gated on Roadmap 9/U-20"; `AI_ARCHITECTURE.md:206-207`
  leaves cost/latency budgets and failover order *Unresolved (U-20)*.
- That single gate conflates two independent decisions:
  1. *Can the provider-agnostic AI foundation be built with zero external egress?*
     Yes — domain services, typed tools, authorization, consent plumbing, citations,
     completeness metadata and versioned plan storage do not depend on a third-party
     vendor. `AI_ARCHITECTURE.md` §2 already lists local homelab inference as a valid
     provider class ("LAN only").
  2. *Which external third-party provider, if any, may receive consented private data?*
     Unresolved: vendor identity, cost/latency budgets, failover order, provider
     train-on-your-data terms, and provider-specific retention disclosure.
- Holding (1) hostage to (2) blocks the Personal Trainer MVP described in
  `docs/AI_PERSONAL_TRAINER_ARCHITECTURE.md` §§3/7. No live provider call or credential
  is involved in this ADR.

## Decisions

### D1. Split U-20; resolve the local foundation provider classes

- **U-20 is narrowed** to *external provider selection*: provider identity, cost/latency
  budgets, failover order and provider train-on-your-data terms. Those items stay
  **Open** and are not decided here.
- The AI foundation is unblocked by two local implementations, with no external
  egress. `DeterministicPlanner` is a no-model baseline; the homelab LLM is an
  inference provider behind the single server-side `ProviderAdapter` interface
  (`AI_ARCHITECTURE.md` §2–3):
  - **`DeterministicPlanner`** — always-available baseline: server-computed summaries,
    structured side-by-side bundles and rule-based plan drafts from typed tool results;
    no model and no provider dependency. It is the honest AI-disabled/deterministic
    fallback, not a claim of LLM equivalence.
  - **`HomelabLLMProvider`** — operator-configured LAN model endpoint (capability
    negotiation for `chat`, `toolCalling`, `structuredOutput`, `streaming`,
    `maxContextTokens`), LAN-only, credentials server-side only, no browser-held keys,
    payload-free audit. "LAN-only" is an operator configuration obligation to be
    verified at deployment, not a protocol guarantee from an arbitrary HTTP endpoint.
- Local classes need **no external egress consent**, but they still inherit the full
  scope and authorization rules of `AI_ARCHITECTURE.md` §§1/5 and
  `SECURITY_AND_PRIVACY.md` §7: a local model can still leak across principals if
  context assembly is sloppy, so principal derivation stays server-side and fresh per
  request, and model-supplied `user`/`household`/`scope` tool arguments have no effect.

### D2. External provider remains fail-closed

External-provider inference stays disabled until all of the following hold, with an
owner decision under the narrowed U-20:

- operator configuration of the selected provider and its endpoint;
- current user's explicit, revocable, per-provider × per-data-scope consent, with
  pre-egress disclosure of exactly which categories/aggregates leave the homelab
  (`AI_ARCHITECTURE.md` §4; financial shared scope requires both members' consent);
- checked provider train-on-your-data terms and default-OFF model-training eligibility
  (`DATA_GOVERNANCE.md` §9 — a separate per-user opt-in, never bundled with AI consent);
- server-side credentials, payload-free audit, disclosed provider-side retention, and
  CSP `connect-src` exception reviewed per `SECURITY_AND_PRIVACY.md` §8.2.

Revocation stops new egress immediately; already-sent prompts are outside retrieval and
disclosed at consent time. Cost/latency budgets and failover order remain *Unresolved*
until an external provider is actually selected.

### D3. Consequential wording amendments (no change to Accepted domain principles)

If this ADR is Accepted, the following narrow wording changes apply in the same
milestone:

- **ADR 0012 D8** and **ADR 0013 D8**: "gated on U-20" → "gated on provider class +
  principal-derived scope authorization"; external-provider calls additionally require
  U-20 + explicit consent. ADR 0013 D8's "and on health data existing" is unchanged.
- **`AI_ARCHITECTURE.md` §2**: add `DeterministicPlanner` as the local baseline class
  and mark the homelab class as the proposed first LLM class; §5/§7 gate notes and
  analytics sequence are updated to match
  `docs/AI_PERSONAL_TRAINER_ARCHITECTURE.md` §7 (Training core + provider-agnostic AI
  foundation → training tools → health + side-by-side → versioned plans, finance tools
  available early via existing services).
- **`ROADMAP.md` Milestone 9**: split exit criteria into *foundation (no external
  provider)* and *external egress (U-20)*; add a new gated post-v1 AI Personal Trainer
  milestone referencing `docs/AI_PERSONAL_TRAINER_ARCHITECTURE.md` §7 rather than
  silently expanding Milestone 8's v1 scope.
- **`SPECIFICATION_REVIEW.md` U-20 / U-53**: U-20 narrowed to external provider;
  U-53 (health H1/H2/H3 consent granularity) clarified as external-egress-only so it
  does not block local health tools. U-53 itself stays Open.

## Consequences and trade-offs

- **Positive:** a working Personal Trainer (deterministic summaries, typed tool
  citations, versioned plan drafts) can be built and tested before any vendor choice;
  a genuine AI-disabled fallback exists; privacy blast radius remains inside the
  homelab; no external egress consent UX is needed for the MVP.
- **Negative:** two local provider implementations must exist even if an external
  provider is later adopted; local model quality is bounded by operator hardware and
  prompt/schema discipline; an eventual external provider still requires U-20, U-53
  and consent/egress privacy tests.
- **Risks:** misconfigured LAN endpoints could egress beyond the LAN (mitigated by
  operator verification and fail-closed default); `DeterministicPlanner` must not be
  marketed as an LLM or used to invent quantitative claims (all numbers come from typed
  tools with completeness metadata).

## Alternatives considered

- **Keep U-20 as one gate until an external provider is chosen:** rejected — blocks
  provider-independent domain work indefinitely for a decision that does not affect
  tool authorization or provenance.
- **Build external-provider-only first (with consent UX):** rejected — maximises
  privacy/consent complexity before the tool catalog and citations exist, and requires
  resolving U-20 before any testable Personal Trainer.
- **Browser-side model inference:** out of scope for this ADR (capability-gated by
  device/browser, especially iOS; no provider selected).

## Non-decisions / unresolved

| Item | State |
|---|---|
| External provider identity, cost/latency budgets, failover order, train-on-your-data terms | **Open (U-20 narrowed)** — no provider selected |
| U-53 health AI consent granularity (H1/H2/H3 defaults) | Open, external-egress only |
| U-4 revoked-user end-state, U-8 per-user timezone | Unchanged |
| AI tooling, consent storage, `AiInsight`, plan storage | Implemented (Slices 2a/2b/4 — `server/internal/ai`, migrations `00013`/`00014`); external-provider egress still Open (U-20) |

**No U-item is closed by this ADR, and the external-provider choice (narrowed U-20) remains Open.**

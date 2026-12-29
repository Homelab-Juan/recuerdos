# ADR 0023 — External AI provider egress: the narrowed-U-20 closure programme

## Status

**Proposed — no provider selected; no new code beyond the recorded
seams.** This ADR defines what closing the narrowed U-20 requires and the
mechanism the implemented foundation already enforces. Provider identity,
cost/latency budgets, failover order and train-on-your-data terms remain
**owner decisions** (listed below). Nothing here authorizes egress yet:
the ConsentGate refuses the external class fail-closed and the service
path is tested end to end.

Origin: [docs/AI_PERSONAL_TRAINER_ARCHITECTURE.md](../AI_PERSONAL_TRAINER_ARCHITECTURE.md)
§7 Slice 5 and §9.1; [ADR 0019](0019-ai-foundation-and-provider-classes.md)
(the U-20 split, Accepted 2026-12-28); [AI_ARCHITECTURE.md](../../AI_ARCHITECTURE.md)
§§2/4. Companions: ADR 0012 D8, ADR 0013 D8 (provider-class gating),
U-53 (health consent granularity).

## Context

ADR 0019 split U-20 into (a) the AI foundation provider class — resolved
(`DeterministicPlanner` + operator-configured LAN `HomelabLLMProvider`;
validated instance: the owner's pyroclast server) — and (b) the external
provider selection, which stays Open. Slices 2a/2b/3/4 implemented the
foundation: closed provider-class enum, consent gate, typed tool
registries, citations, response validator, payload-free audit, and the
`AiInsight` record. What remains is the programme that makes an external
provider safe to switch on.

## Decisions (mechanism — implemented and tested)

- **D1. Provider classes stay closed** (`deterministic` | `homelab-llm` |
  `external`). An external provider answers only when (a) the operator
  configures its endpoint and (b) per-provider × per-scope consent is on
  (default off, revocable). The gate refuses the external class
  fail-closed today; the service path (refusal → labelled deterministic
  fallback over the same tool results) is covered end to end.
- **D2. Egress is scope-bound.** The intent's `ScopeLabel`s (T-summary,
  T-detail, H1-trend, H2-detail, H3-profile) are the unit of consent.
  H3-profile (profile-snapshot fields + raw impedance inputs) stays
  excluded from external egress by default even under H1/H2 (U-53) until
  the owner explicitly widens it.
- **D3. Budgets are operator config, not model choices.** Request
  timeout, token ceilings and retry order live in env/config; degradation
  stays labelled (`provider_timeout`, `provider_unavailable`, …) and the
  deterministic baseline always answers from the same tool results —
  an unreachable provider never silences the assistant.
- **D4. The validator and audit apply to external exactly as to homelab.**
  Quantitative claims must trace to tool output (one bounded repair
  retry, then labelled); prompts, answers and tool payloads never enter
  logs; the audit row is payload-free.
- **D5. Train-on-your-data is a separate gate.** No provider training
  terms are accepted until the owner approves them explicitly (a U-20
  term, not a technical default).

## Owner decision points (open — needed to close U-20)

| Item | What closure needs |
|---|---|
| Provider identity + endpoint | A selected provider (hosted or LAN), its OpenAI-compatible endpoint, key management |
| Cost/latency budgets | Per-request timeout + token ceiling; monthly cost tolerance; who pays |
| Failover order | homelab → external → deterministic, or per-intent routing; behaviour when both answer |
| Train-on-your-data terms | Explicit owner acceptance (D5) or a standing refusal |
| Consent surface | Per-principal × per-scope consent storage (migration) + revocation UX in the PWA |

## Slice 5 record (2026-12-29)

- **Service-level fail-closed test** (`TestAskExternalFailClosedService`):
  the external class (via the `providerClass()` resolution seam) is
  refused by the gate; the deterministic baseline still answers from the
  same tool results, labelled `external_provider_unconfigured`, citations
  intact — refusal degrades, never silences, never egresses.
- **Health-scope gate test** (`TestConsentGateExternalHealthScopes`):
  H1/H2/H3 are all unconsented for external egress; local classes carry
  the same scopes with no egress baggage (U-53 recorded).
- **`providerClass()` extraction** — the single resolution point an
  external provider implementation will plug into (D1), with the test
  seam documented as such.
- **GM2 evidence status:** the GM2 read path is verified (ADR 0022:
  `device_type=1`, sibling's library dumps dt1/dt2 + session JSONs in
  the verify directory); the owner-supervised GM2 *publishing* checks
  (ADR 0021's W-7/U-65 programme) remain device/owner-gated. A live
  training sync attempt on 2026-12-29 hit `reconnect_required` (the
  preloaded cloud token expired; M13 never persists email/password), so
  the live draft-composition run stays gated on the owner's reconnect.

## Consequences

- **Positive:** switching an external provider on becomes a config +
  consent + ADR-status change, not an architecture change; the refusal
  path is already proven.
- **Negative:** external egress stays dark until five owner decisions
  land; two provider implementations (local classes) remain required
  even after an external provider is adopted (ADR 0019).
- **Risks:** cost/latency budgets unmeasured until a provider is
  selected; consent-storage migration is unbuilt (the gate is the
  enforcement point, not the store).

## Alternatives considered

- **Select a provider now to unblock egress:** rejected — the owner's
  pyroclast instance already satisfies the local foundation, and a
  hosted choice drags in cost/terms decisions better made with the
  measured budgets in hand.
- **Per-intent external routing before consent storage:** rejected —
  revocation would be unscoped; the consent surface (D5's migration)
  lands with the first external provider, not before.
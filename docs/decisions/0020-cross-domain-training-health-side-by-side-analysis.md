# ADR 0020 — Independent Training + Health side-by-side analysis bundles (U-54 amendment)

## Status

**Accepted (owner-directed, 2026-12-29).** The owner's "complete all slices"
directive authorized the cross-domain bundle; **U-54 is resolved by this
acceptance**. Slice 3 implements it (`compare_training_health_periods` over
the training + health tool registries): independent blocks with their own
metrics, provenance and completeness metadata, date-range alignment only —
no merged metric, no pooled context, no causal claim; an unavailable domain
is omitted-and-labelled, never filled.

## Slice 3 record (2026-12-29)

- **Health tool registry** (`server/internal/health/ai_tools.go`): five
  read-only tools (list_health_measurements, get_health_measurement,
  health_trend, health_period_summary, compare_health_periods) over the
  owner-scoped ReadService, each carrying the §5.2 health completeness
  envelope (ingestion snapshot, covered range, point/distinct-day counts,
  gap/truncation labels, comparability bucket + calculator provenance,
  timezone basis, derivation/contract versions, incomplete_reasons).
  Single bucket per range: a bucket change inside a range refuses with a
  labelled reason; empty ranges are insufficient_data, never filled.
- **AI bundle** (`server/internal/ai/bundle.go`):
  `compare_training_health_periods` composes the training weekly summary
  + the health period summary/trend into independent, per-domain-enveloped
  blocks aligned by date ranges only; unavailable domains are
  omitted-and-labelled.
- **Router**: `training_health_review` serves the health-only tool set by
  default (kind validated against the v1 registry, default weight) and the
  bundle on `side_by_side` or the bundle keyword phrases.
- **Scopes**: H1-trend/H2-detail/H3-profile recorded; H3 stays excluded
  from external egress by default (U-53, Open for external egress only).
- **Tests**: health registry allowlist/envelope/trend-buckets/period-summary/
  compare-ranges/bucket-change-refusal/two-principals over a real
  ingest-built world; AI health happy path, bundle composition,
  health-unavailable degradation, two-principal health privacy, and
  health-snapshot insight invalidation.

Origin: [docs/AI_PERSONAL_TRAINER_ARCHITECTURE.md](../AI_PERSONAL_TRAINER_ARCHITECTURE.md)
§§4, 9.3 and the decision review following commit `4b06baaa`.

Normative companions: [AI_ARCHITECTURE.md](../../AI_ARCHITECTURE.md) §§5/7 (U-54),
[ADR 0012](0012-canonical-training-domain-and-provider-neutral-architecture.md) D1/D2/D8
and T-8, [ADR 0013](0013-canonical-health-domain-and-body-composition-architecture.md)
D1/D2/D8 and H-8, [ADR 0014](0014-health-schema-freeze-resolution.md),
[DOMAIN_MODEL.md](../../DOMAIN_MODEL.md) §§5.1–5.3,
[DATA_GOVERNANCE.md](../../DATA_GOVERNANCE.md) §§2/3/8,
[SPECIFICATION_REVIEW.md](../SPECIFICATION_REVIEW.md) U-54/U-68.

## Context

- U-54 is recorded as "Cross-domain Health×Training displays | Separate-panels-only,
  both-domains-exist gate Accepted in principle | Post-v1 views"
  (`SPECIFICATION_REVIEW.md:278`, `:327`). `AI_ARCHITECTURE.md:170-174` and `:218-219`
  state that cross-domain composites "remain side-by-side panels only (U-54, §7)" and
  "never a merged metric or merged context (discovery §8.1)".
- The AI Personal Trainer design
  (`docs/AI_PERSONAL_TRAINER_ARCHITECTURE.md` §4.1) defines a deterministic, read-only
  `compare_training_health_periods` tool returning one structured result with two
  **independent** blocks (Training and Health, each with its own provenance and
  completeness metadata) plus a labelled date-alignment table.
- The current U-54 wording is ambiguous about whether such a *bundled side-by-side
  response* is permitted: it is not a merged metric and not pooled raw context, but it
  is more than two separately fetched panels. This ADR proposes to clarify the boundary
  **without** relaxing any metric-mixing, comparability or causality prohibition.
- Kitchen AI remains withdrawn from active scope (M10.2.1, `AI_ARCHITECTURE.md` §5,
  U-68); this ADR concerns Training × Health (and Finance side-by-side only).

## Proposed decisions

### D1. Allow a deterministic side-by-side bundle, not a merged model

A server-side tool may return one structured **side-by-side bundle** when the owner has
both domains' data and the required scopes are authorized:

- **Training block** — independent metrics with its own `ToolResultMeta`: sync snapshot
  time, covered range, unreadable-session count, `derivation_version`, load rule + unit
  + origin device class, recorded timezone basis, catalogue snapshot when used.
- **Health block** — independent metrics with its own `ToolResultMeta`: ingestion
  snapshot time, covered/requested range, point + distinct-day counts, gap summary,
  single comparability bucket (including `calculator_id` or `unknown_legacy`),
  `timezone_basis`, `derivation_version`, `insufficient_data` where sparse.
- **Alignment table** — co-occurrence of training dates and measured dates only,
  explicitly labelled *"date alignment only — no causal or merged metric"*.

All arithmetic lives in deterministic server-side tools; the model only formats and
narrates the given values with citations (`AI_ARCHITECTURE.md` §1, `AGENTS.md` §2.7).

### D2. Preserve every existing prohibition and gate

- **No merged metric:** no fitness/readiness/recovery score, no pooled weight line
  without source segment labels, no load-per-bodyweight as a fact, no blended average
  across domains.
- **No flattened, unlabelled or pooled context:** the only cross-domain context allowed
  is the explicitly structured bundle in D1; independent blocks keep independent
  metadata. A stale training sync beside fresh health data is labelled, never
  juxtaposed as equally current; unconsented or underivable components are
  omitted-and-labelled.
- **No bucket mixing:** ADR 0012 T-8 training load buckets and ADR 0013 D2/H-8 health
  comparability buckets (client-calculated estimates never trended across providers,
  calculators or variants) remain binding. Health composition outputs are frozen
  client-calculated estimates, never recalculated server-side.
- **Both-domains-exist gate** (U-54 Accepted in principle) stays: an absent domain is
  omitted with a labelled reason, never shown as zero.
- **No household training/health aggregate** and **no causal narration**, diagnosis,
  healthy-range verdicts, metabolic-age interpretation, BMR-based prescriptions, weight
  targets, injury/illness prediction, or exact 1RM as measurement
  (`AI_ARCHITECTURE.md` §5, discovery §11).
- **Finance + Training/Health** remain side-by-side panels only; **Kitchen composites**
  stay withdrawn (M10.2.1 / U-68). Nothing in this ADR reopens Kitchen or licenses a
  merged cross-domain metric.

### D3. Insight visibility and independent invalidation

A saved `AiInsight` citing both domains has visibility = intersection of the requester's
rights over all cited sources (`DOMAIN_MODEL.md` §5.3); `scope_digest` carries
independent per-domain `source_snapshots[]` (the proposed generalisation in
`AI_ARCHITECTURE.md` §6 / M10.2 discovery §8.3) so a training derivation or sync change
invalidates only training-citing numbers, independently of health/finance snapshots.
`source='ai'` outputs are excluded by default from deterministic aggregates
(`DATA_GOVERNANCE.md` §8).

## Consequences and trade-offs

- **Positive:** one coherent, inspectable answer to "how did my training and weight
  track this month?" without inventing merged physiology; full provenance and
  completeness survive in the response; no new service, data mart or pooled store.
- **Negative:** adds one cross-domain tool and stricter response validation (both
  envelopes plus refusal rules must be present); user expectations of readiness or
  recovery scoring must be explicitly refused in-product; mixed freshness between
  domains must be surfaced honestly.
- **Risk mitigation:** citation/completeness validator in `server/internal/ai`,
  bucket-mixing negative tests, refusal tests for causal/medical claims, two-principal
  privacy suites, and side-by-side UI rendering (no combined chart/score).

## Alternatives considered

- **Strict separate panels only (current U-54):** rejected as ambiguous and insufficient
  for cross-domain questions, while retaining its both-domains-exist and no-merge
  principles here.
- **A merged cross-domain metric or composite index:** rejected — violates ADR 0012/0013
  field authority, comparability buckets and the refusal rules in `AI_ARCHITECTURE.md` §5.
- **Per-domain-only tools with the LLM aligning dates in prose:** rejected — prose
  alignment without a deterministic tool result violates "provenance or it didn't
  happen" and makes uncited quantitative claims likely.

## Non-decisions / unresolved

| Item | State |
|---|---|
| U-54 amendment itself | **Open** — this ADR is Proposed pending owner decision |
| U-37 catalogue sync / U-53 health AI consent / U-8 per-user timezone / U-4 revoked-user end-state | Unchanged, still open |
| U-68 Kitchen AI | Withdrawn/deferred with Kitchen (M10.2.1); untouched |
| W-7/U-65 Speediance publishing | Separate future ADR; untouched |

**No U-item is closed and no cross-domain tool is authorized by this Proposed ADR.**

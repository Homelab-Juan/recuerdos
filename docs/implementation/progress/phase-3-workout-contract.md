# Phase 3 Workout Contract

## Phase

Phase 3 workout domain sharing contract.

## Scope

Workout-only shared contract work in `convex/workout` plus focused contract tests in `convex/tests/` and implementation-state documentation updates.

No finance changes, no resolver redesign, no frontend work, and no schema or mutation surface changes.

## Completed

- Added `convex/workout/shareContract.ts` with a workout `DomainShareContract` factory.
- Implemented capability-gated group sharing for the two declared capabilities:
  - `workout.steps`
  - `workout.sessions`
- Implemented timezone normalization inside the contract before day/week bucketing.
- Implemented duplicate upload suppression before projection shaping.
- Implemented deterministic overlapping-session conflict handling so overlapping sessions do not fan out into multiple visible rows.
- Implemented weekly grouped read projection shaping with explicit owner attribution preserved on every visible day bucket and session row.
- Added focused tests covering:
  - capability enforcement
  - attribution correctness
  - visibility isolation
  - duplicate handling
  - overlapping session rules
  - contract harness compliance

## Capability Model

- Group grants must include `workout.steps` to expose step visibility.
- Group grants must include `workout.sessions` to expose workout session visibility.
- The contract refuses unsupported grant kinds and inactive grants.
- Shared visibility is shaped from the granted owner only; the requester never becomes the attribution source.

## Traversal Guarantees

- Traversal is bounded to the granted owner’s workout sources.
- Traversal is group-scoped only and does not expand into bilateral sharing.
- Traversal remains reachable-only at the contract boundary and does not infer extra visibility from unrelated data.
- Timestamp normalization and conflict resolution happen before read shaping so duplicate or overlapping source rows do not multiply visible output.

## Attribution Semantics

- Visible workout data stays attributed to the original owner in both the entity refs and the weekly read projection.
- Weekly buckets preserve `ownerId` on the member group, on each step summary, and on each session row.
- The requester is carried through the read model only as the viewer, not as the data owner.

## Validated

- Read the social-sharing architecture, implementation protocol, current-state document, invariant checklist, and prior progress summaries before editing.
- Ran TypeScript/editor diagnostics on the new workout contract and test files; no errors were reported.
- Ran `npm test -- convex/tests/workout.contract.test.ts`; the workout contract slice passed.
- Ran `npm run lint`; lint and domain-boundary checks passed.

## Risks

- The workout contract currently relies on a normalized in-memory cache inside the contract factory, so `resolveVisibleEntities` and `adaptReadModel` must be called on the same instance.
- The contract is not yet wired into a Convex-backed production visibility query or any frontend surface.
- The overlap-resolution policy is deterministic and test-covered, but any future ingestion path that emits shared workout data directly must stay aligned with the same rule.
- Entity-root-scoped workout sharing is structurally supported by the contract boundary, but no backend API is producing those grant shapes yet.

## Next

Wire the workout contract into a Convex-backed shared visibility surface when the workout sharing backend is introduced, while keeping capability gating, normalization, and projection shaping inside the contract.

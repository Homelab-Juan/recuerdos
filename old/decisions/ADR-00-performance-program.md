# ADR-00: Decouple UI data access, snapshots, and selective preload

- **Status:** Accepted
- **Date:** 2026-08-28

## Context

Screens currently risk coupling React lifecycle to local/remote fetching, duplicate
reads, and unnecessary work for routes the user never opens. The app is local-first:
SQLite is the source of truth, while Convex provides sync transport and a cloud
replica. Sync is already required to remain delta-based and serialized. Android 10 is
the first performance baseline, while Android API 24 distribution support and iOS
16.4 must remain.

## Decision

Adopt a query runtime that exposes keyed, cancellable snapshots to hooks and screens.
Keep repositories as the data boundary and SQLite as truth. Invalidate narrowly after
local writes or pulled deltas. Preload only small, likely-next data under explicit
priority and resource budgets. Mount screens on demand by default; retain a screen
only when measurements justify the memory cost.

Bounded parallel read or worker experiments may be evaluated later, but there will be
one serialized SyncEngine and no unrestricted multithreading or concurrent SQLite
writer. Social is phase two, and OPFS is a separate track.

## Alternatives rejected

1. **Mount every screen permanently.** Rejected: it spends memory and query/render
   work on unseen routes and hides rather than solves data coupling.
2. **Unrestricted multithreading/aggressive concurrency.** Rejected: it risks SQLite
   ordering, restore/write races, battery, memory, and sync duplication without
   evidence of benefit.
3. **Keep fetching directly from each React screen.** Rejected: lifecycle churn and
   duplicated requests make freshness, cancellation, and measurement inconsistent.

## Consequences

Positive: predictable ownership, reusable snapshots, fewer duplicate reads, measured
preload, and a safe path to improve navigation without abandoning offline behavior.

Costs: a runtime contract and query catalog must be maintained; freshness and
invalidation become explicit design work; release-device profiling is required.

## Guardrails

Every change must preserve local-first writes, delta sync, one SyncEngine, safe writes
during restore, whole-database clearing on logout, and the supported platform floor.
Adoption requires Android 10 release evidence, correctness checks, bounded resource
usage, and a rollback path.

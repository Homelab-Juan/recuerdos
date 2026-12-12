# ADR 0002 — TanStack DB adoption and package composition

- **Status:** Accepted (evidence: slice 2, 2026-12-12)
- **Amends:** package-name facts in ADR 0001 (now superseded in detail by this record's §Decision)

## Context

The PWA needs one reactive data layer that can (a) sync authorized REST
data into typed collections, (b) persist collections locally for offline
starts, and (c) durably queue mutations through an offline outbox — without
building a bespoke sync engine. Component-level fetching would scatter
caching, optimistic state, and retry logic across screens.

## Decision

Adopt **TanStack DB** (`@tanstack/db` + `@tanstack/react-db` 1.0.0-rc.1.8,
pinned as a tested set) as the primary client data layer, composed of:

- `@tanstack/query-db-collection` 1.5.4 (`queryCollectionOptions`) — the
  REST Query Collection adapter. (There is no
  `@tanstack/query-collection-adapter` package on npm; ADR 0001 verified.)
- `@tanstack/browser-db-sqlite-persistence` 1.0.0-rc.1.8 with
  `@journeyapps/wa-sqlite` 1.4.1 (peer `^1.4.1`; latest 2.0.11 does not
  satisfy the rc peer range).
- `@tanstack/offline-transactions` 1.2.1 for the outbox executor;
  `@tanstack/query-core` 5.108.7 as the adapter's QueryClient peer.

Exact versions live in `web/package-lock.json`. Upgrades move the RC set
together with the full PoC regression suite (TESTING_STRATEGY §3).

## Alternatives

- *Hand-rolled fetch + cache (TanStack Query alone):* would reimplement
  persistence, optimistic multi-tab coordination, and the durable outbox —
  the exact subsystems slices 1–2 existed to avoid hand-building.
- *A CRDT/sync-engine product (e.g. PowerSync/Electric-style):* rejected
  for v1 — new server components and a second datastore contradict the
  single-binary/single-SQLite constraint without a measured need.
- *Wait for TanStack DB GA:* rejected as indefinite delay; risk is managed
  by pinning + regression tests, and the PoC proved the needed behaviours
  on desktop Chrome (iOS remains a Milestone-3 gate regardless).

## Trade-offs and consequences

- (+) One data abstraction for read/write/offline across all future domains.
- (−) RC API risk is real and observed (restored-transaction refetch
  deadlock, follower-promotion behaviour — OFFLINE_AND_SYNC §2). Upgrades
  are therefore gated, and quirks are codified as tests, not tribal knowledge.
- (−) Two extra subsystems (persistence, executor) with separate
  coordination — accepted explicitly in ADR 0003.

# ADR-02: Local-first instant navigation

- Status: Accepted for `perf-11-local-first-instant-navigation`
- Date: 2026-08-29

## Decision

Use a user-scoped shared snapshot runtime between domain hooks and local
SQLite. Runtime keys must include the user, resource, route parameters, data
scope, and a version. Hooks consume the runtime snapshot rather than keeping
independent empty initial state for the same read. Concurrent reads for one
key are deduplicated.

Successful local data is served stale-while-revalidate: an existing snapshot
remains visible while an invalidated SQLite read runs, and a failed refresh
does not erase it. Writes invalidate only affected scopes. An empty result is
valid data and is distinct from an unread snapshot.

Warm-up is data-only and bounded. After interactions, the runtime may warm the
visible and most likely next route with limited concurrency, using the same
keys and loaders as visible hooks. The app must not mount or eagerly read every
expensive screen at startup.

Themed skeletons are reserved for a genuine first read with no snapshot.
Normal navigation, including refreshes and route changes, must retain the
stable screen chrome and any previously resolved content.

Runtime entries are isolated by user identity and cleared on logout or
identity change. In-flight requests from a previous identity cannot publish
into the next session.

Opt-in metrics record cache hits/misses, deduplication, SQLite read duration,
route-to-first-data latency, refresh failures, warm-up completion, skeleton
displays, and runtime/memory bounds. Metrics contain no user data.

## Consequences

Navigation can render a locally resolved snapshot without waiting for a new
read, while first-ever or direct deep-link reads remain truthful about their
initial latency. The runtime becomes the single coordination point for local
read reuse and scoped refreshes; migrations must preserve repository ownership
and validate memory/frame-time impact on native and web targets.

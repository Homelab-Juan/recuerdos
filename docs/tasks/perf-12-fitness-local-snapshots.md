# perf-12 — Fitness local snapshots

Status: completed
Owner: Project team
Dependencies: `perf-11` runtime contract
Priority: P1

Completed in this task commit. Review passed with comments after adding user
identity to compatibility-wrapper keys, resolving targeted fitness lint
errors, and adding cross-user/disabled-query isolation coverage.

## Objective

Make workouts and routines render from shared local SQLite snapshots instead
of starting each screen from independent empty state. Remove duplicate local
reads without introducing Convex/network dependencies on the interactive path.

## Scope

- Make `useStaleWhileRevalidate` reuse the shared `queryRuntime` while
  preserving its public API and optimistic update behavior.
- Migrate the fitness activity/day/detail and routines reads to stable,
  user-scoped runtime keys containing every read-affecting parameter.
- Prevent `WorkoutsCard` from duplicating the workout list read.
- Keep existing content visible during refresh/error; distinguish confirmed
  empty data from an unread snapshot.
- Preserve repository ownership, scoped invalidation, and existing navigation.

Health settings remains local SQLite/runtime-backed; its measurement-save
interaction is a separate follow-up after this fitness slice.

## Acceptance

- No interactive fitness read requires Convex or network availability.
- Shared callers deduplicate identical SQLite reads.
- Cold reads show truthful first-read state; warm navigation renders snapshots.
- Focused tests cover key dimensions, stale retention, empty results, and
  duplicate-read avoidance.
- Reviewer passes focused tests, lint, domain boundaries, sync validation, and
  diff checks; unrelated dirty finance work is not staged.

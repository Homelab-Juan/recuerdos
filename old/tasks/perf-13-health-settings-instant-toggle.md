# perf-13 — Instant Health settings toggles

Status: completed
Owner: Project team
Dependencies: `perf-11`, `perf-12`
Priority: P1

Completed in the reviewed task commit. The measurement toggle now updates
optimistically and same-event saves persist the new selection.

## Objective

Make Health Settings measurement chips update immediately and persist the
selected value without waiting for the SQLite write or snapshot refresh.

## Scope

- Ensure the measurement toggle computes and publishes its next selection
  synchronously to local React state and the save path.
- Preserve SQLite as source of truth and existing repository writes.
- Keep the current setup snapshot visible during refresh; do not blank the
  settings form or wait for Convex/network state.
- Add regression coverage proving a same-event toggle/save persists the new
  selection and remains selected after runtime invalidation.

## Acceptance

- Tapping a measurement chip changes its selected appearance on the next
  render, independent of SQLite write latency.
- The same tap persists the new selection, not the previous selection.
- Rapid toggles do not lose or revert selections.
- Focused Health tests, lint, domain boundaries, sync validation, and diff
  checks pass; unrelated finance files remain unstaged.

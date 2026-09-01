# perf-14 — Health toggle frame priority

Status: completed
Owner: Project team
Dependencies: `perf-13-health-settings-instant-toggle`
Priority: P1

Completed in the reviewed task commit. Measurement chips now render their
optimistic state before coalesced persistence begins on the next animation
frame.

## Objective

Guarantee Health Settings measurement chips commit their visual state before
the broader setup persistence/invalidation work can compete with the UI frame.

## Scope

- Keep the selected measurement state optimistic and synchronous at the hook
  boundary.
- Separate the user interaction/render path from the full SQLite setup save;
  persistence must run after the interaction frame using a platform-safe
  scheduling primitive, not a magic timeout.
- Preserve same-event new-value persistence, rapid toggles, snapshot
  invalidation, and stale-data semantics.
- Add regression coverage for render-before-persistence ordering.

## Acceptance

- Chip selected styling is visible on the first render after press, even when
  repository writes are slow.
- The latest selected fields are persisted and are not reverted by snapshot
  refresh.
- No Convex/network dependency or arbitrary delay is introduced.
- Focused Health tests, lint, domain boundaries, sync validation, and diff
  checks pass; unrelated finance files remain unstaged.

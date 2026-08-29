# perf-15 — Narrow Health measurement persistence

Status: completed
Owner: Orchestrator
Dependencies: `perf-14-health-toggle-frame-priority`
Priority: P1

Completed in the reviewed task commit. Repeated measurement toggles now use
only the narrow measurement-tracker persistence path.

## Objective

Keep repeated measurement-chip interactions instant by avoiding the full Health
setup save path for a change that only affects the measurement tracker.

## Scope

- Preserve immediate optimistic selection and coalesced frame scheduling.
- Persist measurement fields through a focused tracker read/update only.
- Keep full setup persistence for text fields, medication, weight, and goals.
- Preserve runtime invalidation, user isolation, latest-toggle semantics, and
  stale snapshot protection.
- Add tests proving repeated toggles do not invoke the heavyweight setup save.

## Acceptance

- Every measurement chip press updates selected styling immediately.
- Repeated taps do not perform weight/event/full-setup reads or writes.
- Latest selected fields are persisted once per coalesced frame.
- Focused Health tests, lint, boundaries, sync validation, and diff checks pass.

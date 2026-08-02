# Sync Fix & Feature Reconnect Plans

These are implementation plans. Phases A, B, and C are implemented.

## Execution Order

- **Sync phases** implement in order: **Phase A, then Phase B, then Phase C**.
  Phase A reduces cursor-race exposure before Phase B increases pull frequency
  through watermark fan-out. Phase C is a server-side derived-data fix that can
  then be validated against the already-improved notification and pull behavior.
- **Reconnect/data plans (16, 17)** are independent of the sync phases and of
  each other; they were written after the phases landed. Plan 16 originally had
  an internal hard gate: the trackerGoals deletion step must not start until the
  backfill is verified on both prod rows. That gate was **superseded by explicit
  user decision** — the backfill was skipped and the deletion ran directly, so
  see [`../16-trackerGoals-deletion.md`](../16-trackerGoals-deletion.md).

## Plans

| Order | Plan | Scope | Status |
|---|---|---|---|
| A | [`phase-A-cursor-overlap-plan.md`](phase-A-cursor-overlap-plan.md) | Finding #7: five-minute overlap plus one same-cursor retry/no-advance for ordinary empty pulls | **implemented — see [`08-phase-A-fixes.md`](../08-phase-A-fixes.md)** |
| B | [`phase-B-watermark-fanout-plan.md`](phase-B-watermark-fanout-plan.md) | Finding #10: `finance_transactions` insert/update/delete fan-out only | **implemented — see [`09-phase-B-fixes.md`](../09-phase-B-fixes.md)** |
| C | [`phase-C-cycle-accumulation-plan.md`](phase-C-cycle-accumulation-plan.md) | Finding #12 case 2: sync-applied transaction inserts call Convex cycle helper | **implemented — see [`10-phase-C-fixes.md`](../10-phase-C-fixes.md)** |
| 16 | [`16-trackerGoals-backfill-plan.md`](16-trackerGoals-backfill-plan.md) | Backfill 2 prod `trackerGoals` weight rows into `health_trackers.config`; deletion of the legacy table/code is a separate gated step | **superseded** — user chose data loss; see [`../16-trackerGoals-deletion.md`](../16-trackerGoals-deletion.md) |
| 17 | [`17-workoutdetailmodal-reconnect-plan.md`](17-workoutdetailmodal-reconnect-plan.md) | Reconnect `WorkoutDetailModal` via `onWorkoutPress`, move it into `domains/workouts/`, port the 3 orphaned Convex reads to local repository methods | **implemented — see [`../17-workoutdetailmodal-reconnect.md`](../17-workoutdetailmodal-reconnect.md)** |

When a phase is implemented, update its **Status** cell here and update the
phase plan's status line. Do not mark a phase implemented until its required
fail-before/pass-after tests and final validation checklist are complete.

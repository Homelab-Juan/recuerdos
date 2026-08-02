# Remaining Sync Fix Plans

These are implementation plans. Phases A, B, and C are implemented.

## Execution Order

Implement in this order: **Phase A, then Phase B, then Phase C**.

Phase A reduces cursor-race exposure before Phase B increases pull frequency
through watermark fan-out. Phase C is a server-side derived-data fix that can
then be validated against the already-improved notification and pull behavior.

## Plans

| Order | Plan | Scope | Status |
|---|---|---|---|
| A | [`phase-A-cursor-overlap-plan.md`](phase-A-cursor-overlap-plan.md) | Finding #7: five-minute overlap plus one same-cursor retry/no-advance for ordinary empty pulls | **implemented — see [`08-phase-A-fixes.md`](../08-phase-A-fixes.md)** |
| B | [`phase-B-watermark-fanout-plan.md`](phase-B-watermark-fanout-plan.md) | Finding #10: `finance_transactions` insert/update/delete fan-out only | **implemented — see [`09-phase-B-fixes.md`](../09-phase-B-fixes.md)** |
| C | [`phase-C-cycle-accumulation-plan.md`](phase-C-cycle-accumulation-plan.md) | Finding #12 case 2: sync-applied transaction inserts call Convex cycle helper | **implemented — see [`10-phase-C-fixes.md`](../10-phase-C-fixes.md)** |

When a phase is implemented, update its **Status** cell here and update the
phase plan's status line. Do not mark a phase implemented until its required
fail-before/pass-after tests and final validation checklist are complete.

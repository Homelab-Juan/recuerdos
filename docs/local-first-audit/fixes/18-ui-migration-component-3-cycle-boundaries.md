# UI Migration — Component 3 (`useCycleBoundaries` shift write)

**Status: implemented (2026-08-02)**

Implements step 3 of the proposed 6-step migration order in
`../findings/11-ui-migration-investigation.md`: the `useShiftCycleBoundary` write in
`domains/finance/hooks/useCycleBoundaries.ts` now goes through
`billingCycleRepository.shiftCycleEndDay` instead of
`useConvexMutation(api.finance.cycleBoundaryShift.shiftCycleEndDay)`. After
this change `finance/cycleBoundaryShift.shiftCycleEndDay` has **zero `api.*`
callers** anywhere in the app. Components 4-5 (`EditableBudgetCell`,
`BudgetSwitcher`) are separate future work and were not touched. The Convex
function itself is **not deleted** — that is the dead-functions cleanup pass
(doc 12) and is out of scope here.

## What changed

- `lib/repositories/finance/billingCycleRepository.ts` — new
  `billingCycleRepository.shiftCycleEndDay(userId, cycleId, deltaDays)`
  (line 140) porting the server mutation, plus two private helpers
  `addDays` (UTC day-key arithmetic, mirroring `convex/shared/dateUtils.ts`
  `addDays`) and `isExpenseOrBalance`. Exported on the repository object
  (line 257).
- `domains/finance/hooks/useCycleBoundaries.ts` — `useShiftCycleBoundary`
  (line 36) now returns a `useCallback` that guards on `useCurrentUserId()`
  and calls `billingCycleRepository.shiftCycleEndDay`, with the same
  `({ cycleId, deltaDays })` signature as the Convex mutation it replaced.
  The `useConvexMutation` and `api` imports are gone.
- `domains/finance/screens/TransactionsScreen.tsx:357` — the call site is
  unchanged in shape (`await shiftCycleBoundary({ cycleId, deltaDays })`);
  only the now-unneeded `cycleId as any` cast was dropped (the local hook
  accepts a plain `string` cycleId, so no branded-`Id` cast is required).

No Convex files, schema, migrations, or sync-engine code were touched.

## Ported mutation logic (step by step)

`convex/finance/cycleBoundaryShift.ts` `shiftCycleEndDay` does, in order:
validate → shift end day → adjust next cycle start → re-derive `amount` →
re-attribute boundary-day transactions → bump watermark. The local port in
`billingCycleRepository.shiftCycleEndDay` reproduces every step except the
watermark bump (the SyncEngine handles that centrally on push/pull):

| # | Server (`cycleBoundaryShift.ts`) | Local port (`billingCycleRepository.ts`) |
| --- | --- | --- |
| 1 | Load cycle by `Id<"finance_recurring">`, throw "Cycle not found" | `db.select().from(financeRecurring).where(eq(convexId, cycleId)).get()` → throw `'Cycle not found'` |
| 2 | Validate kind/status/fields/owner | Same five gates: `'Not a billing cycle'`, `'Only open cycles can be shifted'`, `'Cycle missing required fields'` (end/start/timezone), `'Not authorized'` (owner-only) |
| 3 | `newEndDayKey = addDays(oldEndDayKey, deltaDays)`; throw "Shift would invert cycle range" | Same, via the local `addDays`; throw `'Shift would invert cycle range'` |
| 4 | Query next open cycle for `creditAccountId` (`by_creditAccountId_cycleStatus`, `neq _id`), patch its `cycleStartDayKey` if it equals the old end | `and(eq creditAccountId, eq cycleStatus 'open', ne convexId, eq cycleStartDayKey oldEnd)` → `db.update` + `enqueueWrite({ update, finance_recurring, { cycleStartDayKey } })` |
| 5 | Query `finance_transactions` by `(creditAccountId, shiftDayKey)`; `shiftDayKey = isForward ? oldEnd : addDays(oldEnd, -1)` | Same query on `financeTransactions` |
| 6 | `cycleAmountDelta = Σ amount` of expense/initial_balance txs; patch cycle `cycleEndDayKey` + `amount ± delta` | Same arithmetic → `newAmount = cycle.amount + (isForward ? +delta : -delta)` → `db.update` + `enqueueWrite({ update, finance_recurring, { cycleEndDayKey, amount } })` |
| 7 | Loop affected expense/initial_balance txs: forward clears `unattributed`, backward sets `unattributed` | Same per-tx decision; `db.update` + `enqueueWrite({ update, finance_transactions, { cycleAttributionStatus } })` per affected tx |
| 8 | `bumpWatermark` | n/a — SyncEngine watermarks are bumped centrally |

### Phase 2b cycle-math reuse

The task asked to reuse the Phase 2b local cycle math
(`lib/repositories/finance/triggers.ts` `computeCycleAccumulationOps`)
rather than reimplement the "sum of expense/initial-balance on the boundary
day" logic from scratch.

The chosen implementation keeps that arithmetic and applies it faithfully:
`cycleAmountDelta` is the sum of `expense`/`initial_balance` amounts on the
shift day (step 6), and `newAmount = cycle.amount + sign * cycleAmountDelta`.
That is exactly branch (a) of `computeCycleAccumulationOps` —
`openCycle.amount + sign * tx.amount` — accumulated over the boundary-day
transactions. `computeCycleAccumulationOps` itself is not called directly
because a single invocation cannot represent both shift directions against a
single cycle view (a forward shift's boundary day sits *outside* the pre-shift
`[start, end)` range, so branch (a) only fires for one direction per cycle
view); the delta is instead computed with the identical predicate
(`isExpenseOrBalance`) and identical `sign * amount` sum, which is what the
Convex helper would produce per-transaction. The shared branch-(b)/(c)
"unattributed" flag semantics are also mirrored in step 7.

### Risk-notes compliance

- **Owner-only gate** kept locally (`cycle.userId !== userId` →
  `'Not authorized'`); no sharing/grantee fan-out is involved, matching the
  server mutation.
- **Amount correct before enqueue:** the local `newAmount` is computed from
  the local `cycle.amount` and the boundary-day transactions *before* the
  `enqueueWrite`, because sync `applyChanges`' `finance_recurring` update
  branch persists the payload raw (`ctx.db.patch(... cleanPayload(payload))`,
  `convex/sync/index.ts:1020-1024`) and does **not** recompute cycle amounts
  (the Phase C insert-only gap). The enqueued payload carries the corrected
  `amount` directly.
- **`cycleAttributionStatus` raw patches:** each affected transaction is
  enqueued as a minimal `finance_transactions`/`update` patch. A set patch
  (`'unattributed'`) persists; a clear patch carries `null`, which
  `cleanPayload` strips server-side — a no-op that resolves fine either way,
  as the investigation doc predicted. The local row's flag is the source of
  truth for the UI immediately.

## Files changed

- `lib/repositories/finance/billingCycleRepository.ts`
- `domains/finance/hooks/useCycleBoundaries.ts`
- `domains/finance/screens/TransactionsScreen.tsx`
- `lib/repositories/finance/billingCycleRepository.test.ts` (new)
- `domains/finance/hooks/useCycleBoundaries.test.ts` (new)
- `domains/finance/screens/TransactionsScreen.test.ts` (new)

## Test evidence (fail-before / pass-after)

**Repository test** (`lib/repositories/finance/billingCycleRepository.test.ts`,
9 tests) — in-memory fake Drizzle DB + captured `enqueueWrite`, the same
pattern as `cycleTrigger.test.ts`.

| Test | Fail-before | Pass-after |
| --- | --- | --- |
| Forward shift: end-day move, next-cycle start adjust, amount recompute (100 → 180 from 50 expense + 30 initial_balance, income ignored), flag clear, all three write groups enqueued with correct `tableName`/`operation`/`recordId` | `TypeError: billingCycleRepository.shiftCycleEndDay is not a function` | ✅ |
| Backward shift: shrink end-day, amount 100 → 60, `unattributed` set on the departing tx, next-cycle start adjust | ❌ (method missing) | ✅ |
| Next cycle untouched when its start ≠ old end | ❌ | ✅ |
| Rejects non-billing_cycle / non-open / missing fields / non-owner / inverting / unknown cycle (mirrors server validation, zero enqueues) | ❌ | ✅ |

**Source-contract tests** (10 tests) — `fs` reads of the two `.ts(x)` files,
mirroring the last two phases:

| File | Fail-before | Pass-after |
| --- | --- | --- |
| `useCycleBoundaries.test.ts` (6) | Still imported `useConvexMutation` / `api` and referenced `api.finance.cycleBoundaryShift` | No `useConvexMutation`, no `api` import, no `api.finance.cycleBoundaryShift`; imports `billingCycleRepository` and calls `billingCycleRepository.shiftCycleEndDay`; keeps `listBoundaries` read and the `useCurrentUserId` gate |
| `TransactionsScreen.test.ts` (4) | Still cast `cycleId: cycleId as any` | Calls `await shiftCycleBoundary({ cycleId, deltaDays })`, no `as any`, no `api.finance.cycleBoundaryShift` / `useConvexMutation`, receives the function from `useFinanceTransactions()` |

## `rg` verification — `finance/cycleBoundaryShift.shiftCycleEndDay` is dead

```bash
rg -n "cycleBoundaryShift|shiftCycleEndDay" --glob '!docs/**' \
  --glob '!convex/_generated/**' --glob '!usage/**' --glob '!node_modules/**' .
```

Remaining hits after the migration:

- `convex/finance/cycleBoundaryShift.ts:12` — the function's own definition
  (kept, not deleted — dead-functions cleanup pass).
- `convex/finance/cycleClose.ts:231` — a comment only.
- `lib/repositories/finance/billingCycleRepository.ts` — the new local method
  (docstring + definition + export).
- `domains/finance/hooks/useCycleBoundaries.ts:41` — the new local hook's call.
- Test files — the new repository/contract tests (positive + negative
  assertions).

**No `api.finance.cycleBoundaryShift` caller remains anywhere in app code.**
The Convex function is reclassified from **keep** to **safe-to-remove** in
`../findings/12-dead-functions-inventory.md`.

## Validation results

| Check | Result |
| --- | --- |
| `npm run check-domains` | Passed — no cross-domain violations. |
| `npm run test` (full) | **1514 passed, 11 failed — the same 11 documented pre-existing failures** (`finance.dashboardQueries` ×2, `finance.loans` ×2, `finance.loanMath`, `transactionTime`, `dashboardExclusion`, `useRecurringStatus` ×3, `LoanDetailScreen`). No new stable failures. Test count rose 1506 → 1525 exactly by the 19 new tests (9 repo + 6 hook + 4 screen). |
| `npx tsc --noEmit` | 44 errors — **identical to the pre-change baseline** (44), none in the new code (the `billingCycleRepository` errors are all in the pre-existing `listOpen`/`listBoundaries` methods, lines 43-120; the new `shiftCycleEndDay` at lines 125-257 is clean). |
| `npm run lint` | Passed (expo lint + domain-boundary check). |
| `npm run check-sync` | Passed (no `_creationTime` timeField tables). |

## Out of scope (noted for follow-up)

- Components 4-5 (`EditableBudgetCell`, `BudgetSwitcher`) — the remaining two
  budget-write migrations, separate future work.
- Deletion of `convex/finance/cycleBoundaryShift.ts` — the dead-functions
  cleanup pass (doc 12) owns that.

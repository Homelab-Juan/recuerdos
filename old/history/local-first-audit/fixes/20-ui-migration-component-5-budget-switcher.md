# UI Migration — Component 5 (`BudgetSwitcher` sync with recurrings)

**Status: implemented (2026-08-02)**

Implements step 5 of the proposed 6-step migration order in
`../findings/11-ui-migration-investigation.md`: the manual sync/refresh button in
`domains/finance/components/budget/BudgetSwitcher.tsx` no longer calls
`useConvexMutation(api['finance/budgets'].syncBudgetWithRecurrings)`. It now
calls the new local hook `useSyncBudgetWithRecurrings()` →
`budgetRepository.syncWithRecurrings(userId, budgetId)`, which ports the
server mutation's three-way decision tree (leave-and-sync / move-and-sync /
create-and-link) onto the local repositories. After this change
`finance/budgets.syncBudgetWithRecurrings` has **zero `api.*` callers**
anywhere in app code. The Convex function is **not deleted** — that is the
dead-functions cleanup pass (doc 12) and is out of scope here.

With this component done, **all six Priority-1 UI components are migrated**:
steps 1-2 (`17-ui-migration-components-1-2.md`), step 3
(`18-ui-migration-component-3-cycle-boundaries.md`), step 4
(`19-ui-migration-component-4-budget-cell.md`), step 5 (this doc), and step 6
(closed by plan 17, `16-workoutdetailmodal-reconnect.md`).

## What changed

- `lib/repositories/finance/budgetRepository.ts` — new
  `budgetRepository.syncWithRecurrings(userId, budgetId)` (line 237) porting
  the server mutation (`convex/finance/budgets.ts:550`), exported on the
  repository object (line 295). Signature note: doc 11's sketch and the older
  `docs/history/local-first-migration/fixes-local-first/task-12-budget-screen.md` suggested `(userId, monthKey)`, but the actual
  mutation takes an explicit `budgetId` argument and never uses `monthKey`, so
  the faithful signature is `(userId, budgetId)` — matching the component's
  `active._id` (see the ID verification below).
- `domains/finance/hooks/useSyncBudgetWithRecurrings.ts` (new) — a
  `useCallback` that guards on `useCurrentUserId()` and calls the repository
  method, mirroring the `useSetBudgetForMonth` / `useShiftCycleBoundary`
  pattern. Exported from `domains/finance/hooks/index.ts` (line 126).
- `domains/finance/components/budget/BudgetSwitcher.tsx` — replaced
  `const syncBudget = useConvexMutation(api['finance/budgets'].syncBudgetWithRecurrings)`
  (old line 21) with `const syncBudget = useSyncBudgetWithRecurrings()` (line
  20), and the invocation `await syncBudget({ budgetId: active._id as any })`
  with `await syncBudget({ budgetId: active._id })` (the `as any` cast is gone).
  Dropped the now-unused `useConvexMutation` and `api` imports. Success/failure
  alert UX (`finance.budget_sync_success` / `common.error`) is preserved
  verbatim.

No Convex files, schema, migrations, or sync-engine code were touched.

## Ported mutation logic (step by step)

| # | Server (`convex/finance/budgets.ts` `syncBudgetWithRecurrings`) | Local port (`budgetRepository.syncWithRecurrings`) |
| --- | --- | --- |
| 1 | `budget = await ctx.db.get(args.budgetId)`; throw `'Presupuesto no encontrado'` if missing | `getById(budgetId)` (by `convexId`); throw `'Presupuesto no encontrado'` if missing |
| 2 | ownership gate: `budget.userId !== userId` → `assertUserCanWrite(ctx, budget, userId, "budget", budget._id)`, else throw `'Sin acceso al presupuesto'` | **Not mirrored** — same policy as doc 20 (see Judgment call 1) |
| 3 | `loadUserVisibleRecurrings(ctx, userId)` filtered to `isActive` | `recurringRepository.list(userId)` (own + shared-account) filtered to `isActive` |
| 4 | Per recurring: `ruleId = recurring.budgetRuleId`; if set, `ctx.db.get(ruleId)`; if missing/inactive → `ruleId = undefined` | `budgetRuleRepository.getById(ruleId)`; if missing/inactive → `ruleId = undefined` |
| 5 | If rule exists but `rule.budgetId !== args.budgetId`: `ctx.db.patch(ruleId, { budgetId })` | `budgetRuleRepository.update(ruleId, { budgetId })` |
| 6 | If no valid rule: insert fixed rule (`pillar = kind === 'income' ? 'income' : 'expense'`, `kind: 'fixed'`, amount/frequency/monthOfYear from recurring), then `ctx.db.patch(recurring._id, { budgetRuleId: ruleId, updatedAt })` | `budgetRuleRepository.create({ userId, categoryId, budgetId, pillar, kind: 'fixed', amount, frequency, monthOfYear, isActive: true })`, then `recurringRepository.update(recurring.id, { budgetRuleId: created.id })`. **INSERT enqueued before the recurring UPDATE** (see ordering note) |
| 7 | Else: `ctx.db.patch(ruleId, { amount, frequency, monthOfYear, updatedAt })` | `budgetRuleRepository.update(ruleId, { amount, frequency, monthOfYear })` (leave-and-sync, or the move's second sync patch) |
| 8 | `bumpWatermark(ctx, budget.userId)` + budget-resource watermark fan-out | n/a — SyncEngine watermarks are bumped centrally on push/pull |

## Ordering invariant (load-bearing, not cosmetic)

A create-and-link touches two tables in one logical operation: the new
`finance_budget_rules` INSERT and the `finance_recurring.budgetRuleId` UPDATE.
Both `finance_budget_rules.budgetId` and `finance_recurring.budgetRuleId` are
in the Phase 2e same-batch FK remap set (`06-phase2e-fixes.md` Group C-2), so
`applyChanges` resolves the rule's client-UUID recordId → Convex `_id` through
`insertIdMap` and rewrites the recurring's `budgetRuleId` to it **only if the
rule insert arrives earlier in the same batch**. The local port enqueues the
rule insert (inside `budgetRuleRepository.create`) strictly before the
recurring update (`recurringRepository.update`), because `create` is awaited
to completion before `update` is called. This mirrors the consolidated-debt
item #2 ordering invariant (parent before child within a batch). Cross-batch
remains the out-of-scope gap from every phase.

## ID verification: `active._id` == the mutation's `budgetId`

Point 4 of the task. Verified against current code:

- `useActiveBudgetRow` (`domains/finance/hooks/useBudgets.ts:57`) resolves the
  active budget via `budgetRepository.getActive(userId)`, which returns
  `drizzleRowToBudget` with `id: row.convexId ?? row.id`
  (`budgetRepository.ts:18`). The `BudgetRow._id` is that same `id`
  (`useBudgets.ts:25`).
- Once a budget is synced, its local `convexId` is the Convex `_id` (the
  SyncEngine post-push update writes it, and pulled rows carry it directly).
  Before first sync, `budgetRepository.create` sets `convexId = recordId` (the
  client UUID), so `active._id` is still the local id in that window — the
  exact same value the old component passed through `as any` and the server
  rejected for an unsynced budget. Behavior is unchanged.
- `budgetRepository.syncWithRecurrings` resolves its target budget with the
  same `getById(budgetId)` (by `convexId`) used everywhere else, and
  `BudgetSwitcher` passes `active._id` directly. **Confirmed:** the local
  method's budget resolution uses the same value the mutation's `budgetId`
  argument expected.

## Judgment call 1 — ownership gate: NOT mirrored locally

Same decision as doc 20 (Component 4, `setBudgetForMonth`), applied here:

1. **Codebase-wide convention.** No `lib/repositories/` method mirrors the
   server's share/grant gates; they all rely on `applyChanges`' per-table
   ownership validation. A local gate here would be the only one in
   `lib/repositories/`.
2. **The full grant graph isn't on-device.** `assertUserCanWrite` checks
   owner, group membership, account-root grants, category-root + ancestor
   grants, and budget-root grants. `lib/repositories/` never imports from
   `convex/` and group membership lives server-side.
3. **Failure mode is bounded and visible.** An unauthorized write is enqueued
   and rejected by `applyChanges`; the row stays `pending` in `sync_queue`
   (visible, retried). This matches every other rejected local write.
4. **Read-visibility ≈ write-permission.** The sync button only renders for
   the active budget the user can already see.

The budget-**existence** check IS mirrored (`'Presupuesto no encontrado'`),
matching the server's first validation and guarding against a stale
`active._id`.

## Test evidence (fail-before / pass-after)

**Repository test** (`lib/repositories/finance/budgetRepository.test.ts`, 7
tests) — in-memory fake Drizzle DB + captured `enqueueWrite` + deterministic
`generateId`, the same pattern as `billingCycleRepository.test.ts` /
`budgetRuleRepository.test.ts` / `repositorySharing.test.ts`.

| Test | Fail-before | Pass-after |
| --- | --- | --- |
| leave-and-sync: keeps an active rule on this budget, syncs amount/frequency/monthOfYear (one update enqueue) | `TypeError: budgetRepository.syncWithRecurrings is not a function` | ✅ |
| move-and-sync: patches `budgetId` first, then syncs amount/frequency/monthOfYear (two updates, mirroring the server's two patches) | ❌ (method missing) | ✅ |
| create-and-link: enqueues the rule INSERT **before** the recurring UPDATE (ordering assertion on `tableName`/`operation`/`recordId`/`budgetId`), links `budgetRuleId` back | ❌ | ✅ |
| create-and-link: income recurring creates an income-pillar fixed rule | ❌ | ✅ |
| create-and-link: an inactive linked rule gets a fresh rule + relink | ❌ | ✅ |
| only processes active recurrings (inactive skipped) | ❌ | ✅ |
| throws `'Presupuesto no encontrado'` for a missing budget, zero enqueues | ❌ | ✅ |

**Hook contract test** (`domains/finance/hooks/useSyncBudgetWithRecurrings.test.ts`,
3 tests) — asserts the hook calls `budgetRepository.syncWithRecurrings`, has no
`api[` / `useConvexMutation` reference, guards on `useCurrentUserId`, and is
exported from the finance hooks barrel.

**Source-contract test** (`domains/finance/components/budget/BudgetSwitcher.test.ts`,
5 tests) — reads the `.tsx` with `fs`. Fail-before: the file still imported
`useConvexMutation` from `@/lib/convex/mutations`, referenced
`api['finance/budgets']`, and called `syncBudgetWithRecurrings`. Pass-after: no
`useConvexMutation`, no `@/lib/convex/{mutations,queries}` import, no
`syncBudgetWithRecurrings` reference; imports and calls
`useSyncBudgetWithRecurrings()` passing `{ budgetId: active._id }`; keeps the
success/failure alert UX and the `syncing || !active` guard.

## `rg` verification — `finance/budgets.syncBudgetWithRecurrings` is dead

```bash
rg -n "syncBudgetWithRecurrings" --glob '!docs/**' --glob '!convex/_generated/**' --glob '!node_modules/**' --glob '!convex/tests/**' .
```

Remaining hits after the migration, restricted to app code (`domains/`, `lib/`):

- `lib/repositories/finance/budgetRepository.ts:207` — a doc comment
  referencing the ported mutation.
- `domains/finance/hooks/useSyncBudgetWithRecurrings.ts:7` — a doc comment.
- `domains/finance/components/budget/BudgetSwitcher.test.ts:17,21` — the
  source-contract test's negative assertions.

The Convex definition (`convex/finance/budgets.ts:550`) and a visibility-loader
comment remain; the only `api.*` callers are the legitimate Convex integration
tests in `convex/tests/finance.budgetSync.test.ts` (the server function is not
deleted — doc 12's cleanup pass owns deletion). **No `api.finance.budgets.syncBudgetWithRecurrings`
caller remains anywhere in app code.**

## Validation results

| Check | Result |
| --- | --- |
| `npm run check-domains` | Passed — no cross-domain violations. |
| `npm run test` (full) | **1546 passed, 11 failed — the same 11 documented pre-existing failures** (`finance.dashboardQueries` ×2, `finance.loans` ×2, `finance.loanMath`, `transactionTime`, `dashboardExclusion`, `useRecurringStatus` ×3, `LoanDetailScreen`). Test count rose 1531 → 1546 exactly by the 15 new tests (7 repo + 3 hook + 5 cell). Two known scheduling-race flakes fired on separate middle runs and cleared on the final full-suite re-run: the documented rotating `sync.getChangesSince` (`derives serverTimestamp…`) and `finance.loans.seedRateReviewNotifications` (`self-chains via scheduler.runAfter`); both passed in isolation (5/5 and 48/50-with-only-the-2-documented-loans-failures). See the flake note in `08-phase-A-fixes.md`. |
| `npx tsc --noEmit` | 44 errors — **identical to the pre-change baseline** (44), none in the new/changed code (verified by grepping the tsc output for `budgetRepository.ts`, `BudgetSwitcher.tsx`, `useSyncBudgetWithRecurrings`). |
| `npm run lint` | Passed (expo lint + domain-boundary check). |
| `npm run check-sync` | Passed (no `_creationTime` timeField tables). |

## Files changed

- `lib/repositories/finance/budgetRepository.ts`
- `lib/repositories/finance/budgetRepository.test.ts` (new)
- `domains/finance/hooks/useSyncBudgetWithRecurrings.ts` (new)
- `domains/finance/hooks/useSyncBudgetWithRecurrings.test.ts` (new)
- `domains/finance/hooks/index.ts`
- `domains/finance/components/budget/BudgetSwitcher.tsx`
- `domains/finance/components/budget/BudgetSwitcher.test.ts` (new)

## Out of scope (noted for follow-up)

- Deletion of `convex/finance/budgets.ts` `syncBudgetWithRecurrings` (and its
  now-orphaned integration tests' subject) — the dead-functions cleanup pass
  (doc 12) owns deletion. This doc reclassifies it **safe-to-remove** there.
- The local recurring-create lifecycle gap (consolidated-debt items #3/#20) —
  `recurringRepository.create` still does not link a budget rule; the partial
  closure of item #21 is noted in `../findings/13-consolidated-debt-status.md`. This
  migration only closes the **sync** direction (`syncWithRecurrings`), not the
  create direction.

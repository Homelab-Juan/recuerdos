# UI Migration — Component 4 (`EditableBudgetCell` budget-rule write)

**Status: implemented (2026-08-02)**

Implements step 4 of the proposed 6-step migration order in
`../findings/11-ui-migration-investigation.md`: the year-grid cell edit in
`domains/finance/components/budget/EditableBudgetCell.tsx` no longer calls
`useOptimisticConvexMutation(api['finance/budgetRules'].setBudgetForMonth, …)`
(with its `localStore.getQuery/setQuery` rewrite of the `listBudgetRules` cache).
It now writes through a new local hook `useSetBudgetForMonth()` →
`budgetRuleRepository.setBudgetForMonth(userId, …)`. After this change
`finance/budgetRules.setBudgetForMonth` and `finance/budgetRules.listBudgetRules`
have **zero `api.*` callers** anywhere in app code. Component 5
(`BudgetSwitcher`) is separate and was **not** touched. The Convex functions are
**not deleted** — that is the dead-functions cleanup pass (doc 12) and is out of
scope here.

## What changed

- `lib/repositories/finance/budgetRuleRepository.ts` — new
  `budgetRuleRepository.setBudgetForMonth(userId, { categoryId, monthKey,
  pillar, amount })` (line 234) porting the server mutation
  (`convex/finance/budgetRules.ts:482`), exported on the repository object
  (line 544). It validates monthKey shape / non-negative finite amount /
  income-expense-only pillar, resolves the active budget via
  `budgetRepository.getActive(userId)` (throws when none), finds the existing
  active `one_month` rule for `(user, category, pillar, monthKey)` scoped to
  that budget (or a legacy unbudgeted rule to adopt), and patches-or-inserts
  via `enqueueWrite` with the Phase 2e `budgetId` persistence convention.
- `domains/finance/hooks/useSetBudgetForMonth.ts` (new) — a `useCallback`
  that guards on `useCurrentUserId()` and calls the repository method, mirroring
  the `useShiftCycleBoundary` pattern from `useCycleBoundaries.ts`. Exported
  from `domains/finance/hooks/index.ts`.
- `domains/finance/components/budget/EditableBudgetCell.tsx` — replaced the
  `useOptimisticConvexMutation(api['finance/budgetRules'].setBudgetForMonth, …)`
  block (the entire `localStore.getQuery/setQuery` optimistic-update closure)
  with `const setBudget = useSetBudgetForMonth()`. The `commit` callback now
  awaits `setBudget({ categoryId, monthKey, pillar, amount })` — the
  `categoryId as never` cast is gone (the repo accepts a plain string).
  Dropped the now-unused `useFinanceScope` import and the `api` /
  `useOptimisticConvexMutation` imports.

No Convex files, schema, migrations, or sync-engine code were touched.

## Ported mutation logic (step by step)

| # | Server (`convex/finance/budgetRules.ts` `setBudgetForMonth`) | Local port (`budgetRuleRepository.setBudgetForMonth`) |
| --- | --- | --- |
| 1 | `validateMonthKeyShape(args.monthKey)` | Same — the file's existing `validateMonthKeyShape` helper. Throws `'monthKey inválido: …'`. |
| 2 | `args.amount >= 0` + `Number.isFinite` → throw `'Importe invalido'` | Same two gates, same message. |
| 3 | Pillar must be `income`/`expense` (savings/investment are goal-only per `PILLAR_KIND_COMBOS`) → throw `'one_month solo aplica a income/expense'` | Same gate, same message. |
| 4 | Resolve `budgetId` from `users.activeBudgetId`; throw `'No tienes un presupuesto activo. Activa uno antes de editar.'` | `budgetRepository.getActive(userId)` (reads `user_preferences` + MMKV fallback); throw the same message. |
| 5 | Ownership-check the category via share-aware `assertUserCanWrite(…, "category", categoryId)` | **Not mirrored** — see the ownership-gate decision below. |
| 6 | Find active `one_month` rule for `(user, pillar)` filtered to `kind='one_month' && monthKey && categoryId && (budgetId === undefined || budgetId === active)` | Direct query on `(userId, pillar, isActive, kind='one_month', monthKey)` then a JS filter for `categoryId` + `(budgetId === null || budgetId === active)`. `null` locally ≈ `undefined` on Convex. |
| 7 | Patch existing: `ctx.db.patch(ruleId, { amount, updatedAt, …(budgetId === undefined ? { budgetId } : {}) })` | `db.update … .set({ amount, updatedAt, …(budgetId == null ? { budgetId } : {}) })` + `enqueueWrite({ operation: 'update', … })`. The minimal payload mirrors the server patch — `budgetId` is only repeated when adopting a legacy unbudgeted rule. |
| 8 | Insert new: full `one_month` row with `budgetId = active` | Same via the file's `create` pattern: local insert + `enqueueWrite({ operation: 'insert', … })` with the `BudgetRule` payload carrying the resolved `budgetId`. |
| 9 | `bumpWatermark` + budget-resource watermark fan-out | n/a — SyncEngine watermarks are bumped centrally on push/pull. |

Return shape mirrors the server: `{ ruleId, created }`.

## Judgment call 1 — ownership gate: NOT mirrored locally

Doc 11's open question asked whether the local port should mirror the server's
share-aware `assertUserCanWrite(…, "category", categoryId)` gate or rely on
`applyChanges`' server-side ownership validation. **Decision: do not mirror it
locally; rely on the sync engine's server-side rejection.**

Reasoning (traceable):

1. **Codebase-wide convention.** Every other migrated finance write
   (`transactionRepository`, `categoryRepository`, `storeRepository`,
   `recurringRepository`, `loanRepository`, `goalRepository`,
   `budgetRuleRepository.create/update/delete`, `billingCycleRepository.shiftCycleEndDay`)
   performs **no** local ownership/grant gating. A local `setBudgetForMonth`
   gate would be the only one in `lib/repositories/` — a one-off with no sibling
   to match.
2. **The full grant graph isn't available on-device.** The server's
   `assertUserCanWrite` checks owner, group membership, account-root grants,
   category-root + ancestor grants, and budget-root grants. `lib/repositories/`
   never imports from `convex/`, and group membership lives server-side; the
   local `grantRepository` stores only grants the current user is a party to.
   A faithful mirror would require re-implementing the share contract.
3. **Read-visibility ≈ write-permission in this app's share contract.** The
   server's own comment in `assertUserCanWrite` states the policy is "everything
   that is shared in finance should be write enabled". The year grid and bubble
   view only surface categories the user can already see, so in practice the
   cells a user can edit are exactly the ones the server would authorize.
4. **Failure mode is bounded and visible.** An unauthorized write is enqueued
   and rejected by `applyChanges`' per-table ownership validation; the row stays
   in `sync_queue` as `pending` (visible, retried) rather than being silently
   dropped. This is the same behavior as every other rejected local write
   (e.g. the cross-batch FK gap). The cell's own error handling covers the
   *local* failures (no active budget, invalid pillar/amount) that the repo can
   and does throw before any write.

Consequence to note: a server-side rejection of an unauthorized write happens
asynchronously (in `SyncEngine.push()`) rather than inside the cell's `await` —
the cell only sees local validation failures synchronously. This is inherent to
local-first writes and matches how `useBudgetRuleForm` (create/edit) already
behaves.

## Judgment call 2 — cache-consumer audit (the fiddly part)

The task required auditing every consumer of the `listBudgetRules` Convex query
cache and confirming each reads local SQLite or swapping it here.

`rg` for `listBudgetRules` across `domains/finance/` (before this change):

- **`EditableBudgetCell.tsx:104,118,154`** — the only app-code consumer. It read
  and rewrote the cache (`localStore.getQuery/setQuery`) so the rules list
  updated optimistically. **Removed by this task.** Nothing else reads the cache.
- The **bubble view's pencil icon** (`BudgetScreen.handleEditBudget`, which looks
  up the rule for `onEditBudget(categoryId)`) already reads `allRules` from
  `useBudgetScreenData` → `budgetRuleRepository.listByBudget(budgetId)` /
  `listByUser(userId)` — **local SQLite, already migrated. No swap needed.**
- The **year grid** (`YearGrid` → `useBudgetYearGrid` →
  `budgetEngineRepository.getBudgetTreeForYear(userId, year, active?._id)`) —
  **local SQLite, already migrated. No swap needed.**
- The **"Delete for this month"** flow (`BudgetScreen.handleDeleteForThisMonth`)
  reads `allRules` (local) and calls `budgetRuleRepository.archiveBudgetRuleFromMonth`
  (local). **No swap needed.**

So `EditableBudgetCell` was indeed the **last live caller** of the Convex
`listBudgetRules` query, exactly as doc 11's "keep" table predicted. After this
task both `setBudgetForMonth` and `listBudgetRules` have zero `api.*` callers
(see the `rg` verification below) and are reclassified **safe-to-remove** in
doc 12.

### Why the UI still updates immediately (replacing the optimistic cache)

The old code rewrote the Convex query cache so the pencil icon and grid updated
before the server round-trip. The local port gets the same user-visible behavior
without a cache, via the established `writeCount` reactivity:

1. `commit` sets `setInFlightAmount(amount)` → the cell displays the typed value
   immediately (the same 1-2 frame "draft" pattern as before).
2. `budgetRuleRepository.setBudgetForMonth` writes to SQLite and calls
   `enqueueWrite`, which bumps the global write counter
   (`lib/repositories/writeCounter.ts`).
3. `useBudgetYearGrid` / `useBudgetTree` / `useBudgetScreenData` all depend on
   `useSwipeableTab()`'s `writeCount` (the pattern every migrated hook uses), so
   they re-read from SQLite. `useBudgetTree`/`useBudgetYearGrid` set their tree
   to `undefined` and reload — the same reload the bubble view already performs
   on every rule create/edit.
4. The grid's new `liveAmount` converges to the committed value; the cell's
   in-flight marker clears.
5. On a local error the repository throws *before* any write, `writeCount` never
   bumps, the grid does not reload, and clearing the in-flight marker reverts the
   cell to the previous live value — the rollback-equivalent for a cache-free
   write.

## Judgment call 3 — active budget: `budgetRepository.getActive` vs `users.activeBudgetId`

Doc 11 flagged a divergence risk between the local port's active-budget source
(`user_preferences` + MMKV) and the server mutation's (`users.activeBudgetId`).
Investigation findings:

- **How `users.activeBudgetId` gets set:** only the legacy `setActiveBudget`
  mutation (`convex/finance/budgets.ts:455`) patches it. It is **safe-to-remove**
  (zero callers). No current app code calls it.
- **How the local app sets the active budget:** `budgetRepository.setActive`
  writes `user_preferences` (key `activeBudgetId`) + MMKV. The `user_preferences`
  row syncs to Convex via `applyChanges`, whose branch resolves the value through
  `insertIdMap` (`convex/sync/index.ts:1349-1355`). **It does NOT mirror to
  `users.activeBudgetId`.**
- **Conclusion:** the two values do **not** necessarily agree — `users.activeBudgetId`
  is a stale legacy field once a user sets an active budget through the migrated
  app. **But after this migration nothing live reads `users.activeBudgetId`:**
  `setBudgetForMonth` and `listBudgetRules` now have zero callers; the remaining
  server engine functions (`budgetEngine`, `budgetTree`, `recurring`, `loans`,
  `createBudgetRule`) are all dead/needs-decision with no first-party caller; and
  `syncBudgetWithRecurrings` (the only other live budget server function —
  Component 5) takes an **explicit `budgetId` argument** (`convex/finance/budgets.ts:552`)
  and never reads `users.activeBudgetId`. So the drift has no user-visible effect.
- **Local consistency:** the local engine reads
  (`budgetEngineRepository.getBudgetTree`/`getBudgetTreeForYear`) take the active
  budget id **explicitly** from `useActiveBudgetRow` → `budgetRepository.getActive`
  (the same resolver my new `setBudgetForMonth` uses), so the local write and the
  local reads share one source of truth. (`budgetEngineRepository.getActiveBudgetId`,
  which reads a separate `sync_meta` row, is only a fallback when no budget id is
  passed — no current caller does that.)

## Test evidence (fail-before / pass-after)

**Repository test** (`lib/repositories/finance/budgetRuleRepository.test.ts`, 8
tests) — in-memory fake Drizzle DB + captured `enqueueWrite` + mocked
`budgetRepository.getActive`, the same pattern as `billingCycleRepository.test.ts`.

| Test | Fail-before | Pass-after |
| --- | --- | --- |
| Creates a new `one_month` rule when none exists; enqueues `insert` with `tableName`/`operation`/`recordId`/`budgetId` correct | `TypeError: budgetRuleRepository.setBudgetForMonth is not a function` | ✅ |
| Patches an existing active rule for `(user, category, pillar, monthKey)` in the budget; enqueues `update` (minimal payload, no `budgetId` repeat — mirrors server) | ❌ (method missing) | ✅ |
| Adopts a legacy unbudgeted rule (`budgetId` null) into the active budget and includes `budgetId` in the update payload | ❌ | ✅ |
| Leaves a same-shape rule on a *different* budget untouched; creates a new rule in the active budget | ❌ | ✅ |
| Rejects `savings`/`investment` pillar (`'one_month solo aplica a income/expense'`), zero enqueues | ❌ | ✅ |
| Rejects no-active-budget (`'No tienes un presupuesto activo…'`), zero enqueues | ❌ | ✅ |
| Rejects negative amount (`'Importe invalido'`), zero enqueues | ❌ | ✅ |
| Rejects malformed monthKey, zero enqueues | ❌ | ✅ |

**Hook contract test** (`domains/finance/hooks/useSetBudgetForMonth.test.ts`, 3
tests) — asserts the hook calls `budgetRuleRepository.setBudgetForMonth`, has no
`api[` / `useOptimisticConvexMutation` / `useConvexMutation` reference, guards on
`useCurrentUserId`, and is exported from the finance hooks barrel.

**Source-contract test** (`domains/finance/components/budget/EditableBudgetCell.test.ts`,
6 tests) — reads the `.tsx` with `fs`. Fail-before: the file still imported
`useOptimisticConvexMutation`, still referenced `api['finance/budgetRules']` /
`listBudgetRules`, still used `localStore.getQuery/setQuery` and `useFinanceScope`,
and did not call the new hook. Pass-after: no `useOptimisticConvexMutation`, no
`api['finance/budgetRules']`, no `listBudgetRules`, no `useFinanceScope`, no
`localStore`; imports and calls `useSetBudgetForMonth` with the plain arg object;
keeps the `setInFlightAmount(amount)` → `finally { setInFlightAmount(null) }` and
`displayAmount = inFlightAmount ?? liveAmount` optimistic-display UX.

**Existing budget view tests** re-run and green: `yearGrid.test.ts`,
`yearGridSubtotals.test.ts`, `SummaryBlock.test.ts`, `budgetEngineRepository.test.ts`,
`budgetEngine.test.ts` (97 tests total across the budget-related suites in the
verification run).

## `rg` verification — both Convex functions are dead

```bash
rg -n "setBudgetForMonth|listBudgetRules" --glob '!docs/**' \
  --glob '!convex/_generated/**' --glob '!usage/**' --glob '!node_modules/**' .
```

Remaining hits after the migration, restricted to app code (`domains/`, `lib/`):

- `domains/finance/components/budget/EditableBudgetCell.tsx` — a header comment
  and the `console.warn('[year-grid] setBudgetForMonth failed:', err)` label.
  No `api.*` reference.
- `domains/finance/hooks/useSetBudgetForMonth.ts` + test — the new local hook
  (calls `budgetRuleRepository.setBudgetForMonth`).
- `lib/repositories/finance/budgetRuleRepository.ts` + test — the new local
  method.
- `lib/convex/mutations.ts:17` — a **stale doc comment** inside the now-orphaned
  `useOptimisticConvexMutation` helper (see Out of scope).

The only remaining `api.*` references are in `convex/tests/`
(`finance.budgetRules.test.ts`, `finance.budgetRulesOwnerVisibility.test.ts`,
`finance.shareContract.test.ts`, `crossOwnership.test.ts`) — legitimate Convex
integration tests for the server functions, which are **not deleted** (doc 12's
cleanup pass owns deletion).

**No `api['finance/budgetRules'].setBudgetForMonth` or `api.finance.budgetRules.listBudgetRules`
caller remains anywhere in app code.** Both are reclassified from **keep** to
**safe-to-remove** in `../findings/12-dead-functions-inventory.md`.

## Validation results

| Check | Result |
| --- | --- |
| `npm run check-domains` | Passed — no cross-domain violations. |
| `npm run test` (full) | **1531 passed, 11 failed — the same 11 documented pre-existing failures** (`finance.dashboardQueries` ×2, `finance.loans` ×2, `finance.loanMath`, `transactionTime`, `dashboardExclusion`, `useRecurringStatus` ×3, `LoanDetailScreen`). Test count rose 1525 → 1542 exactly by the 17 new tests (8 repo + 3 hook + 6 cell). On the first full run the documented rotating `sync.getChangesSince` flake fired as a 12th failure; it passed 4/5 in isolation and cleared on the full-suite re-run (see the flake note in `08-phase-A-fixes.md`). |
| `npx tsc --noEmit` | 44 errors — **identical to the pre-change baseline** (44), none in the new/changed code (verified by grepping the tsc output for the changed files). |
| `npm run lint` | Passed (expo lint + domain-boundary check). |
| `npm run check-sync` | Passed (no `_creationTime` timeField tables). |

## Files changed

- `lib/repositories/finance/budgetRuleRepository.ts`
- `lib/repositories/finance/budgetRuleRepository.test.ts` (new)
- `domains/finance/hooks/useSetBudgetForMonth.ts` (new)
- `domains/finance/hooks/useSetBudgetForMonth.test.ts` (new)
- `domains/finance/hooks/index.ts`
- `domains/finance/components/budget/EditableBudgetCell.tsx`
- `domains/finance/components/budget/EditableBudgetCell.test.ts` (new)

## Out of scope (noted for follow-up)

- Component 5 (`BudgetSwitcher` → `syncBudgetWithRecurrings`) — the remaining
  budget-write migration, separate task.
- Deletion of `convex/finance/budgetRules.ts` `setBudgetForMonth` /
  `listBudgetRules` (and the now-orphaned `lib/convex/mutations.ts`
  `useOptimisticConvexMutation` helper) — the dead-functions cleanup pass
  (doc 12) owns those.

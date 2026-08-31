# UI Direct-Convex Paths — Migration Investigation (Original Audit Priority 1)

This is a read-only re-investigation of the six UI components that still access
Convex directly, originally flagged in `00-original-audit.md` (Priority 1) and
re-confirmed in `01-sync-engine-findings.md`. The sync engine underneath them
has changed substantially since the original audit (Phases 2a-2e, A, B, C), so
every component was re-read against current code and its local equivalent
re-checked against the repository layer. No code was changed.

Line numbers below are from the current tree and must be re-checked by the
executor if unrelated edits land before migration.

## Consumers audit (what actually talks to Convex today)

The original audit's "Direct Convex Usage" list is still accurate in substance.
As of this writing, the **only** runtime `api.*` consumers left in the app are:

| Component | Convex reads | Convex writes |
| --- | --- | --- |
| `FiltersSheet.tsx` | ~~`api['finance/accounts'].listAccounts`, `api['finance/categories'].listCategories`~~ — **migrated** (`../fixes/17-ui-migration-components-1-2.md`) | — |
| `CategoryTransactionsModal.tsx` | ~~`api['finance/categories'].listCategories`, `api["finance/recurring"].listRecurring`~~ — **migrated** (`../fixes/17-ui-migration-components-1-2.md`) | — |
| `EditableBudgetCell.tsx` | ~~`api['finance/budgetRules'].listBudgetRules` (optimistic-update cache store)~~ — **migrated** (`../fixes/19-ui-migration-component-4-budget-cell.md`) | ~~`api['finance/budgetRules'].setBudgetForMonth`~~ — **migrated** (`../fixes/19-ui-migration-component-4-budget-cell.md`) |
| `BudgetSwitcher.tsx` | — (reads are already local via `useBudgets`/`useActiveBudgetRow`) | ~~`api['finance/budgets'].syncBudgetWithRecurrings`~~ — **migrated** (`../fixes/20-ui-migration-component-5-budget-switcher.md`) |
| `useCycleBoundaries.ts` | already local (`billingCycleRepository.listBoundaries`) | ~~`api.finance.cycleBoundaryShift.shiftCycleEndDay`~~ — **migrated** (`../fixes/18-ui-migration-component-3-cycle-boundaries.md`) |
| `WorkoutDetailModal.tsx` | `api.workout.workouts.getWorkoutDetail` | `api.workout.workouts.updateWorkoutUserMetadata`, `api.workout.workouts.deleteWorkout` |

No file imports `useQuery`/`useMutation`/`useAction` from `convex/react` except
`lib/auth/useAuthState.ts` (auth, intentional) and
`shared/hooks/useCachedQuery.ts` (the wrapper below).

## `useCachedQuery`, `lib/convex/queries.ts`, `lib/convex/mutations.ts`

### Current state

`shared/hooks/useCachedQuery.ts` is a `useQuery` wrapper with an MMKV cache
(15-min short TTL, 24-h long TTL for `health:getSetupState` /
`health:getReferenceData`). `lib/convex/queries.ts` re-exports the generated
`api`, `Id`, and `useQuery`; `lib/convex/mutations.ts` re-exports `useMutation`
and adds `useOptimisticConvexMutation` (only used by `EditableBudgetCell`).

### Is `useCachedQuery` deletable after migrating the 6?

**No.** Live consumers remain after the six are migrated:

- `shared/hooks/useViewer.ts:5` — `api.users.viewer`, consumed by 10+ call sites
  (`components/layout/Header.tsx:11`, `domains/finance/screens/AccountsScreen.tsx:144`,
  `StoresScreen.tsx:15`, `RecurrentesScreen.tsx:378`, `CategoriesScreen.tsx:16`,
  `FinanceTransactionEditorModal.tsx:91`, `PlanningTabContent.tsx:349`,
  `BudgetTabContent.tsx:153`, `domains/social/hooks/useSocialHub.ts:31`,
  `domains/settings/hooks/useUserSettings.ts:43`).
- `domains/social/hooks/useSocialHub.ts:46-65` — friends lists and profiles.
- `domains/finance/hooks/useShare{Account,Category,Store,Budget}Modal.ts` —
  friends/profile lookups for share modals.

`useCachedQuery` therefore stays. It would only become deletable if `useViewer`
were replaced by `useCurrentUserId()` everywhere (a known migration path,
documented in `docs/history/local-first-migration/migration/phase2/task-21-migrate-finance-hooks-loans-budgets-goals.md`),
social were migrated, and the share modals stopped reading friends from Convex.
`lib/convex/queries.ts` additionally survives because ~30 files import the `Id`
type from it (`import type { Id } from '@/lib/convex/queries'`); even with all
runtime calls gone, either the `Id` re-export stays or it moves to a type-only
file.

**Note:** the `health:getSetupState` / `health:getReferenceData` long-TTL
branches in `useCachedQuery.ts:41` are stale — no current code calls those
queries (see `12-dead-functions-inventory.md`, health category). They can be
cleaned when the TTL map is next touched, but they are harmless today.

---

## Component 1 — `domains/finance/components/transactions/FiltersSheet.tsx`

### Current behavior (confirmed)

**Read-only.** Two `useCachedQuery` calls:
- `api['finance/accounts'].listAccounts` (line 54)
- `api['finance/categories'].listCategories` (line 55)

Stores are already local via `useStores()` (line 56). `useFinanceScope` +
`getScopeQueryParams()` (lines 51-52) feeds the scope params into the two
Convex queries only. The sheet never writes; filtering happens downstream in
the parent.

### Local equivalent today

Both reads have drop-in local hooks:

- `useVisibleAccounts()` (`domains/finance/hooks/useFinanceSharing.ts:22`) —
  `accountRepository.list(userId)`, returns `{ accounts, isLoading }`.
  `FiltersSheet` consumes `accounts` as `{ id: Id<'finance_accounts'>; name }`
  (line 77), which the local `FinanceAccount` shape satisfies.
- `useFinanceCategories()` (`domains/finance/hooks/useFinanceCategories.ts`) —
  `categoryRepository.listAll()`, returns `{ categories, isLoading }`. The
  component already flattens categories via `flattenCategoryTree` (line 123),
  which is the same utility the rest of the migrated UI uses.

### Migration effort — **small**

Pure read swap. Replace the two `useCachedQuery` lines with the two local hooks
and adapt the option builders to tolerate `undefined`-while-loading (the local
hooks expose `isLoading`). `scopeQueryParams` becomes unused and
`useFinanceScope` (plus the `useCachedQuery` and `api` imports) can be dropped.

### Risk notes

- **Low risk.** No write semantics; removing these two reads is the last step
  that frees `finance/accounts.listAccounts` and one of two callers of
  `finance/categories.listCategories` (the other is Component 2).
- **Phase coupling:** none of the sync-engine phases changed this component's
  data path (it only reads). The sync-engine correctness work (2a-2e, A, B, C)
  makes the local reads trustworthy: shared accounts/categories now arrive via
  `via_grants` pulls with FK remapping (2e), and cursor/fan-out fixes (A/B)
  reduce missed pulls. Migrating reads here carries no new sync risk.

---

## Component 2 — `domains/finance/components/transactions/CategoryTransactionsModal.tsx`

### Current behavior (confirmed)

**Read-only.** Two `useCachedQuery` calls:
- `api['finance/categories'].listCategories` (line 34, cast through `any`)
- `api["finance/recurring"].listRecurring` with `{ ...scopeQueryParams, monthKey }`
  (lines 35-38), consumed as `recurringStatus?.recurring` (line 93).

Transactions, accounts, and stores are already local (`useTransactions({ monthKey })`,
`useVisibleAccounts()`, `useStores()`). Edits route through
`FinanceTransactionEditorModal` → local `useTransactionForm`. The modal never
writes to Convex itself.

### Local equivalent today

Both reads have dedicated drop-ins:

- `useFinanceCategories()` — same as Component 1.
- `useRecurringStatus(monthKey)` (`domains/finance/hooks/useRecurringStatus.ts:23`) —
  explicitly documented as the local-first replacement for the Convex
  `listRecurring` query, returning `{ recurring, isLoading }` where each row
  carries `recurringId`, `name`, `amount`, `actualAmount`, `dayOfMonth`,
  `frequency`, etc. — exactly the fields `pendingRecurring` reads (lines
  113-125). The `monthKey` param is built in (`recurringRepository.listRecurringStatus`).

### Migration effort — **small**

Read swap: replace both `useCachedQuery` calls with `useFinanceCategories()` +
`useRecurringStatus(monthKey)`, drop the `any[]` casts, keep the existing
`descendantIds` / `pendingRecurring` / `groupedTransactions` derivation as-is.
`isLoading` becomes `txLoading || categories === undefined || recurring === undefined`
as today (lines 39).

### Risk notes

- **Low risk.** Reads only. This is the second (and final) caller of
  `listCategories` and the **only** caller of `listRecurring`; migrating it
  makes both Convex queries fully dead (see `12-dead-functions-inventory.md`).
- **Phase coupling:** none of the phases changed this component's own code, but
  the read correctness now depends on the completed shared pull work — grantees
  receive shared categories via `via_grants` (2e remaps `parentIds`/`parentId`),
  and recurring rows pull through the account-shared loader. Phase B's
  transaction fan-out means a grantee-originated change triggers the owner's
  pull, so the local lists refresh promptly. No new risk introduced by
  migrating the reads.

---

## Component 3 — `domains/finance/components/budget/EditableBudgetCell.tsx`

### Current behavior (confirmed)

**Write + cache-manipulation.** The cell commits a `(categoryId, monthKey,
pillar, amount)` edit via
`useOptimisticConvexMutation(api['finance/budgetRules'].setBudgetForMonth, …)`
(line 89-160). The optimistic update reads and rewrites
`localStore.getQuery/setQuery(api['finance/budgetRules'].listBudgetRules, { scope })`
(lines 104, 118, 154) so the rules list consumed by the bubble view's pencil
icon updates immediately. On server rejection Convex rolls back the cache and
the cell clears its in-flight marker (lines 207-215).

The server mutation (`convex/finance/budgetRules.ts:482`) does: validate
monthKey/amount/pillar (one_month is income/expense-only), resolve the active
budget from `users.activeBudgetId` (throws if none), ownership-check the
category via share-aware `assertUserCanWrite`, then find an existing active
`one_month` rule for `(user, category, pillar, monthKey)` within the budget and
patch-or-insert it, bumping the caller watermark and the budget-resource
watermarks.

### Local equivalent today

`budgetRuleRepository` (`lib/repositories/finance/budgetRuleRepository.ts`)
has `create` (80), `update` (121), `deleteBudgetRule` (157),
`archiveBudgetRuleFromMonth` (254), `listByBudget`, `listByUser`, `listByPillar`,
`getById`, `listGoalRulesForUser`. **There is no `setBudgetForMonth`** — nothing
implements "find the existing one_month override for (category, pillar,
monthKey) inside the active budget and patch-or-insert." The active budget is
resolvable locally via `budgetRepository.getActive(userId)`
(`lib/repositories/finance/budgetRepository.ts:152`), which reads
`user_preferences` (synced) with an MMKV fallback — the local equivalent of the
server's `users.activeBudgetId`.

The category ownership check that `setBudgetForMonth` performs (share-aware
write permission) has no direct local `budgetRuleRepository` counterpart; the
local create/update methods do not gate on grants. A local port should decide
whether to mirror that gate (or rely on the server's `applyChanges` ownership
validation rejecting unauthorized writes).

### Migration effort — **medium**

Needs (a) a new small repository method
`budgetRuleRepository.setBudgetForMonth(userId, { categoryId, monthKey, pillar, amount })`
that: resolves the active budget via `budgetRepository.getActive`, finds the
existing one_month rule scoped to that budget, patches-or-inserts with
`enqueueWrite` (mirroring the existing create/update pattern and the Phase 2e
`budgetId` persistence), and rejects non-income/expense pillars — then
(b) replacing the optimistic Convex mutation with a local hook that calls the
repository and refreshes the rules list via the established `useSwipeableTab`
`writeCount` reactivity (the pattern every other migrated finance hook uses).
The optimistic-update removal is the fiddly part: the year-grid and the bubble
view's pencil icon must re-read the rules from local SQLite rather than the
Convex cache store. `useBudgetRuleForm`/`useEditBudgetRuleForm` already show the
local create/update pattern to copy.

### Risk notes

- **Phase 2e materially improved this component's risk profile.** Before 2e,
  a local port's budget-rule insert carried client-UUID `categoryId`/`budgetId`
  that would be rejected (or, pre-2e, `budgetId` was resolved for authorization
  but the *original* value persisted). Phase 2e (`finance_budget_rules.categoryId`
  / `budgetId` / `goalId` remapped, and the **resolved `budgetId` now persisted**)
  means an enqueued insert referencing a same-batch budget/category resolves
  server-side correctly. Same-batch only; cross-batch remains out of scope (see
  `13-consolidated-debt-status.md`).
- **Behavioral divergence to watch:** the server scopes by `users.activeBudgetId`;
  the local port scopes by `user_preferences` + MMKV. These are the same active
  budget in the migrated app, but a user who sets an active budget in a legacy
  session with a stale `users.activeBudgetId` could see a scoping mismatch. The
  executor should verify `budgetRepository.getActive` and the server value agree
  in practice.
- **Phase B/C do not touch budget rules**, so no additional coupling there.

---

## Component 4 — `domains/finance/components/budget/BudgetSwitcher.tsx`

### Current behavior (confirmed)

**Write.** `syncBudget = useConvexMutation(api['finance/budgets'].syncBudgetWithRecurrings)`
(line 21), invoked at line 46 after the user taps the sync (refresh) button.
Everything else is already local: `useBudgets()`, `useActiveBudgetRow()`, and
`useSetActiveBudget()` (line 32, which calls `budgetRepository.setActive`).
The `handleSelect` budget-switch path is fully migrated.

The server mutation (`convex/finance/budgets.ts:550`) iterates all active
visible recurrings and, per recurring: if `budgetRuleId` exists and is active
and on this budget, leave it (patch amount/frequency/monthOfYear); if it exists
on a different budget, move it (patch `budgetId`); if it doesn't exist, create a
fixed rule for it and link the recurring's `budgetRuleId`; always sync
amount/frequency/monthOfYear. Bumps owner + budget-resource watermarks.

### Local equivalent today

**None.** No repository method implements "sync budget rules from recurrings."
`docs/history/local-first-migration/fixes-local-first/task-12-budget-screen.md` already
sketches exactly this port as `budgetRepository.syncWithRecurrings(userId,
monthKey)`. The needed building blocks exist: `recurringRepository.list(userId)`
(own + shared-account), `budgetRuleRepository.create` / `update` / `getById` /
`listByBudget`, and `recurringRepository.update` (to set `budgetRuleId` back on
the recurring).

### Migration effort — **medium**

A new repository method that iterates `recurringRepository.list`, runs the
move-or-create-or-update decision tree against `budgetRuleRepository.listByBudget`,
and enqueues each budget-rule and recurring write. The component then calls it
from a small local hook and alerts on success/failure as today. `active._id` is
the local budget id (equal to the Convex `_id` once synced), which matches the
mutation's `budgetId` argument.

### Risk notes

- **Phase 2e changed this component's risk profile for the better.** The two
  link columns this method writes — `finance_budget_rules.budgetId` and
  `finance_recurring.budgetRuleId` — are both in the Phase 2e same-batch FK
  remap set (`../fixes/06-phase2e-fixes.md` Group C-2). A local port that creates a rule
  and links the recurring in one batch now resolves both sides server-side
  instead of being rejected. Cross-batch (rule pushed in one `push()`, recurring
  link in a later one) remains the out-of-scope gap from every phase.
- **Phase B/C do not apply** (no transactions/watermark/cycle interaction), so
  no additional coupling.
- The main behavioral risk is the divergent-lifecycle gap (#35/#36, see
  `13-consolidated-debt-status.md`): the local recurring create path never
  links a budget rule, so `budgetRuleId` is usually null until this sync runs —
  which is precisely the flow the local port must reproduce faithfully.

---

## Component 5 — `domains/finance/hooks/useCycleBoundaries.ts`

### Current behavior (confirmed)

**Mixed.** Reads are already local: `useCycleBoundaries` calls
`billingCycleRepository.listBoundaries(userId)` (line 26). The write is
`useShiftCycleBoundary` = `useConvexMutation(api.finance.cycleBoundaryShift.shiftCycleEndDay)`
(line 38), invoked from `TransactionsScreen.tsx:357` as
`await shiftCycleBoundary({ cycleId, deltaDays })`.

The server mutation (`convex/finance/cycleBoundaryShift.ts:12`) validates the
cycle (billing_cycle, open, owned), shifts `cycleEndDayKey` ±1, adjusts the
contiguous next open cycle's start, re-derives the cycle `amount` by summing
credit-card expense/initial-balance transactions on the boundary day, clears or
sets `cycleAttributionStatus = "unattributed"` on the affected transactions,
and bumps the owner watermark.

### Local equivalent today

**None.** `billingCycleRepository` exposes only `listOpen` and `listBoundaries`
(`lib/repositories/finance/billingCycleRepository.ts:112`) — both reads. A local
`shiftCycleEndDay` port would patch `finance_recurring` (the cycle's
`cycleEndDayKey` + `amount`, and the next cycle's `cycleStartDayKey`), and patch
`finance_transactions.cycleAttributionStatus` on the affected day — three table
writes, each with `enqueueWrite`. It must reuse the Phase 2b local cycle math
(`lib/repositories/finance/triggers.ts` `computeCycleAccumulationOps`) to stay
consistent with the Convex helper, since the cycle-amount delta is the same
"sum of expense/initial-balance on the boundary day" logic.

### Migration effort — **medium**

One new repository method (in `billingCycleRepository` or
`recurringRepository`) porting the mutation's logic, plus the component swap
from `useConvexMutation` to a local hook that calls it. The transaction
re-attribution loop and the contiguous-next-cycle adjustment are the
non-trivial parts to port faithfully.

### Risk notes

- **Phase 2b changed this component's risk profile.** Before 2b, the local
  credit-cycle amount was derived nowhere, so a local shift port would have had
  to rebuild the entire cycle-accumulation math itself. Phase 2b added the local
  port of `applyTransactionToCreditCardCycle`
  (`lib/repositories/finance/triggers.ts`), and Phase C made sync-applied
  transaction **inserts** call the Convex cycle helper. A local shift that
  enqueues the patched `finance_recurring` row therefore pushes the corrected
  cycle amount directly (the sync `applyChanges` recurring branch persists it
  raw), and the enqueued transaction `cycleAttributionStatus` patches resolve
  on the server. The residual gap is exactly Phase C's deferred scope: sync
  **update/delete** still don't run the Convex cycle helper, so a shift's
  transaction flag changes push as raw patches (fine for `cycleAttributionStatus`)
  while any amount math must be correct locally before enqueue.
- **Owner/grantee:** `shiftCycleEndDay` is owner-only (the server checks
  `cycle.userId !== userId`), so a local port must keep the same ownership
  gate; no sharing fan-out is involved.

---

## Component 6 — `domains/health/components/modals/WorkoutDetailModal.tsx`

### Current behavior (confirmed)

**Read + write.** `useCachedQuery(api.workout.workouts.getWorkoutDetail, { workoutId })`
(lines 77-78), `useConvexMutation(api.workout.workouts.updateWorkoutUserMetadata)`
(line 82), `useConvexMutation(api.workout.workouts.deleteWorkout)` (line 83,
invoked at 163).

**Critical finding: `WorkoutDetailModal` is not rendered anywhere in the app.**
A repo-wide search finds only its own file and the barrel re-export
(`domains/health/components/index.ts:7`). No screen, modal, or route imports or
renders it. `domains/workouts/WorkoutsScreen.tsx` uses `WorkoutsCard` (which
reads locally via `workoutRepository.listWorkouts`) and `DayPlannerModal`, not
this modal. The modal is therefore **orphaned UI**: its three Convex calls are
live only in the sense that the code path exists, never in the sense that a user
can reach them.

### Local equivalent today

`lib/repositories/fitness/workoutRepository.ts` has `listWorkouts`, day-scoped
reads, and log/note writes, but **no `getById`, no `updateUserMetadata`, and no
`delete`**. The `fitness_workouts` table does carry `userMeta` (schema
`lib/db/schema/fitness.ts`), which is what `updateWorkoutUserMetadata` patches.

### Migration effort — **small (if kept)**

Three small repository additions: `getById(userId, workoutId)`,
`updateUserMetadata(userId, workoutId, { url, lugar })`, and `delete(userId,
workoutId)`, each with `enqueueWrite`. The delete must settle a semantic
difference: the Convex `deleteWorkout` **soft-deletes** via `deletedAt`
(`convex/workout/workouts.ts:126-130`), but the local `fitness_workouts` table
has **no `deletedAt` column** (dropped by migration `0008_living_cerise.sql`),
so a local delete is a hard delete enqueue — which is the local-first norm and
consistent with how `workoutRepository` deletes elsewhere. The read shape
(`userMetaUrl`, `userMetaLugar`, `activeEnergyKJ`, heart rates) maps to the
local `Workout.userMeta`/`healthKitData` fields.

### Risk notes

- **Product decision first.** Because the modal is orphaned, the migration is
  not purely mechanical: either (a) wire the modal into a screen (which screen
  is a product decision — the health/workout detail entry point no longer
  exists) and migrate it, or (b) delete the orphaned component (and with it the
  last three `workout/workouts.*` live callers, making the whole file dead). The
  executor should get this decision before writing the repository methods.
- **Finding #6 blast radius:** a soft-delete→hard-delete port changes the delete
  semantics. This is already the documented gap (server soft-deletes are not
  translated into local deletes; `01-sync-engine-findings.md` Finding #6). Since
  the modal is unreachable today, this is theoretical until it is wired back.
- **Phase coupling:** none of the phases touched `fitness_workouts` remapping
  (no FK needs remapping there). Phase 2b's `updatedAt` stamping on legacy
  workout writes means pulled workout rows are indexed and discoverable, which a
  local port benefits from.

---

## Proposed (not final) migration order

Rationale: reads first (lowest risk, frees three Convex queries), then the
single-write cycle shift, then the two budget writes (each needs a new
repository method and is independent of the other), then the product-decision-
gated workout modal.

| Order | Component | Effort | Frees (makes dead on Convex) |
| --- | --- | --- | --- |
| 1 | `FiltersSheet` (reads) — **done** (`../fixes/17-ui-migration-components-1-2.md`) | small | `finance/accounts.listAccounts` |
| 2 | `CategoryTransactionsModal` (reads) — **done** (`../fixes/17-ui-migration-components-1-2.md`) | small | `finance/categories.listCategories` (last caller), `finance/recurring.listRecurring` (only caller) |
| 3 | `useCycleBoundaries` (write) — **done** (`../fixes/18-ui-migration-component-3-cycle-boundaries.md`) | medium | `finance/cycleBoundaryShift.shiftCycleEndDay` |
| 4 | `EditableBudgetCell` (write) — **done** (`../fixes/19-ui-migration-component-4-budget-cell.md`) | medium | `finance/budgetRules.setBudgetForMonth`, `finance/budgetRules.listBudgetRules` (last live caller) |
| 5 | `BudgetSwitcher` (write) — **done** (`../fixes/20-ui-migration-component-5-budget-switcher.md`) | medium | `finance/budgets.syncBudgetWithRecurrings` |
| 6 | `WorkoutDetailModal` (read+write) — **done** (closed by plan 17, `../fixes/16-workoutdetailmodal-reconnect.md`) | small | `workout/workouts.getWorkoutDetail` / `updateWorkoutUserMetadata` / `deleteWorkout` (reconnected onto `workoutRepository`) |

Dependency notes: steps 1 and 2 both touch `listCategories` and landed
together (`../fixes/17-ui-migration-components-1-2.md`), freeing it; steps 4 and 5 both
touch `finance_budget_rules` but are otherwise independent and could be swapped;
step 3 is independent of the budget steps. None of the six depends on another
component's data-shape decision except the shared categories read (1+2).

### Closing summary — the original 6-component Priority 1 migration is now 100% complete

Every step of this table is now done. The **original audit Priority 1** (the six
components that accessed Convex directly) is fully migrated to local
repositories/hooks, with zero `api.*` callers remaining for any of the freed
Convex functions (`finance/accounts.listAccounts`, `finance/categories.listCategories`,
`finance/recurring.listRecurring`, `finance/cycleBoundaryShift.shiftCycleEndDay`,
`finance/budgetRules.setBudgetForMonth`, `finance/budgetRules.listBudgetRules`,
`finance/budgets.syncBudgetWithRecurrings`, and the `workout/workouts.*` trio).
The Convex functions themselves are not deleted — doc 12 owns that cleanup and
has reclassified them **safe-to-remove**. The only remaining live `api.*`
consumers in app code are the intentional ones documented above: `useViewer`,
the social/friends hooks, the share modals, and `users.*` writes.

# Phase 2e Fixes — Sync Engine

Phase 2e implements the **remaining slice of Finding #4** (foreign-key
remapping in `applyChanges`): every table listed in the "Noticed but not fixed"
inventory of `02-phase2a-fixes.md` item 2 (which was copied verbatim from
`../findings/01-sync-engine-findings.md` Finding #4), **except the loans child tables
already fixed in Phase 2a**. No other code was touched. The mechanism is
identical to Phase 2a's Fix 3: before inserting a child row, check whether its
foreign-key value is a key in `insertIdMap` (a parent inserted **earlier in the
same `applyChanges` batch**) and, if so, substitute the real Convex `_id`.
Unmapped IDs pass through unchanged — which covers both "already a real Convex
ID because the parent synced earlier" and "client UUID for a row not in this
batch" (the latter fails Convex's `v.id()` validation loudly, the accepted
boundary documented in Phase 2a).

**Same-batch only.** Cross-batch remapping (a persistent client-UUID→server-ID
map) remains explicitly out of scope, exactly as Phase 2a documented. Where a
relationship's same-batch case is genuinely not reachable from the current app
(e.g. no local producer), the fix is added defensively with a regression test
or — where the FK can never be a client UUID — documented and left untouched.

## Test Baseline (before any change)

- `npm run test`: **1434 passed, 11 failed** (the 11 are the pre-existing
  failures documented in `AGENTS.md`: `finance.dashboardQueries`,
  `finance.loans`, `LoanDetailScreen`, `useRecurringStatus`, `dashboardExclusion`,
  `transactionTime`, `finance.loanMath`; the intermittent
  `sync.getChangesSince` timestamp flake fires under full-suite load on the
  unmodified baseline).
- `npx tsc --noEmit`: **44 errors**, all in files unrelated to this task.
- `npm run lint`, `npm run check-sync`: pass.

---

## Group A — Fitness (fixes for `fitness_exercises.routineId`,
`fitness_calendar_assignments.routineId`, `fitness_workout_logs.exerciseId`,
`fitness_exercise_notes.exerciseId`)

### What changed

`convex/sync/index.ts` `applyChanges` — all four fitness insert cases now
resolve their FK through `insertIdMap` before `ctx.db.insert`:

| Table insert case | FK remapped | Extra behavior |
| --- | --- | --- |
| `fitness_exercises` | `routineId` | The remap runs **before** the existing ownership lookup (`ctx.db.get("fitness_routines", realRoutineId)`), so the lookup sees the real parent; the patched payload (with the resolved `routineId`) is what gets inserted. |
| `fitness_calendar_assignments` | `routineId` | Remap + patched payload before insert. |
| `fitness_workout_logs` | `exerciseId` | Remap + patched payload before insert. |
| `fitness_exercise_notes` | `exerciseId` | Remap + patched payload before insert. |

### Why (same-batch is realistic here)

Fitness children are commonly queued in the same push batch as their parent on
a fresh device / offline:

- `routineRepository.create` enqueues **only** the routine; the exercises it
  inserts locally are never enqueued (known finding #34). But
  `routineRepository.addExercise` enqueues an `fitness_exercises` insert whose
  `routineId` is the routine's **local** UUID. If the routine is still in the
  queue when the exercise is added (offline or pre-push), both land in one
  batch → the exercise's `routineId` is a client UUID.
- `workoutRepository.assignRoutine` enqueues an assignment with the routine's
  local UUID; `logSet` / `upsertNote` enqueue log/note rows with the exercise's
  local UUID. Same-batch with the parent routine/exercise whenever the parent
  hasn't synced yet.

Without remapping, Convex's schema (`routineId: v.id("fitness_routines")`,
`exerciseId: v.id("fitness_exercises")`) rejects these child inserts. Remapping
makes the same-batch case succeed.

### Test

New file `convex/tests/sync.fitnessFkRemap.test.ts` (2 tests, `convex-test`
sandbox):

1. **`remaps routineId/exerciseId on exercises, assignments, logs and notes
   inserted in the same batch`** — pushes, in one `applyChanges` call, a
   routine, an exercise (`routineId = routineUuid`), a calendar assignment
   (`routineId = routineUuid`), a workout log (`exerciseId = exerciseUuid`) and
   an exercise note (`exerciseId = exerciseUuid`). Asserts all 5 accepted and
   every child's FK equals the real Convex `_id` from `insertIdMap`.
2. **`rejects an exercise whose routineId is not in the batch`** — locks in the
   accepted boundary: a client UUID not resolvable in-batch is rejected (the
   ownership lookup / ID validation fails), while an exercise referencing a real
   pre-existing routine `_id` still succeeds.

Verified the positive test **fails on pre-fix code** (`rejected` non-empty, the
children were rejected) and **passes after**. `sync.getChangesSince` passes 5/5
in isolation.

### Full-suite result after Group A

`npm run test`: **1436 passed, 11 failed** (same 11 pre-existing; the
`sync.getChangesSince` flake fired on one adjacent run → 1437/11 flake-free).
No regression.

---

## Group B — Health (fixes for `health_events.trackerId` /
`health_events.parentEventId` and `health_tracker_items.trackerId` /
`health_tracker_items.parentId`)

### What changed

`convex/sync/index.ts` `applyChanges` — both health insert cases now resolve
their FKs:

| Table insert case | FKs remapped |
| --- | --- |
| `health_events` | `trackerId` (parent tracker), `parentEventId` (same-table self-reference) |
| `health_tracker_items` | `trackerId` (parent tracker), `parentId` (same-table self-reference) |

### Why (same-batch is realistic here)

- `health_events.trackerId`: `trackerRepository.create` and `eventRepository.create`
  are independent queue producers; creating a tracker and logging a weight in the
  same offline session batches them together, so the event's `trackerId` is a
  client UUID.
- `health_events.parentEventId` (self-reference): confirmed **realistic** via
  `domains/health/hooks/useHealthQuickActions.ts`. `handleLogInjection` creates
  an injection event; `loadActiveCycleDay` then finds it as `latestInjection`
  and `handleLogEffects` creates the child `injection_day_effects` event with
  `parentEventId = latestInjection.id` (the parent's **local** UUID). If the
  injection and its effects are logged before the queue drains (offline), both
  events share a push batch and the child's `parentEventId` is a client UUID.
- `health_tracker_items.trackerId` / `parentId`: **no local producer exists**
  (no repository writes `health_tracker_items`, no `enqueueWrite` targets it —
  verified by repo-wide grep). The insert case is currently only reachable by a
  hypothetical client. The remap is **defensive** (safe pass-through) and
  covered by a regression test; the same-batch case cannot currently occur via
  the app.

### Test

New file `convex/tests/sync.healthFkRemap.test.ts` (2 tests):

1. **`remaps trackerId/parentEventId on events and trackerId/parentId on
   tracker items in the same batch`** — pushes a tracker, a parent injection
   event, a child effects event (`parentEventId = parentEventUuid`), a tracker
   item and a sub-item (`parentId = itemUuid`). Asserts all 5 accepted and all
   FKs equal the real Convex `_id`s.
2. **`rejects a health event whose trackerId is not in the batch`** — boundary
   guard (client UUID unresolvable in-batch is rejected).

Verified the positive test **fails on pre-fix code** and **passes after**.

### Full-suite result after Group B

`npm run test`: **1439 passed, 11 failed** (same 11 pre-existing; flake-free
run). No regression.

---

## Group C-1 — Finance accounts & categories (fixes for
`finance_accounts.parentAccountId`, `finance_categories.parentId`,
`finance_categories.parentIds`)

### What changed

| Table insert case | FK remapped |
| --- | --- |
| `finance_accounts` | `parentAccountId` (self-reference) |
| `finance_categories` | `parentId` (single), `parentIds` (**array — each element remapped individually**) |

### Why (same-batch is realistic here)

- `finance_accounts.parentAccountId`: `useAccountForm` lets a credit card pick
  its `parentAccountId`. Creating the checking parent and the credit sub-account
  in the same offline session batches both inserts; the sub-account's
  `parentAccountId` is the parent's client UUID.
- `finance_categories.parentId` / `parentIds`: `categoryRepository.create`
  enqueues a category whose `parentIds` (`useCategoryForm`) references the
  parent's local UUID. Creating a parent and a child category offline batches
  them; `parentIds` is `v.array(v.id("finance_categories"))`, so **every array
  element** that matches an `insertIdMap` key is substituted (elements that
  don't match pass through unchanged).

### Test

New file `convex/tests/sync.financeAccountsCategoriesFkRemap.test.ts` (2 tests):

1. **`remaps parentAccountId on sub-accounts and parentId/parentIds on child
   categories in the same batch`** — pushes a parent account, a credit
   sub-account (`parentAccountId = parentAccountUuid`), a parent category and a
   child category (`parentId` + `parentIds: [parentCategoryUuid]`). Asserts all
   accepted and the stored `parentAccountId`, `parentId` and each `parentIds`
   element equal the real Convex `_id`s.
2. **`rejects a child category whose parentIds element is not in the batch`** —
   boundary guard: a `parentIds` element that cannot be resolved in-batch fails
   `v.id` validation and the whole insert is rejected.

Verified the positive test **fails on pre-fix code** and **passes after**.

### Full-suite result after Group C-1

`npm run test`: **1440 passed, 11 failed** (the `sync.getChangesSince` flake
fired on this run → 1441/11 flake-free). No regression.

---

## Group C-2 — Finance loans, recurring & budget rules (fixes for
`finance_loans.accountId` / `recurringId`, `finance_recurring.accountId` /
`categoryId` / `loanId` / `budgetRuleId` / `creditAccountId`, and
`finance_budget_rules.categoryId` / `budgetId` / `goalId`)

### What changed

| Table insert case | FK remapped |
| --- | --- |
| `finance_loans` | `accountId`, `recurringId`. `counterpartyId` is **NOT** remapped — it references a `users` doc (auth ID), never a client UUID (see "Noticed but not fixed"). |
| `finance_recurring` | `accountId`, `categoryId`, `loanId`, `budgetRuleId`, `creditAccountId` |
| `finance_budget_rules` | `categoryId`, `goalId`, and **`budgetId` — the resolved value is now what is actually persisted.** |

### Why (and the `budgetId` inconsistency fix)

- `finance_loans.accountId` / `finance_recurring.accountId` /
  `finance_recurring.categoryId`: creating an account/category and then a
  loan/recurring on it in the same offline session batches the parent and child;
  the child's FK is the parent's client UUID. Realistic.
- `finance_recurring.loanId` / `budgetRuleId` / `creditAccountId` and
  `finance_loans.recurringId`: no current local flow creates these links in the
  same batch as a fresh parent (the local loan lifecycle omits linked recurring —
  finding #35). The remap is **defensive** (safe pass-through) and covered by a
  regression test.
- **`finance_budget_rules.budgetId`** — the original findings
  (`../findings/01-sync-engine-findings.md:161`) noted the insert case resolved `budgetId`
  through `insertIdMap` for the **authorization lookup** but wrote the
  **original, unresolved** payload. This is now fixed: the patched payload
  carries `budgetId = realBudgetId`, so the persisted doc points at the real
  budget. `categoryId` and `goalId` are also remapped.

### Test

New file `convex/tests/sync.financeLoansRecurringRulesFkRemap.test.ts` (3 tests):

1. **`remaps loan and recurring FKs inserted in the same batch`** — pushes two
   accounts (checking + credit), a category, a recurring (`accountId` /
   `categoryId` / `creditAccountId` = the three UUIDs) and a loan
   (`accountId` + `recurringId` = account/recurring UUIDs). Asserts all accepted
   and every FK equals the real Convex `_id`.
2. **`remaps budget rule categoryId/budgetId/goalId and PERSISTS the resolved
   budgetId`** — pushes a budget, a category, a goal and a budget rule
   referencing all three UUIDs. Asserts the stored rule's `budgetId` /
   `categoryId` / `goalId` equal the real `_id`s and are not the UUIDs.
3. **`rejects a budget rule whose budgetId is not in the batch`** — boundary
   guard (the auth lookup fails on an unresolvable UUID).

Verified tests 1–2 **fail on pre-fix code** and **pass after**.

### Full-suite result after Group C-2

`npm run test`: **1444 passed, 11 failed** (same 11 pre-existing; flake-free
run). No regression.

---

## Group C-3 — Finance goals, splits, notifications & grants (fixes for
`finance_goals.categoryId`, `finance_split_items.transactionId` / `categoryId` /
`savingId`, `finance_notifications.loanId`, `share_grants.resourceId`)

### What changed

| Table insert case | FK remapped |
| --- | --- |
| `finance_goals` | `categoryId` |
| `finance_split_items` | `transactionId`, `categoryId`, `savingId` |
| `finance_notifications` | `loanId` |
| `share_grants` | `resourceId` only — `ownerId` / `granteeId` are auth user IDs and are **NOT** remapped |

### Why

- `finance_split_items.transactionId`: splitting a transaction offline enqueues
  the parent transaction and its split items in one batch
  (`splitRepository.create` enqueues each item with the transaction's local
  UUID). Without remapping the item insert is rejected. `categoryId` / `savingId`
  can reference fresh categories/goals too.
- `finance_goals.categoryId`: creating a category and a goal on it offline
  batches them; the goal's `categoryId` is a client UUID.
- `finance_notifications.loanId`: **no local insert producer** (the
  `loanNotificationRepository` only dismisses/reads; notifications are seeded
  server-side and pulled). The remap is **defensive** and regression-tested.
- **`share_grants.resourceId` is the highest-value fix in this group**: the
  schema declares `resourceId: v.string()` (NOT `v.id(...)`), so a grant for a
  brand-new resource pushed in the same batch as that resource is **silently
  stored with the client UUID** — no rejection, and `getVisibleAccountIds` /
  grant lookups by `resourceId` would never match the real Convex `_id`. Remap
  makes the stored grant point at the real resource. (`accountRepository.create`
  already special-cases batching its account + initial-balance tx; sharing that
  fresh account offline is the exact scenario this fixes.)

### Test

New file `convex/tests/sync.financeSplitsGoalsGrantsFkRemap.test.ts` (4 tests):

1. **`remaps split item and goal FKs inserted in the same batch`** — pushes an
   account, a category, a goal (`categoryId = categoryUuid`), a transaction and
   two split items (one `categoryId = categoryUuid`, one `savingId = goalUuid`).
   Asserts all accepted and all FKs equal the real `_id`s.
2. **`remaps loanId on notifications and resourceId on grants pushed in the same
   batch`** — pushes a loan + notification (`loanId = loanUuid`), and an account
   + grant (`resourceId = accountUuid`). Asserts the notification's `loanId` and
   the grant's `resourceId` equal the real `_id`s, and that the grant's
   `ownerId` / `granteeId` are untouched (auth user IDs).
3. **`rejects a split item whose transactionId is not in the batch`** — boundary
   guard.
4. **`resolves user_preferences.activeBudgetId against a budget inserted in the
   same batch`** — locks in item 15 (below) with a regression test: a budget +
   `user_preferences` insert with `value = budgetUuid` in one batch stores the
   real budget `_id`.

Verified tests 1–2 fail on pre-fix code and all 4 pass after.

### Full-suite result after Group C-3

`npm run test` (two runs): **1448 passed, 11 failed** (flake-free final run;
1459 total, all 13 new tests included). No regression.

---

## Item 15 — `user_preferences.activeBudgetId` (verification, no code change)

The original findings noted this already has limited same-batch remapping via
`insertIdMap` (`convex/sync/index.ts` `user_preferences` case + the batch sort
that forces `user_preferences` to process **last** so every other insert in the
batch has populated `insertIdMap` first). Reviewed the implementation:

- The `activeBudgetId` value is resolved through `insertIdMap` before both the
  insert and update paths, and the pre-sort guarantees the budget insert (if
  present) has already run. This is **complete and correct** for the same-batch
  case.
- No gap found, so no code change was made. Instead, a regression test
  (Group C-3 test 4) was added to lock the behavior in: pushing a budget and a
  `user_preferences` row whose `value` is the budget's client UUID in one batch
  stores the real budget `_id`.

---

## Final Validation

| Check | Result |
| --- | --- |
| `npm run test` (final) | **1448 passed, 11 failed** (1459 total, flake-free run) |
| `npx tsc --noEmit` | 44 errors — identical to baseline, none in touched files |
| `npm run lint` (expo lint + domain boundaries) | pass |
| `npm run check-sync` | pass |
| `npx convex codegen` | pass |

The 11 failures are the exact pre-existing set from `AGENTS.md`
(`finance.dashboardQueries`, `finance.loans`, `LoanDetailScreen`,
`useRecurringStatus`, `dashboardExclusion`, `transactionTime`,
`finance.loanMath`). The **pre-existing rotating flake** in
`convex/tests/sync.getChangesSince.test.ts` (documented in every prior phase)
fired on several full-suite runs (the ±1 `getChangesSince` failure) and passed
5/5 in isolation on every check — same behavior as prior phases, unrelated to
these fixes.

### Per-group suite results (recorded as each change landed)

| Change | Result |
| --- | --- |
| Group A — fitness (4 FKs) | 1436 passed / 11 failed (+ flake → 1437/11 flake-free) |
| Group B — health (4 FKs) | 1439 passed / 11 failed (flake-free) |
| Group C-1 — accounts/categories (3 FKs) | 1440 passed / 11 failed (+ flake → 1441/11 flake-free) |
| Group C-2 — loans/recurring/rules (10 FKs) | 1444 passed / 11 failed (flake-free) |
| Group C-3 — goals/splits/notifications/grants/user_preferences (7 FKs + 1 verification) | 1448 passed / 11 failed (flake-free final) |

## Summary

| table.field | Status | Test result |
| --- | --- | --- |
| `fitness_exercises.routineId` | **done** | 2 regression tests (positive + negative), fail on pre-fix; suite stable |
| `fitness_calendar_assignments.routineId` | **done** | covered by the same positive test; suite stable |
| `fitness_workout_logs.exerciseId` | **done** | covered by the same positive test; suite stable |
| `fitness_exercise_notes.exerciseId` | **done** | covered by the same positive test; suite stable |
| `health_events.trackerId` | **done** | 2 regression tests (positive + negative), fail on pre-fix; suite stable |
| `health_events.parentEventId` | **done** (realistic same-batch via injection→effects flow) | covered by the same positive test; suite stable |
| `health_tracker_items.trackerId` | **done** (defensive — no local producer) | covered by the same positive test; suite stable |
| `health_tracker_items.parentId` | **done** (defensive — no local producer) | covered by the same positive test; suite stable |
| `finance_accounts.parentAccountId` | **done** | 2 regression tests (positive + negative), fail on pre-fix; suite stable |
| `finance_categories.parentId` | **done** | covered by the same positive test; suite stable |
| `finance_categories.parentIds` (array) | **done** (per-element remap) | covered by the same positive test + array-element negative test |
| `finance_loans.accountId` | **done** | 3 regression tests (2 positive + 1 negative), fail on pre-fix; suite stable |
| `finance_loans.recurringId` | **done** (defensive — no current same-batch producer) | covered by the same positive test |
| `finance_loans.counterpartyId` | **no-realistic-case** — references `users` (auth ID), never a client UUID | no code (documented) |
| `finance_recurring.accountId` | **done** | covered by the same positive test |
| `finance_recurring.categoryId` | **done** | covered by the same positive test |
| `finance_recurring.loanId` | **done** (defensive) | covered by the same positive test |
| `finance_recurring.budgetRuleId` | **done** (defensive) | covered by the same positive test |
| `finance_recurring.creditAccountId` | **done** (defensive) | covered by the same positive test |
| `finance_budget_rules.categoryId` | **done** | covered by the same positive test |
| `finance_budget_rules.budgetId` | **done** (resolved value now persisted, fixing the finding's inconsistency) | covered by the same positive test (`budgetId` assert) + negative test |
| `finance_budget_rules.goalId` | **done** | covered by the same positive test |
| `finance_goals.categoryId` | **done** | 4 regression tests in Group C-3 (3 positive/negative + activeBudgetId), fail on pre-fix |
| `finance_split_items.transactionId` | **done** | covered by the same positive test + negative test |
| `finance_split_items.categoryId` | **done** | covered by the same positive test |
| `finance_split_items.savingId` | **done** | covered by the same positive test |
| `finance_notifications.loanId` | **done** (defensive — no local insert producer) | covered by the same positive test |
| `user_preferences.activeBudgetId` | **verified already-correct — no code change** | regression test added (Group C-3 test 4) |
| `share_grants.resourceId` | **done** (only `resourceId`; `ownerId`/`granteeId` untouched) | covered by the same positive test |

Already fixed in Phase 2a (skipped here): `finance_loan_rate_periods.loanId`;
`finance_loan_amortization_events.loanId` / `principalTransactionId` /
`feeTransactionId`. No FK / no remap needed (skipped): `finance_stores`,
`finance_budgets`, `finance_savings`, `fitness_routines`, `fitness_workouts`,
`health_trackers`.

## Noticed but not fixed

Items found during this task that are **out of scope** and left for future work:

1. **Cross-batch client-UUID→server-ID FK mapping (Finding #4).** Every remap
   here (and in Phase 2a) only resolves parents inserted earlier in the *same*
   `applyChanges` batch. If a parent is pushed in an earlier `push()` and a child
   referencing its client UUID is pushed later, the child is rejected (or, for
   `share_grants.resourceId`, silently stored with the UUID). Fixing this needs a
   persistent UUID→Convex `_id` mapping (e.g. a local table updated by
   `insertIdMap`), which remains a larger, explicitly out-of-scope change.

2. **`health_tracker_items` has no local producer.** No repository writes
   `health_tracker_items` and no `enqueueWrite` targets it, so the same-batch
   case cannot currently occur through the app. The remap was added defensively
   (safe pass-through) with a regression test rather than left to silently
   reject a hypothetical client; a future producer that batches items with their
   tracker/parent would be covered by it.

3. **`finance_notifications.loanId` — no local insert producer.** Notifications
   are seeded server-side and pulled; `loanNotificationRepository` only
   dismisses. The remap is defensive. If a future local flow ever creates a
   notification in the same batch as its loan, it will now resolve correctly.

4. **`finance_loans.recurringId` / `finance_recurring.loanId` /
   `finance_recurring.budgetRuleId` — no current same-batch producer.** The
   local loan lifecycle omits linked recurring (original audit #35), so these
   links are only ever created against already-synced parents today. The remaps
   are defensive and safe; when the divergent-lifecycle gap is closed, a fresh
   batch will resolve correctly.

5. **`finance_loans.counterpartyId` and `share_grants.ownerId`/`granteeId` are
   auth user IDs.** They reference `users` docs, which are never client UUIDs
   (no `users` row is ever pushed through `applyChanges`), so no remap is
   possible or needed. They are deliberately left untouched.

6. **Ordering within a batch still matters.** `insertIdMap` is populated as each
   insert in the batch succeeds, so the parent must precede the child in the
   `changes` array (for `user_preferences`, the pre-sort guarantees it). The
   queue enqueues parents first in every flow examined, but nothing enforces this
   across the whole batch — a child that precedes its parent is rejected loudly
   rather than silently corrupted.

7. **`routineRepository.create` still never enqueues its locally-inserted
   exercises** (finding #34). Group A's remap covers the `addExercise` /
   `logSet` / `upsertNote` / `assignRoutine` paths; exercises created inside
   `create()` are never pushed at all and remain invisible to other devices.
   Needs a decision on whether to enqueue them — not this task.

8. **Finding #7 (cursor race), Finding #10 (watermark fan-out for
   grantee-originated writes), and Finding #12 case 2 (sync-applied writes not
   updating Convex-side cycle accumulation)** remain reserved for future phases.
   They surfaced only indirectly (the `sync.getChangesSince` flake is the
   #1/#7 timestamp-derivation hazard, unchanged).

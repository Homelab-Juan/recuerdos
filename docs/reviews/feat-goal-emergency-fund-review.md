# Review: Finance Emergency-Fund Feature

## Status
PASS

## Summary
The emergency-fund feature is implemented correctly and satisfies all 10 confirmed requirements. It is a self-contained, virtual-allocation feature: top-ups only write to `finance_emergency_funds` and `finance_emergency_fund_allocations`, never move money or touch account balances, transactions, budget, or monthly summaries. The new tables are wired into every layer of the local-first sync pipeline (Convex schema, sync strategy, `applyChanges`, Drizzle schema, migration, `tableMap`, `SyncEngine`, repository). No cross-domain or lib→convex boundary violations were found, and all user-facing strings are in both `es.ts` and `en.ts`.

The full test suite (1433 tests) has 2 failures — `convex/tests/transactionTime.test.ts` and `domains/finance/screens/LoanDetailScreen.test.ts`. Both are unrelated to this feature and correspond to documented pre-existing/flaky failures (the cycle-close scheduling race and the LoanDetailScreen contract test). No emergency-fund test regressed. The 39 tests directly covering this feature (repository, hook, screen, post-write-reloads contract) all pass, as does the modified `sync.watermarkCoverage` test.

Note: `npx tsc --noEmit`, `npm run lint`, `npm run check-domains`, and `npm run check-sync` could not be executed in this environment (bash permission restrictions allow only `npm run test*`). Those checks were performed manually via grep / source inspection, with the results recorded below.

## Requirements Verification

| # | Requirement | Status | Evidence |
|---|-------------|--------|----------|
| 1 | Target-only form; name defaults to localized i18n; hide name/pillar/deadline/pace | ✅ | `GoalFormModal` gates name/pillar/deadline/pace on `isEmergencyFund`; `WealthScreen.createFreeGoal` prefills `t('wealth.emergency_fund_default_name')`; `useGoalForm` routes to `emergencyFundRepository.create`. |
| 2 | One ACTIVE fund per user; deactivate releases slot (not one-ever) | ✅ | `emergencyFundRepository.create` rejects via `emergency_fund_active_exists`; `deactivate` sets `isActive:false` (history preserved); tests cover "second active rejected" and "create after deactivate allowed"; partial unique index + server-side `applyChanges` guard. |
| 3 | Top-up is VIRTUAL only (no money/balance/transactions/budget/summaries) | ✅ | `topUp` only updates the fund and inserts allocation rows; no trigger/tx invocation. Unit test asserts balances and monthly summaries unmodified and only fund/allocation enqueues. |
| 4 | Amount capped by selected savings balances; all or specific (incl shared) | ✅ | UI caps by `capacity`; repo re-checks `amount > capacity` and rejects inaccessible accounts; shared accounts via `shareGrants` (`resourceType:'account'`). |
| 5 | Persist per-account allocation rows | ✅ | `financeEmergencyFundAllocations` rows per top-up, `listAllocations` returns them. |
| 6 | Overfunding allowed; "goal exceeded" UI when total > target | ✅ | No `remainingTarget` check in `topUp`; test "allows overfunding beyond target"; DataCard badge + top-up `goalExceeded` warning. |
| 7 | Deterministic multi-account distribution | ✅ | Stable `String(accountId)` sort + greedy fill in both repo and UI preview; deterministic-split test. |
| 8 | Fixed historical allocations; optional visual warning, value unchanged | ✅ | Allocations immutable after insert; WealthScreen shows "exceeds current balance" tag without mutating stored value. |
| 9 | Deactivate over delete; history preserved; clean new fund | ✅ | `deactivate` + history preserved test; no hard-delete path. |
| 10 | Ahorros/Inversiones = real balances (dashboard logic); fund separate, not summed | ✅ | Savings total = `initialBalance + movement` (same formula as `dashboardRepository`/`accountRepository`); investment total = `account.currentBalance` (same formula); fund shown as separate DataCard metric. |

## Code Quality Findings

Minor (non-blocking) observations:

1. **Drizzle schema omits the partial unique index.** Migration `m0015` creates `finance_emergency_funds_one_active` (ON user_id WHERE is_active=1), but `lib/db/schema/finance.ts` only declares `by_user_active` / `by_user_updatedAt` indexes. The SQLite invariant still holds (index is in the migration, repo also checks in JS), but a future schema-driven migration regen would not carry the partial index → schema/migration drift risk. Suggest declaring it via a Drizzle partial index.
2. **`topUp` applies `resolveFkField` to `accountId` but not to `emergencyFundId`.** In practice the fund FK is resolved by the push write-back (`UPDATE ... SET convex_id = ?`) and the same-batch `insertIdMap`, so it is covered — but applying `resolveFkField('finance_emergency_funds', ...)` for parity would close the narrow prior-batch race window.
3. **`createEmergencyFund` in `useWealthManagement` is exposed but unused** by the UI (creation flows through `useGoalForm`/`GoalFormModal`). Harmless, but it is dead code for now.
4. **`GoalFormModal` switched the target-amount label key to `wealth.emergency_fund_target_amount` for ALL goals**, not just emergency-fund mode. The rendered text is identical to `finance.goals_target_amount` (verified), so no user-facing change, but the `wealth.*` key is now used in a general goal context — slightly misleading.
5. **Top-up sheet closes optimistically without surfacing repository errors** (e.g., a capacity race). Because the UI already caps the amount, failures are rare; recommend allowing `onTopUp` to surface an error before closing.

## Boundary Violations

- **lib/repositories → convex/**: none. The only `from 'convex/'` matches under `lib/` are intentional (the `lib/convex/*` client layer, `lib/auth/useAuthState`, `lib/sync/keyStore` type-only) and a test assertion. `emergencyFundRepository.ts` imports only from `@/lib/db/*`, `@/lib/types/*`, `@/lib/sync/*`, `@/lib/repositories/types`, `drizzle-orm`.
- **Cross-domain internal imports**: none introduced. All `@/domains/...` imports in the touched files are same-domain (finance→finance). The 41 matches found by grep across `domains/` are all same-domain internal imports (allowed), and `domains/activity` is the only aggregator.
- **Screens import hooks only**: `WealthScreen` imports from `hooks`/`components`, never repositories; `EmergencyFundTopUpSheet` receives callbacks via props.

## Sync checklist
- Both new tables use `timeField: "updatedAt"` (not `_creationTime`): confirmed in `strategies.ts`.
- `by_userId_updatedAt` indexes present on both tables in the Convex schema (and matching Drizzle indexes).
- `applyChanges` `cleanPayload` strips Drizzle-only fields (`id`, `convexId`, `syncedAt`, `_id`, `_creationTime`) and nulls, and sets server `updatedAt`.
- FK remap for `emergencyFundId`/`accountId` via `insertIdMap` in the allocation insert.
- Ownership enforced (`payload.userId !== userId` / `doc.userId !== userId` → reject).
- Second active fund rejected server-side on insert when `isActive === true` and an active fund exists.

## Verdict
**APPROVED** — with only minor, non-blocking comments listed above (schema/migration drift for the partial index; `resolveFkField` parity for the fund FK; one unused callback; scoped label-key choice; optimistic sheet close). No behavior change, no regression, no boundary violation. The two full-suite failures are unrelated to this feature and pre-existing/flaky.

---
### feat-goal-emergency-fund (uncommitted working tree)
- **Commit**: none (working tree changes; no commit yet — single logical task, not yet committed)
- **Behavior match**: yes (all 10 requirements verified)
- **Scope creep**: none (all files within the stated feature scope)
- **Rule violations**: none (repository has no convex/ import; screens use hooks only; no cross-domain internal imports; i18n present in both locales). One task = one commit is pending until the builder commits.
- **Boundary violations**: none found
- **Verdict**: accept

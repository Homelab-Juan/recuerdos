# perf-11 Finance warming review

Date: 2026-08-29
Verdict: **FAIL — do not stage the warming slice yet**

## Scope reviewed

Reviewed the perf-11 task contract and ADR, the complete current diff for
`FinanceShell.tsx`, all changed finance hooks/tests, the shared runtime
contract used by the warming jobs, and the unrelated dirty Wealth changes.

## Findings

### P1 — changed finance code does not typecheck

`useFinanceScreenData.ts` passes optional job loaders to
`useQueryRuntime<T>`. The fallback functions are inferred as
`Promise<unknown>`, producing three TypeScript errors at the categories, loans,
and recurring snapshots (lines 485, 494, and 503). This blocks a production
build and must be fixed before staging.

### P1 — focused transaction contract tests fail

`domains/finance/hooks/useTransactions.test.ts` still asserts the previous
runtime import and inline key strings. The focused run failed 2 tests in that
file while the other runtime/finance tests passed. The test must be updated to
the exported prewarm-job contract, or the implementation must be adjusted if
the old contract is still intended.

### P1 — dashboard loader is duplicated

`createDashboardPrewarmJob()` defines the dashboard repository loader, but
`useDashboardData()` still defines a second equivalent loader in its own
`useCallback`. This violates the task requirement that warming use the exact
screen key/loader contract and creates drift risk. The hook should consume the
job's key and loader directly, while preserving its `skip` behavior. In
particular, a skipped query must not publish `undefined` into the same cache
entry as a non-skipped query.

### P2 — route-shell comments are stale

`FinanceShell.tsx` now has a shared warm-job registry, but the persistent-tab
comment still says that no shared route-warm registry exists. This is harmless
at runtime but misleading for future maintenance and should be corrected with
the implementation fix.

### P2 — user isolation is convention-based in this slice

Every current Finance warm job has a `user:${userId}:...` key and passes the
same `userId` in runtime options; logout clearing exists in the runtime. That
is sufficient for the current call sites. However, `queryRuntime.prewarm()`
does not enforce that a job key is user-scoped or that the key user matches
`options.userId`. Before expanding the registry, add an explicit runtime test
and preferably a guard so a malformed future job cannot warm data under a
shared key.

## What passed

- `FinanceShell` contract tests: 3 passed.
- Budget, planning, wealth, and shared-runtime tests passed.
- `npm run check-domains`: passed.
- `npm run check-sync`: passed.
- `git diff --check`: passed.
- No hidden adjacent route mounts were found. Previously visited routes retain
  identity; only the visible route mounts on first visit.
- Warm scheduling uses `InteractionManager.runAfterInteractions`, generation
  checks, cleanup cancellation, and `queryRuntime.prewarm(..., { concurrency: 1 })`.
- Secondary routes remain `Slot`-driven and persistent route error-boundary
  wrappers remain in place.

## Validation failures / limitations

The focused command was:

```text
npm run test -- --run lib/queryRuntime.test.ts domains/finance/FinanceShell.test.ts domains/finance/hooks/useBudgetTree.test.ts domains/finance/hooks/useFinanceScreenData.test.ts domains/finance/hooks/useTransactions.test.ts domains/finance/hooks/useWealthManagement.test.ts
```

Result: 21 passed, 2 failed in `useTransactions.test.ts`.

Focused ESLint reported 7 errors, all in changed finance files, consisting of
existing legacy `setState`-in-effect rules in `useFinanceScreenData.ts` and
`useFinanceSharing.ts`; it also reported import-order/duplicate-import
warnings. These errors are not introduced by the prewarm helper alone but keep
the requested lint gate red.

`npx tsc --noEmit` failed with the three new/in-scope `useFinanceScreenData.ts`
errors above plus the repository-wide pre-existing errors documented in the
task ledger.

## Safe-to-stage list after fixes

These files are attributable to the true data-only Finance warming slice, but
the two failing tests, the dashboard loader duplication, and the planning type
errors must be resolved before staging:

- `domains/finance/FinanceShell.tsx`
- `domains/finance/FinanceShell.test.ts`
- `domains/finance/hooks/index.ts`
- `domains/finance/hooks/useBudgetTree.ts`
- `domains/finance/hooks/useBudgetTree.test.ts`
- `domains/finance/hooks/useBudgets.ts`
- `domains/finance/hooks/useDashboardData.ts`
- `domains/finance/hooks/useFinanceScreenData.ts`
- `domains/finance/hooks/useFinanceScreenData.test.ts`
- `domains/finance/hooks/useFinanceSharing.ts`
- `domains/finance/hooks/useTransactions.ts`
- `domains/finance/hooks/useTransactions.test.ts` (currently not dirty, but
  required to repair the failing contract test)

`useWealthManagement.ts` is **not safe to stage as a whole**: its runtime
prewarm changes are mixed with concurrent emergency-fund/account breakdown
feature changes (`availableSavingsAccounts`, `contributeToGoal`, and related
derived/repository behavior). Split that file by owner before staging.

## Unrelated dirty files — exclude from perf-11 staging

- `docs/refactor-state.md`
- `docs/tasks/INDEX.md`
- `domains/finance/components/index.ts`
- `domains/finance/components/transactions/FundsSourceSelector.tsx`
- `domains/finance/hooks/useFundsSource.ts`
- `domains/finance/screens/WealthScreen.tsx`
- `domains/finance/screens/WealthScreen.test.ts`
- `i18n/en.ts`
- `i18n/es.ts`
- `lib/repositories/finance/emergencyFundRepository.ts`
- `lib/repositories/finance/goalRepository.ts`
- `lib/repositories/finance/wealthRepository.ts`
- `docs/tasks/wealth-emergency-fund-account-breakdown.md`
- `domains/finance/components/wealth/EmergencyFundDetailSheet.test.ts`
- `domains/finance/components/wealth/EmergencyFundDetailSheet.tsx`
- `domains/finance/components/wealth/GoalContributionSheet.tsx`
- `domains/finance/components/wealth/emergencyFundAllocations.ts`

The shared `lib/queryRuntime.ts` implementation is not currently uncommitted;
its prewarm behavior was reviewed through the checked-in runtime and tests.

## Required follow-up

1. Fix the three planning loader types and update the transaction contract
   tests.
2. Make `useDashboardData()` consume one exported key/loader contract without
   changing skip semantics.
3. Clean the stale FinanceShell comment and rerun the full focused gate.
4. Split the Wealth hook's warming changes from the concurrent Wealth feature
   before any staging.
5. Re-run focused tests, lint, typecheck, domain boundaries, sync validation,
   and diff check; then obtain a new review.

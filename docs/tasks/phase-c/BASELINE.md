# Phase C Baseline

Measured on the current tree before Phase C implementation work.

- Date: 2026-09-03
- Commit: `e6009f27f0ac78201b82e43c876bd5737fa69e75`
- Worktree note: untracked `lib/finance/reserveLedger.ts` is Scope 2 in-flight. It was not opened, diffed, or included in this baseline documentation.

## TypeScript

Command: `npx tsc --noEmit`

- Result: fail
- Exact count: **61 errors**
- File breakdown:
  - `domains/finance/components/budget/FundingSourcePreferencesModal.tsx`: 3
  - `domains/finance/components/budget/MonthlyFundingView.tsx`: 9
  - `domains/finance/constants/tabRoutes.test.ts`: 1
  - `domains/finance/hooks/useFinanceScreenData.ts`: 3
  - `domains/finance/hooks/useSplitTransaction.ts`: 1
  - `domains/finance/screens/WealthScreen.tsx`: 3
  - `domains/home/HomeScreen.tsx`: 1
  - `lib/ai/drivers/LlamaRnDriver.ts`: 1
  - `lib/repositories/finance/accountRepository.ts`: 4
  - `lib/repositories/finance/billingCycleRepository.ts`: 20
  - `lib/repositories/finance/goalRepository.ts`: 2
  - `lib/repositories/finance/loanAmortization.ts`: 2
  - `lib/repositories/finance/recurringRepository.ts`: 2
  - `lib/repositories/finance/triggers.ts`: 4
  - `lib/repositories/fitness/routineRepository.ts`: 1
  - `lib/repositories/fitness/workoutRepository.ts`: 2
  - `lib/sync/SyncEngine.ts`: 2

The errors are the existing documented set; future scopes should compare the normalized file/code/message set, not only the count.

## Tests

Command: `npm run test`

- Result: fail
- Test files: **179 passed, 8 failed** (187 total)
- Tests: **1,622 passed, 13 failed** (1,635 total)
- Failing files:
  - `convex/tests/transactionTime.test.ts` — `finance_transactions.transactionTime`
  - `domains/finance/screens/LoanDetailScreen.test.ts` — lower grid has exactly 6 stat cards
  - `domains/finance/hooks/postWriteReloads.test.ts` — 2 failures
  - `domains/finance/hooks/transactionInvalidationScopes.test.ts` — 2 failures
  - `domains/finance/hooks/useTransactions.test.ts` — 2 failures
  - `domains/workouts/components/DayStripDatePicker.test.ts` — initial positioning contract
  - `lib/db/schema/syncLogs.schema.test.ts` — 2 failures
  - `shared/ui/components/Skeleton.test.tsx` — 2 failures

The full suite was run once for this artifact. Known run-to-run variation in `sync.getChangesSince` is documented by the Phase C contract; this recorded run had 13 failures.

## Checks

- `npm run lint`: **pass** (exit 0; Expo lint and domain-boundary check)
- `npm run check-domains`: **pass** (exit 0)
- `npm run check-sync`: **pass** (exit 0; no tables with `timeField: _creationTime`)

## Scope 3 start re-measurement (2026-09-03)

Re-measured on the post-Scope-2 tree before Scope 3 implementation; matches the
recorded baseline (0 new tsc errors, failures exactly the documented set).

- TypeScript: **61 errors** — byte-identical set to the recorded breakdown
  (verified via stash: only WealthScreen line numbers shifted +26).
- Tests: **1,643 passed, 13 failed** (1,656 total; 181/8 files) — the same
  documented 13-failure set.
- `npm run lint` / `check-domains` / `check-sync`: all **exit 0**.

## Scope 3 close (2026-09-03)

- TypeScript: **61 errors**, 0 new (same set; +26 line shift in WealthScreen).
- Tests: **1,649 passed, 13 failed** (1,662 total; 182/8 files) — 6 new tests
  (4 `partialDrawdown.test.ts`, 2 screen contract tests); failures exactly the
  documented set (two consecutive full runs).
- `npm run lint` / `check-domains` / `check-sync`: all **exit 0**.
- A1 goldens: `annualProvisioning.test.ts` 10/10 green, untouched.

## Scope 4 close (2026-09-03)

- TypeScript: **61 errors**, 0 new (same set; WealthScreen line numbers shifted by the chip/top-up additions).
- Tests: **1,658 passed, 13 failed** (1,671 total; 183/8 files) — 9 new tests (7 `partialDrawdown.test.ts`, 1 `WealthScreen.test.ts`, 1 new `AnnualProvisioningCard.test.ts`); failures exactly the documented set (the `sync.getChangesSince` rotator passed this run).
- `npm run lint` / `check-domains` / `check-sync`: all **exit 0**.
- A1 goldens: `annualProvisioning.test.ts` 10/10 green, untouched.

## TypeScript remediation (2026-09-03)

- Command: `npx tsc --noEmit`
- Result: **pass** (0 errors)
- The previously recorded 61-error baseline was resolved in the current
  worktree. The historical baseline above is retained for auditability; it no
  longer describes the current TypeScript state.

## Replay integration (2026-09-03)

- TypeScript: **0 errors**.
- Targeted Scope 2-4 suites: **106 passed, 0 failed** across 10 files.
- Full suite: **1,660 passed, 15 failed** (1,675 total; 191 files). The
  documented Phase C baseline is **13 failures** across the original 8-file
  set. The immediate pre-change run also had two separately tracked failures
  in `domains/home/HomeScreen.test.ts` and
  `domains/finance/hooks/useFinanceScreenData.test.ts`; both passed at the
  Scope 4 close commit and therefore are not part of the documented baseline.
  Relative to that immediate pre-change run, the delta is the four new
  replay-integration tests, with no new failures from this task.
- `npm run lint`, `npm run check-domains`, and `npm run check-sync`: all exit 0.
- A1 pure-model goldens: **10/10**; no expectations changed there.

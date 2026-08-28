# Review: Finance startup optimization

## Status
PASS_WITH_COMMENTS

## Summary
The implementation matches the requested startup optimization in the inspected diff. Persistent finance tabs are mount-on-visit, Finance-specific tab consumers opt into active-only rendering, and budget reads are safely coordinated. No blocker or newly introduced boundary violation was found.

## Requirements Verification
- **Mount-on-visit / persistent state:** satisfied. `FinanceShell` tracks visited normalized paths, renders unvisited tabs as `null`, and keeps visited tabs mounted with `display: none` when inactive.
- **WealthScreen untouched:** satisfied. The implementation only references it from the existing persistent-tab list; `WealthScreen.tsx` is not changed.
- **Account status:** satisfied. `hasAccounts` is initially unresolved (`undefined`), becomes `true`/`false` only after a successful account read, and `isResolved` excludes errors. The empty-account state is not shown while unresolved or errored.
- **Overview loading/concurrency:** satisfied by inspection. `ResumenMovimientosScreen` does not add a setup loading gate; `OverviewScreen` remains responsible for its own local loading UI, while the setup-status request starts from the same render. The account request and overview hook therefore start concurrently.
- **Finance-only SwipeableTabs behavior:** satisfied. `activeOnly` is opt-in, retains visited tabs, and default consumers retain adjacent-tab preloading. Finance dashboard and Budget opt in.
- **Zero-width behavior:** preserved for the finance compatibility branch; the active tab is selected from `activeIndex` and is lazily mounted.
- **Budget parallelization:** satisfied. Active budget and categories are fetched with `Promise.all`; rule lookup waits for the budget ID, which is required for correctness. Cancellation still prevents stale state updates.
- **Scope:** changed files are limited to the two Finance tab components/hooks/screens, their focused tests, and `SwipeableTabs` plus its focused test. No prohibited application files were changed.

## Code Quality Findings
- Focused tests passed: **4 files, 34 tests passed** (`FinanceShell.test.ts`, `SwipeableTabs.test.tsx`, `useFinanceOverview.test.ts`, `financeUnifiedBudget.test.ts`).
- Full `npm run test` result: **160 files; 1482 passed, 2 failed; 1484 tests total**. Failures are the documented pre-existing `convex/tests/transactionTime.test.ts` and `domains/finance/screens/LoanDetailScreen.test.ts`; no task-focused failure occurred.
- `git diff --check`: passed.
- Typecheck and domain-boundary checks could not be completed in this environment because the requested shell calls were permission-blocked. The boundary grep inspection found no newly introduced `lib/` → `convex/` or domain → Convex imports in the changed files.
- The focused tests are source-contract tests rather than mounted native/runtime tests; they verify intended structure but not actual tab lifecycle, layout measurement, or gesture behavior.

## Boundary Violations
None introduced by this diff. Existing unrelated Convex imports remain elsewhere in the repository, including legacy Finance code; they are outside this change.

## Verdict
Accept with comments. No blocker found. Recommended follow-up is native/manual verification on iOS and Android (and web if supported): cold entry to Finance, confirm Overview loading and account-empty/error behavior, visit each persistent tab and return to confirm state/display-none persistence, verify Budget tab load and tab swipes, and exercise navigation before and after container width measurement. Also rerun `npx tsc --noEmit` and `npm run check-domains` in an environment where those commands are permitted.

### finance-startup-optimization
- **Commit**: working tree (uncommitted; no implementation commit present)
- **Behavior match**: yes, based on diff inspection and focused/full test results
- **Scope creep**: none found
- **Rule violations**: none found; one uncommitted worktree means no commit sequencing could be verified
- **Boundary violations**: none introduced
- **Verdict**: accept

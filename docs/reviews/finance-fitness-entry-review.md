# Review: Finance mount-sequence and Fitness day-picker fixes

## Status
PASS_WITH_COMMENTS

## Summary
The uncommitted changes are narrowly scoped to Finance persistent-entry/setup handling, the opt-in `SwipeableTabs` compatibility path, and Fitness day-strip initialization. The reviewed behavior matches the requested semantics. No blocker was found. Native/device verification remains outstanding.

## Requirements Verification
- **Persistent Finance tab semantics:** pass. `FinanceShell` still renders the five persistent tab screens once and toggles only their visibility from the normalized URL. Secondary routes remain `Slot`-driven.
- **Finance setup handling:** pass. Setup loading and the no-account empty state were moved into `ResumenMovimientosScreen`; the add-account action still resets the form, opens the modal, and preserves the account modal wiring.
- **OverviewScreen gate preservation:** pass. `OverviewScreen` is rendered only when `hasAccounts` is true; loading/no-account content is shown otherwise.
- **SwipeableTabs opt-in isolation:** pass. `financeCompatibility` defaults to false, so existing callers retain the pre-existing zero-width placeholder behavior. Only Finance opts in. The compatibility branch mounts the initial tab while the first layout is measured, then normal carousel behavior takes over.
- **DayStripDatePicker initial positioning:** pass. `initialScrollIndex={Math.max(0, todayIndex - 2)}` positions the first viewport around today, while the existing initialization effect retains the visible-index and non-animated positioning logic.
- **DayStripDatePicker prepend behavior:** pass with test-coverage caveat. The initial viewability callback is ignored until initialization, preventing an unwanted prepend caused by the initial scroll. Subsequent viewability at index <= 2 still calls the prepend path, which adjusts the visible index and restores the scroll offset after prepending.
- **Scope/prohibited files:** pass. Changed files are limited to the two Finance implementation/test paths, the Finance summary screen, `SwipeableTabs`, and the new day-picker contract test. No Convex/generated/build/deployment files were changed.

## Code Quality Findings
- No blocking defects found.
- The new tests are source-contract tests (3 Finance assertions and 2 DayStrip assertions), not mounted native runtime tests. They verify the intended source structure but cannot prove actual FlatList timing or native pager layout behavior.
- Minor formatting noise remains in `SwipeableTabs.tsx` around the `contentContainerStyle` and `width` lines (extra indentation); this is non-functional.

## Boundary Violations
- No new boundary violation was introduced by the changed implementation files.
- Repository-wide grep still finds pre-existing architecture exceptions/violations, including `lib/repositories/finance/dashboardRepository.ts` importing `Id` through `@/lib/convex/queries` and legacy domain imports from `@/lib/convex/*`/`@/convex/_generated/*`. These are outside this change and were not modified.
- The dedicated `npm run check-domains` command was attempted but blocked by the environment tool permission policy, so its executable result is unavailable.

## Validation
- **Focused tests:** PASS — 3 files, 22/22 tests (`FinanceShell.test.ts`, `DayStripDatePicker.test.ts`, `SwipeableTabs.test.tsx`).
- **Full `npm run test` (run once):** FAIL — 160 files, 1481 passed / 2 failed tests out of 1483. Failures were the documented pre-existing `convex/tests/transactionTime.test.ts` and `domains/finance/screens/LoanDetailScreen.test.ts`; no reviewed-file failure occurred.
- **`git diff --check`:** PASS.
- **Git state:** worktree changes are uncommitted; no commit hash is available. Exactly five tracked files are modified and one intended new test file is untracked.
- **Manual native verification:** still required. Test on iOS/Android (and preferably web) for Finance entry while setup status is loading/no accounts, tab switching/back/deep-link persistence, and Fitness initial today positioning plus repeated prepend at the left edge.

## Verdict
- Overall assessment: acceptable; no blocker.
- Required changes: none for automated review.
- Recommended: perform native/device smoke verification and consider runtime component coverage when the project has suitable native test infrastructure.

### finance-fitness-entry
- **Commit**: none (uncommitted worktree)
- **Behavior match:** yes
- **Scope creep:** none
- **Rule violations:** none; commit sequencing cannot be verified because the work is uncommitted and no task file was present for this ad hoc fix
- **Boundary violations:** none introduced
- **Verdict:** accept

# Refactor state

Last updated: 2026-08-27
Baseline test result (before any task): 3 failed files / 5 failed tests (pre-existing) at commit `6ced676`

## Pre-existing failures (not regressions)
- `convex/tests/transactionTime.test.ts` — 1 failure (closePendingCycle edge case)
- `domains/finance/screens/LoanDetailScreen.test.ts` — 1 failure (stat card count assertion)
- `domains/finance/hooks/useRecurringStatus.test.ts` — 3 failures (missing useRecurringStatus import in source)
- `convex/tests/sync.getChangesSince.test.ts` — 1 failure (timestamp expectation)

## Priority 3 — extract math utilities out of convex/
- [x] p3-01-move-budgetmath — done (`74e8d14`)
- [x] p3-02-fix-loanform-imports — done (`385bedf`)

## Priority 1 — sync/index.ts split (strangler fig)
- [x] p1-01-extract-fkremap — done (`e54ce32`)
- [x] p1-02-extract-watermarks — done (no-op: watermark.ts already extracted)
- [x] p1-03-extract-grants — done (`39a8d21`)
- [x] p1-04-extract-strategies — done (`e4767c0`)
- [x] p1-05-extract-applychanges — done (`41db4a5`)
- [x] p1-06-extract-getchanges — done (`3884d37`)
- [x] p1-07-delete-dead-code — done (`1d4bac3`)

## Priority 2 — FinanceTransactionEditorModal split
- [x] p2-01-extract-receipt-section — done (`b06e846`)
- [x] p2-02-extract-account-picker — done (`PENDING_COMMIT`)
- [ ] p2-03-extract-category-picker — pending
- [ ] p2-04-extract-form-fields — pending

## Priority 4 — loanRepository split
- [ ] p4-01-split-loan-crud — pending
- [ ] p4-02-extract-amortization — pending
- [ ] p4-03-extract-rate-review — pending

## Risk mitigation
- [ ] risk-01-eslint-rule-lib-convex — pending
- [ ] risk-02-usecachedquery-deadline-doc — pending
- [x] risk-03-loanrepository-tests — done (`017864a`)
- [ ] risk-04-budgetengine-tests — pending

## Blockers / open questions
(none yet)

## Deviations from plan
- p3-01: Task spec Step 2 showed `@/lib/finance/budgetMath` for the re-export shim, but the Convex bundler doesn't resolve `@/` aliases outside `convex/`. Fixed to use relative path `../../lib/finance/budgetMath` instead.
- p3-02: `dayDiff` in `shared/utils/dateUtils.ts` uses local-noon date anchoring (`dayKey + 'T12:00:00'`) while the original in `convex/shared/dateUtils.ts` uses UTC midnight. Both produce identical results for integer day-counting because the timezone offset cancels when both inputs share the same anchor.
- risk-03: The 4 new CRUD tests are shallow (name-only update, no cascade verification, no list test). The review flagged this as acceptable given existing `loanLifecycleDelete.test.ts` coverage, but notes the gap for P4 split work.
- p1-02: Task was a no-op. The watermark logic (`bumpWatermark`, `watch` query) already lives in `convex/sync/watermark.ts`. The remaining references in `index.ts` are one-line call-site wiring that cannot be meaningfully extracted.
- p1-04: `scripts/check-sync-strategy-creationtime.sh` reads from both `strategies.ts` (TABLE_SYNC_STRATEGY extraction) and `index.ts` (switch/case parsing). Initially updated to read only from `strategies.ts` which broke Phase 2 of the script; fixed in review to read from both files.
- p1-05: The scheduler failure was independently reproduced as nondeterministic and accepted as the documented convex-test scheduler flake; p1-05 is committed as `41db4a5`.
- p1-06: The `convex/tests/sync.getChangesSince.test.ts` timestamp expectation failure was confirmed pre-existing and is unrelated to the extraction; p1-06 is committed as `3884d37`.
- p1-07: No-op cleanup. `index.ts` was already a clean 8-line barrel, so no application source changes were needed.
- p2-02: The initial field-order regression from extracting `AccountPickerSection` (moving to-account before category/store) was corrected before commit. Review also noted a minor pre-existing edge case in optimistic transfer filtering.

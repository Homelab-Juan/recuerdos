# Review: risk-01 — ESLint rule for `lib/` → `convex/` imports

## Status

PASS

## Findings

- The rule exists at `eslint-rules/no-lib-convex-import.js` and follows the
  existing local ESLint-rule pattern.
- It reports `ImportDeclaration`, `ExportNamedDeclaration`, and
  `ExportAllDeclaration` sources beginning with `convex/` or `@/convex/`.
- The rule is enabled as an error for `lib/**/*.{ts,tsx}` in `eslint.config.js`.
- Exemptions are intentional infrastructure boundaries: `lib/convex/**`,
  `lib/auth/**`, and `lib/sync/**` are excluded because those adapters are
  allowed to depend on Convex. All other `lib/` code, including repositories,
  is checked.

## Verification

`npm run lint` completed successfully. Expo lint and the domain-boundary check
both passed; the latter reported no cross-domain violations. No environment
block occurred.

## Verdict

Accept. The rule is wired into ESLint, enforces the intended import boundary,
and the project lint command passes.

### risk-02-usecachedquery-deadline-doc
- **Commit**: uncommitted (working-tree documentation)
- **Behavior match**: yes (documentation-only task; exact inventory re-run produced 27 matches)
- **Scope creep**: none in the task artifacts; no source code changes were made
- **Rule violations**: none
- **Boundary violations**: none
- **Verdict**: accept

# Review: risk-02 — Document remaining `useCachedQuery` calls with deadline

## Status

PASS_WITH_COMMENTS

## Summary

`docs/tasks/usecachedquery-remaining.md` exists and contains 27 inventory rows. The exact
command from the task was re-run and returned 27 matches, with file paths and line
numbers matching the document. The document explicitly separates invocations from
imports, comments/references, and shared infrastructure implementation.

## Requirements Verification

- **Inventory completeness**: PASS — the exact filtered command returned 27 matches,
  and the document contains 27 corresponding rows.
- **Required columns**: PASS — every row includes file, line, category, complexity,
  and target deadline; match type is also recorded.
- **Categorization**: PASS — social calls are marked unmigrated; share-modal calls
  are marked as needing the friends list; comments, `useViewer`, and the shared
  hook implementation are distinguished under Other.
- **Exact line references**: PASS — documented line numbers correspond to the
  command output, including multiline invocation starts.
- **Source-code scope**: PASS — no source files were modified by this task.

## Code Quality Findings

- The inventory is clear and adds useful match-type labeling beyond the minimum
  requested table.
- The two comment/reference rows correctly have no migration deadline (`N/A —
  documentation only`), rather than treating them as runtime calls.

## Boundary Violations

- None found for this documentation task.

## Blockers

- No task-specific blocker. `npm run test` was re-run once, but the suite currently
  reports 3 failed files / 5 failed tests in unrelated `useRecurringStatus`
  expectations. Those failures are outside this documentation change and do not
  invalidate the inventory verification.

## Verdict

Accept. The requested tracking document is complete and accurately reflects the
27-match exact inventory.

### risk-04-budgetengine-tests
- **Commit**: uncommitted (working-tree change; task remains pending)
- **Behavior match**: partial — the added tests cover the requested engine paths, but one valid regression test fails because `buildPillarBubbleView` renders an inactive shared rule.
- **Scope creep**: none in the task change; only `lib/repositories/finance/budgetEngine.test.ts` was modified for the implementation. Existing unrelated working-tree documentation changes are present but are not attributable to this task.
- **Rule violations**: task is not committed, as required after failed verification; no strangler-fig issue applies.
- **Boundary violations**: none in the changed test; no new `lib/` → `convex/` or domain-internal boundary violation attributable to this task.
- **Verdict**: flag-for-human

# Review: risk-04 — Add tests for budget engine modules

## Status
FAIL

## Summary
The test additions satisfy the coverage intent and exceed the minimum of 10 new cases, but verification fails on a newly added regression test. The failure is in production code: `buildPillarBubbleView` deduplicates shared rules but does not filter inactive shared rules before `processRule`. The task must remain uncommitted/pending until this is resolved and the tests pass.

## Requirements Verification
- **Tests for requested paths**: PASS — new cases cover `planMonthlyContribution`, `buildTreeForMonth`, and `buildPillarBubbleView`.
- **At least 10 new test cases**: PASS — 12 new `it` cases were added in the diff.
- **Targeted repository tests**: PASS — `budgetEngineRepository.test.ts`: 19 passed.
- **Targeted engine tests**: FAIL — `budgetEngine.test.ts`: 17 passed, 1 failed (18 total).
- **Tests pass**: FAIL — the inactive shared-rule regression fails.

## Code Quality Findings
- The failed expectation is valid. An inactive budget rule must not produce a rendered row; this is also consistent with `loadSharedBudgetData`, which filters shared rules with `isActive = true` at the repository boundary.
- The implementation defect is at `budgetEngine.ts` lines 725–727: every `sharedRulesToRender` entry is passed to `processRule`, while the corresponding shared goal realization and shared-parent paths explicitly check `isActive`.
- The failing result is concrete: the test expected zero rows and received one row for the inactive shared rule. This is a production behavior defect exposed by the new test, not an invalid test assumption.
- No application or test files were changed during this review.

## Boundary Violations
None attributable to this task. The changed test imports only from the local `budgetEngine` module. Existing unrelated Convex adapter/type imports elsewhere in the repository were not introduced by this task.

## Verdict
Flag for human / return to implementation. Do not commit the current task change as complete. The production code needs to exclude inactive shared rules (or otherwise establish an equivalent invariant), then the targeted tests and full suite should be re-run. The task remains pending and uncommitted.

### risk-04-budgetengine-tests (final review)
- **Commit**: uncommitted (working-tree change; no task commit present)
- **Behavior match**: yes for the verified production fix; targeted engine and repository tests pass (37/37). The 13 new test cases meaningfully cover the three requested computation paths and include the inactive shared-rule regression.
- **Scope creep**: none attributable to this task; changes are limited to `lib/repositories/finance/budgetEngine.test.ts` and the one-line `budgetEngine.ts` fix. Other working-tree docs/untracked review files predate or are outside this task.
- **Rule violations**: no strangler-fig concern. Task remains uncommitted. Full suite has 5 documented pre-existing failures in 3 files, matching the established baseline; no task-related failure was observed.
- **Boundary violations**: none attributable to the changed files. No repository/domain internal imports or new `lib/` → `convex/` imports found in the task changes.
- **Verdict**: accept

# Review: risk-04 — Final budget engine test review

## Status

PASS_WITH_COMMENTS

## Summary

The added tests exceed the minimum requirement and exercise `planMonthlyContribution`, `buildTreeForMonth`, and `buildPillarBubbleView`, including a valid regression for inactive shared rules. The narrowly scoped production guard filters inactive shared rules before rendering and the targeted tests pass.

## Requirements Verification

- **Requested paths**: PASS — all three named engine functions have new behavioral cases.
- **Minimum coverage**: PASS — 13 new test cases are present, exceeding the required 10.
- **Production fix**: PASS — `if (!rule.isActive) continue` is minimal and correct; shared-rule rendering, category fallback, and downstream realization paths consume the filtered collection.
- **Targeted tests**: PASS — 37/37 tests passed across both budget engine test files.
- **Full test baseline**: PASS_WITH_COMMENTS — 1374 passed and 5 failed across 3 files; failures are the documented pre-existing `useRecurringStatus` source-contract failures. No new budget-engine failure occurred.
- **Diff/scope**: PASS — task diff is limited to the test file and one production line; `git diff --check` passes.

## Code Quality Findings

- Tests are direct, deterministic unit tests and assert meaningful outputs rather than only source structure.
- The shared inactive-rule test guards the exact production regression fixed here.
- Existing test naming/helpers make the added cases readable. No required changes identified.

## Boundary Violations

None attributable to this task. The changed files do not introduce Convex imports or cross-domain internal imports.

## Verdict

Accept. The requested test coverage and minimal production fix are verified. The only full-suite failures are the established unrelated baseline failures.

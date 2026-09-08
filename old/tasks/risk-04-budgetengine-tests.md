# Task: risk-04 — Add tests for budgetEngineRepository

## Status
pending

## Scope
Add unit tests for `lib/repositories/finance/budgetEngineRepository.ts` and `lib/repositories/finance/budgetEngine.ts`. These are the highest-complexity computation modules with the thinnest test coverage relative to their size.

## Preconditions
- None (can run anytime)

## Steps
1. Read `budgetEngineRepository.ts` and `budgetEngine.ts` to identify key functions.
2. Check existing test coverage in `lib/repositories/finance/budgetEngineRepository.test.ts` and `lib/repositories/finance/budgetEngine.test.ts`.
3. Add tests for untested paths:
   - `buildTreeForMonth` — tree construction with various rule configurations
   - `buildPillarBubbleView` — pillar view aggregation
   - `planMonthlyContribution` — goal pacing calculations
4. Run tests.

## Verification
- New test cases exist for the identified untested paths
- Tests pass

## Done when
- At least 10 new test cases cover previously untested budget engine paths
- Tests pass

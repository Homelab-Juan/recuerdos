# Task 28 — Transfer allocation: `useTransferAllocation`

## Hook

- `useTransferAllocation` (`domains/finance/hooks/useTransferAllocation.ts`
  — 235 lines)

## Current Convex dependencies

- `api["finance/financeGoals"].listGoalsWithProgress(...)` — reads goals
  with computed progress from Convex
- `api["finance/budgetRules"].listGoalRulesForUser(...)` — reads budget
  rules linked to goals

## Drizzle tables available

- `finance_goals` — exists
- `finance_budget_rules` — exists

## Plan

1. **Extend `goalRepository.ts`** with:
   - `listWithProgress(userId, scope?, pillar?)`: read goals + compute
     progress (currentValue/targetAmount) in JS

2. **Extend `budgetRuleRepository.ts`** with:
   - `listGoalRulesForUser(userId, pillar?)`: filter rules where
     `ruleType === 'goal'` and linked to a goal

3. **Rewrite `useTransferAllocation`** — replace the two
   `useCachedQuery` calls with local repo reads. The state management
   (percentage lines, sign toggling, distributeEvenly, toAllocations)
   is pure client-side JS and stays unchanged.

## Complexity

Low. The hook is mostly client-side state machine. The data reads are
simple list queries with JS-level progress computation.

## Dependencies

- Depends on goals + budget rules repos already existing (they do)
- None on other migration tasks

# Task 16 — Create budget + budget rules repositories

## Goal
Create `lib/repositories/finance/budgetRepository.ts` for budgets and `budgetRuleRepository.ts` for budget rules.

## Context
- Budgets are containers: a budget has a name and contains many budget rules
- Budget rules link categories to pillars with amounts/frequencies
- Drizzle tables `financeBudgets` and `financeBudgetRules` exist after Task 12
- Study `accountRepository.ts` for the CRUD pattern
- The active budget is stored in sync_meta as a preference — use a `sync_meta` key `activeBudgetId`

## Steps

**Step 1:** Create `lib/repositories/finance/budgetRepository.ts`:

Methods:
- `list(userId)` — non-deleted budgets
- `getById(id: BudgetId)` — single budget
- `create(data)` — insert, enqueue
- `update(id: BudgetId, patch)` — patch, enqueue
- `softDelete(id: BudgetId)` — set isDeleted, enqueue
- `getActive(userId)` — returns active budget by reading `activeBudgetId` from sync_meta
- `setActive(userId, budgetId: BudgetId)` — stores budgetId in sync_meta

**Step 2:** Create `lib/repositories/finance/budgetRuleRepository.ts`:

Methods:
- `listByBudget(budgetId: BudgetId)` — rules for a budget
- `listByUser(userId)` — all rules for a user
- `listByPillar(userId, pillar)` — rules filtered by pillar
- `getById(id: BudgetRuleId)` — single rule
- `create(data)` — insert, enqueue
- `update(id: BudgetRuleId, patch)` — patch, enqueue
- `softDelete(id: BudgetRuleId)` — set isDeleted, enqueue

**Step 3:** Update `lib/repositories/index.ts`

## Files to create
- `lib/repositories/finance/budgetRepository.ts`
- `lib/repositories/finance/budgetRuleRepository.ts`

## Files to modify
- `lib/repositories/index.ts`

## Acceptance criteria
- `npx tsc --noEmit` passes
- Budget CRUD writes to SQLite + sync_queue
- Active budget state persists in sync_meta

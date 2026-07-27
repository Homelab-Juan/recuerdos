# Task 17 — Create goal + saving repositories

## Goal
Create `lib/repositories/finance/goalRepository.ts` and `savingRepository.ts`.

## Context
- Goals (finance_goals) are the modern replacement for savings (finance_savings is legacy)
- Both tables exist in Convex and will exist in Drizzle after Task 12
- Study `convex/finance/financeGoals.ts` and `convex/finance/savings.ts` for the CRUD patterns

## Steps

**Step 1:** Create `lib/repositories/finance/goalRepository.ts`:

Methods:
- `list(userId, opts?)` — goals, optionally filtered by active/pillar
- `getById(id: GoalId)` — single goal
- `create(data)` — insert, enqueue
- `update(id: GoalId, patch)` — patch, enqueue
- `softDelete(id: GoalId)` — set isDeleted, enqueue

**Step 2:** Create `lib/repositories/finance/savingRepository.ts`:

Methods:
- `list(userId)` — non-deleted savings
- `getById(id: SavingId)` — single saving
- `create(data)` — insert, enqueue
- `update(id: SavingId, patch)` — patch, enqueue
- `softDelete(id: SavingId)` — set isDeleted, enqueue

**Step 3:** Update `lib/repositories/index.ts`

## Files to create
- `lib/repositories/finance/goalRepository.ts`
- `lib/repositories/finance/savingRepository.ts`

## Files to modify
- `lib/repositories/index.ts`

## Acceptance criteria
- `npx tsc --noEmit` passes

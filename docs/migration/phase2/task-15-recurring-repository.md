# Task 15 — Create recurring repository

## Goal
Create `lib/repositories/finance/recurringRepository.ts`.

## Context
- `financeRecurring` Drizzle table exists (expanded in Task 12)
- Recurring has frequency-based scheduling: daily, weekly, semiMonthly, monthly, intervalMonths, yearly, intervalYears
- Study `accountRepository.ts` for the CRUD pattern

## Steps

**Step 1:** Create `lib/repositories/finance/recurringRepository.ts`:

Methods:
- `list(userId)` — non-deleted recurring entries
- `getById(id: RecurringId)` — single entry
- `create(data)` — generate UUID, insert, enqueue
- `update(id: RecurringId, patch)` — patch, enqueue
- `softDelete(id: RecurringId)` — set isDeleted + updatedAt, enqueue
- `listUpcoming(userId, fromDayKey, toDayKey)` — filter active recurring entries by dayOfMonth, frequency, and date range

**Step 2:** Update `lib/repositories/index.ts`

## Files to create
- `lib/repositories/finance/recurringRepository.ts`

## Files to modify
- `lib/repositories/index.ts`

## Acceptance criteria
- `npx tsc --noEmit` passes
- All mutations call `enqueueWrite`

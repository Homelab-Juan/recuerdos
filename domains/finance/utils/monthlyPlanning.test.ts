import { describe, expect, it } from 'vitest';
import { buildMonthlyPlanningModel, calculateSuggestedTransfers, getEffectiveRecurringDayKeys, isLoanCoveredByRecurring } from './monthlyPlanning';

const account = (id: string, balance: number) => [{ id, name: id, currentBalance: balance }];
const expense = (id: string, amount: number, accountId?: string, dayKeys: string[] = ['2026-08-15']) => ({ id, source: 'recurring' as const, kind: 'expense' as const, amount, label: id, accountId, dayKeys });

describe('buildMonthlyPlanningModel', () => {
  it('calculates required and transfer amounts from current balance', () => {
    const model = buildMonthlyPlanningModel('2026-08', [expense('zero', 100, 'a'), expense('low', 100, 'b'), expense('enough', 100, 'c'), expense('negative', 100, 'd')], [
      ...account('a', 0), ...account('b', 25), ...account('c', 150), ...account('d', -25),
    ]);
    expect(model.byAccount.a.transferNeeded).toBe(100);
    expect(model.byAccount.b.transferNeeded).toBe(75);
    expect(model.byAccount.c.transferNeeded).toBe(0);
    expect(model.byAccount.d.transferNeeded).toBe(125);
    expect(model.totals.monthlyRequired).toBe(400);
  });

  it('keeps unallocated costs and ignores income/transfers', () => {
    const model = buildMonthlyPlanningModel('2026-08', [{ ...expense('unassigned', 12.345), source: 'budgetRule' as const }, { id: 'income', source: 'recurring', kind: 'income', amount: 500, label: 'salary', accountId: 'a', dayKeys: ['2026-08-01'] }, { id: 'transfer', source: 'recurring', kind: 'transfer', amount: 10, label: 'transfer', accountId: 'a', dayKeys: ['2026-08-01'] }], account('a', 0));
    expect(model.unallocated.monthlyRequired).toBe(12.35);
    expect(model.totals.monthlyRequired).toBe(12.35);
    expect(model.datedItems).toHaveLength(3);
  });

  it('deduplicates identical occurrences but preserves separate occurrences', () => {
    const model = buildMonthlyPlanningModel('2026-08', [expense('bill', 20, 'a', ['2026-08-15', '2026-08-15', '2026-08-20'])], account('a', 0));
    expect(model.datedItems).toHaveLength(2);
    expect(model.byAccount.a.monthlyRequired).toBe(40);
  });

  it('does not create an undated item for a source with no occurrence', () => {
    const model = buildMonthlyPlanningModel('2026-08', [expense('yearly-january', 80, 'a', [])], account('a', 0));
    expect(model.datedItems).toHaveLength(0);
    expect(model.undatedItems).toHaveLength(0);
    expect(model.totals.monthlyRequired).toBe(0);
  });

  it('covers both loan relationship directions', () => {
    expect(isLoanCoveredByRecurring({ id: 'loan-1', recurringId: 'rec-1' }, [{ id: 'rec-1' }])).toBe(true);
    expect(isLoanCoveredByRecurring({ id: 'loan-1' }, [{ id: 'rec-1', loanId: 'loan-1' }])).toBe(true);
    expect(isLoanCoveredByRecurring({ id: 'loan-1', recurringId: 'convex-rec-1' }, [{ id: 'local-rec-1', convexId: 'convex-rec-1' }])).toBe(true);
    expect(isLoanCoveredByRecurring({ id: 'loan-1' }, [{ id: 'rec-2', loanId: 'loan-2' }])).toBe(false);
  });

  it('keeps a next-business-day occurrence crossing into the selected month', () => {
    const dayKeys = getEffectiveRecurringDayKeys('2026-11', 'next', (year, month) => (
      year === 2026 && month === 10 ? [31] : []
    ));
    expect(dayKeys).toEqual(['2026-11-02']);
  });

  it('routes credit card obligations to linked parent account and sets credit card transfer needed to 0', () => {
    const model = buildMonthlyPlanningModel('2026-08', [
      expense('bill-checking', 255.05, 'checking'),
      expense('subscription-credit', 50, 'credit-card'),
    ], [
      { id: 'checking', name: 'Prueba', currentBalance: 476.25, type: 'checking' },
      { id: 'credit-card', name: 'Credito', currentBalance: -500, type: 'credit', parentAccountId: 'checking' },
    ]);

    // Credit card itself needs 0 direct transfer
    expect(model.byAccount['credit-card'].isCredit).toBe(true);
    expect(model.byAccount['credit-card'].creditDebt).toBe(500);
    expect(model.byAccount['credit-card'].monthlyRequired).toBe(50);
    expect(model.byAccount['credit-card'].transferNeeded).toBe(0);
    expect(model.byAccount['credit-card'].parentAccountName).toBe('Prueba');

    // Checking account absorbs credit card debt (500) + credit card monthly required (50) + checking required (255.05) = 805.05 total needed
    // Minus checking balance (476.25) = 328.80 transfer needed
    expect(model.byAccount.checking.monthlyRequired).toBe(805.05);
    expect(model.byAccount.checking.childCreditObligation).toBe(550);
    expect(model.byAccount.checking.transferNeeded).toBe(328.8);
    expect(model.totals.monthlyRequired).toBe(805.05);
    expect(model.totals.transferNeeded).toBe(328.8);
  });

  it('keeps a previous-business-day occurrence crossing into the selected month', () => {
    const dayKeys = getEffectiveRecurringDayKeys('2026-07', 'previous', (year, month) => (
      year === 2026 && month === 8 ? [1] : []
    ));
    expect(dayKeys).toEqual(['2026-07-31']);
  });
});

describe('calculateSuggestedTransfers', () => {
  it('suggests transfer from surplus checking account to deficit account', () => {
    const model = buildMonthlyPlanningModel('2026-08', [
      expense('bill', 500, 'checking-1'),
    ], [
      { id: 'checking-1', name: 'Prueba', currentBalance: 200, type: 'checking' },
      { id: 'checking-2', name: 'Test', currentBalance: 6000, type: 'checking' },
      { id: 'savings-1', name: 'Ahorros', currentBalance: 400, type: 'savings' },
    ]);

    const transfers = calculateSuggestedTransfers(model);
    expect(transfers).toEqual([
      {
        fromAccountId: 'checking-2',
        fromAccountName: 'Test',
        fromAccountType: 'checking',
        toAccountId: 'checking-1',
        toAccountName: 'Prueba',
        amount: 300,
      },
    ]);
  });

  it('respects category priority (e.g. savings before checking when configured)', () => {
    const model = buildMonthlyPlanningModel('2026-08', [
      expense('bill', 500, 'checking-1'),
    ], [
      { id: 'checking-1', name: 'Prueba', currentBalance: 200, type: 'checking' },
      { id: 'checking-2', name: 'Test', currentBalance: 6000, type: 'checking' },
      { id: 'savings-1', name: 'Ahorros', currentBalance: 400, type: 'savings' },
    ]);

    const transfers = calculateSuggestedTransfers(model, {
      categoryOrder: ['savings', 'checking', 'investment'],
    });

    expect(transfers).toEqual([
      {
        fromAccountId: 'savings-1',
        fromAccountName: 'Ahorros',
        fromAccountType: 'savings',
        toAccountId: 'checking-1',
        toAccountName: 'Prueba',
        amount: 300,
      },
    ]);
  });

  it('splits funding across multiple accounts when first account surplus is insufficient', () => {
    const model = buildMonthlyPlanningModel('2026-08', [
      expense('bill', 500, 'checking-1'),
    ], [
      { id: 'checking-1', name: 'Prueba', currentBalance: 200, type: 'checking' },
      { id: 'checking-2', name: 'Small Checking', currentBalance: 100, type: 'checking' },
      { id: 'savings-1', name: 'Ahorros', currentBalance: 500, type: 'savings' },
    ]);

    const transfers = calculateSuggestedTransfers(model);
    expect(transfers).toEqual([
      {
        fromAccountId: 'checking-2',
        fromAccountName: 'Small Checking',
        fromAccountType: 'checking',
        toAccountId: 'checking-1',
        toAccountName: 'Prueba',
        amount: 100,
      },
      {
        fromAccountId: 'savings-1',
        fromAccountName: 'Ahorros',
        fromAccountType: 'savings',
        toAccountId: 'checking-1',
        toAccountName: 'Prueba',
        amount: 200,
      },
    ]);
  });

  it('skips disabled accounts', () => {
    const model = buildMonthlyPlanningModel('2026-08', [
      expense('bill', 500, 'checking-1'),
    ], [
      { id: 'checking-1', name: 'Prueba', currentBalance: 200, type: 'checking' },
      { id: 'checking-2', name: 'Test', currentBalance: 6000, type: 'checking' },
      { id: 'savings-1', name: 'Ahorros', currentBalance: 400, type: 'savings' },
    ]);

    const transfers = calculateSuggestedTransfers(model, {
      disabledAccountIds: ['checking-2'],
    });

    expect(transfers).toEqual([
      {
        fromAccountId: 'savings-1',
        fromAccountName: 'Ahorros',
        fromAccountType: 'savings',
        toAccountId: 'checking-1',
        toAccountName: 'Prueba',
        amount: 300,
      },
    ]);
  });
});

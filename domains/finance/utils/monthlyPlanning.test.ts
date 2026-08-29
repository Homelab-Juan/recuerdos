import { describe, expect, it } from 'vitest';
import { buildMonthlyPlanningModel, getEffectiveRecurringDayKeys, isLoanCoveredByRecurring } from './monthlyPlanning';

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

  it('keeps a previous-business-day occurrence crossing into the selected month', () => {
    const dayKeys = getEffectiveRecurringDayKeys('2026-07', 'previous', (year, month) => (
      year === 2026 && month === 8 ? [1] : []
    ));
    expect(dayKeys).toEqual(['2026-07-31']);
  });
});

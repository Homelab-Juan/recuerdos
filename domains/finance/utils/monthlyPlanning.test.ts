import { describe, expect, it } from 'vitest';
import { buildMonthlyPlanningModel } from './monthlyPlanning';

const account = (id: string, balance: number) => [{ id, name: id, currentBalance: balance }];
const expense = (id: string, amount: number, accountId?: string, dayKeys?: string[]) => ({ id, source: 'recurring' as const, kind: 'expense' as const, amount, label: id, accountId, dayKeys });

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
    const model = buildMonthlyPlanningModel('2026-08', [expense('unassigned', 12.345), { id: 'income', source: 'recurring', kind: 'income', amount: 500, label: 'salary', accountId: 'a' }, { id: 'transfer', source: 'recurring', kind: 'transfer', amount: 10, label: 'transfer', accountId: 'a' }], account('a', 0));
    expect(model.unallocated.monthlyRequired).toBe(12.35);
    expect(model.totals.monthlyRequired).toBe(12.35);
    expect(model.datedItems).toHaveLength(0);
  });

  it('deduplicates identical occurrences but preserves separate occurrences', () => {
    const model = buildMonthlyPlanningModel('2026-08', [expense('bill', 20, 'a', ['2026-08-15', '2026-08-15', '2026-08-20'])], account('a', 0));
    expect(model.datedItems).toHaveLength(2);
    expect(model.byAccount.a.monthlyRequired).toBe(40);
  });
});

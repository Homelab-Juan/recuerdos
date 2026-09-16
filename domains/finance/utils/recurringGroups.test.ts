import { describe, expect, it } from 'vitest';
import {
  groupRecurringItems,
  normalizeRecurringToMonthly,
  type GroupablePlanningItem,
} from './recurringGroups';

function recurring(
  overrides: Partial<GroupablePlanningItem['recurring']> & { name: string },
  nextOccurrence = new Date('2026-09-01'),
): GroupablePlanningItem {
  return {
    type: 'recurring',
    nextOccurrence,
    isShared: false,
    recurring: {
      kind: 'expense',
      amount: 950,
      frequency: 'monthly',
      accountId: 'acc-1',
      ...overrides,
    },
  };
}

describe('normalizeRecurringToMonthly', () => {
  it('normalizes every frequency to a monthly figure', () => {
    expect(normalizeRecurringToMonthly({ frequency: 'monthly', amount: 950 })).toBe(950);
    expect(normalizeRecurringToMonthly({ frequency: 'daily', amount: 10 })).toBe(300);
    expect(normalizeRecurringToMonthly({ frequency: 'weekly', amount: 120 })).toBe(520);
    expect(normalizeRecurringToMonthly({ frequency: 'semiMonthly', amount: 100 })).toBe(200);
    expect(normalizeRecurringToMonthly({ frequency: 'intervalMonths', amount: 600, interval: 3 })).toBe(200);
    expect(normalizeRecurringToMonthly({ frequency: 'yearly', amount: 1200 })).toBe(100);
    expect(normalizeRecurringToMonthly({ frequency: 'intervalYears', amount: 2400, interval: 2 })).toBe(100);
    expect(normalizeRecurringToMonthly({ frequency: 'manual', amount: 42 })).toBe(42);
  });
});

describe('groupRecurringItems (DA2 mobile summary, proposal §6.5)', () => {
    it('collapses repeated rows for the same rule into one entity with a count', () => {
    const items = [
      recurring({ name: 'Nómina', kind: 'income', amount: 3100 }),
      recurring({ name: 'Nómina', kind: 'income', amount: 3100 }),
      recurring({ name: 'Nómina', kind: 'income', amount: 3100 }),
      recurring({ name: 'Alquiler', amount: 950 }),
    ];
    const groups = groupRecurringItems(items);
    expect(groups).toHaveLength(2);
    expect(groups[0]).toMatchObject({ name: 'Nómina', count: 3, monthlyAmount: 3100 });
    expect(groups[0]!.members).toHaveLength(3);
    expect(groups[1]).toMatchObject({ name: 'Alquiler', count: 1, monthlyAmount: 950 });
  });

  it('keeps rules apart when name, amount, kind, frequency, or account differ', () => {
    const items = [
      recurring({ name: 'Alquiler' }),
      recurring({ name: 'Alquiler', amount: 1000 }),
      recurring({ name: 'Alquiler', accountId: 'acc-2' }),
      recurring({ name: 'Alquiler', frequency: 'yearly' }),
    ];
    expect(groupRecurringItems(items)).toHaveLength(4);
  });

  it('skips loan items and orders groups by earliest occurrence', () => {
    const loan: GroupablePlanningItem = {
      type: 'loan',
      nextOccurrence: new Date('2026-09-05'),
      isShared: false,
    };
    const items = [
      recurring({ name: 'B', amount: 10 }, new Date('2026-09-20')),
      loan,
      recurring({ name: 'A', amount: 20 }, new Date('2026-09-02')),
    ];
    const groups = groupRecurringItems(items);
    expect(groups.map((group) => group.name)).toEqual(['A', 'B']);
  });

  it('returns an empty list when nothing is plannable', () => {
    expect(groupRecurringItems([])).toEqual([]);
  });
});

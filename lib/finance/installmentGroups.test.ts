import { describe, expect, it } from 'vitest';
import { countdown, dueWithinWeek, fromRecurringSplit, groupRemaining, groupTotal, nextDueInstallment, quotaForGroup, validateRecurringSplit } from './installmentGroups';
import type { Recurring } from '@/lib/types/finance';

type TestRecurring = Recurring & { id?: string }

const recurring = (overrides: Partial<TestRecurring>): TestRecurring => ({
  userId: 'user' as Recurring['userId'], accountId: 'account' as Recurring['accountId'], categoryId: 'category' as Recurring['categoryId'],
  name: 'IBI', amount: 200.79, kind: 'expense', frequency: 'yearly', dayOfMonth: 1, monthOfYear: 7,
  hour: 0, isActive: false, createdAt: 0, updatedAt: 0, ...overrides,
});

describe('installment groups', () => {
  it('normalizes dated split children in due order and preserves amounts', () => {
    const parent = recurring({ amount: 200.79 });
    const children = [
      recurring({ amount: 73.97, isActive: true, monthOfYear: 10, parentRecurringId: 'parent' as Recurring['parentRecurringId'], installmentPercent: 36.84 }),
      recurring({ amount: 126.82, isActive: true, monthOfYear: 7, parentRecurringId: 'parent' as Recurring['parentRecurringId'], installmentPercent: 63.16 }),
    ];
    const group = fromRecurringSplit(parent, children, [], new Date('2026-01-01T00:00:00Z'));
    expect(group.installments.map((item) => [item.dueDayKey, item.amount])).toEqual([
      ['2026-07-01', 126.82], ['2026-10-01', 73.97],
    ]);
    expect(groupRemaining(group, new Date('2026-06-01T00:00:00Z'))).toBe(200.79);
    expect(nextDueInstallment(group, new Date('2026-08-01T00:00:00Z'))?.amount).toBe(73.97);
    expect(groupTotal(group)).toBe(200.79);
    expect(countdown(group, new Date('2026-06-01T00:00:00Z'))).toMatchObject({ number: 1, count: 2, monthsLeft: 1 });
    expect(dueWithinWeek(group, new Date('2026-06-25T00:00:00Z'))).toHaveLength(1);
  });

  it('validates the parent inactive convention and percentage math', () => {
    const parent = recurring({ id: 'parent', amount: 200.79 });
    const children = [
      recurring({ amount: 126.82, isActive: true, parentRecurringId: 'parent' as Recurring['parentRecurringId'], installmentPercent: 63.16 }),
      recurring({ amount: 73.97, isActive: true, parentRecurringId: 'parent' as Recurring['parentRecurringId'], installmentPercent: 36.84 }),
    ];
    expect(() => validateRecurringSplit(parent, children)).not.toThrow();
    expect(() => validateRecurringSplit({ ...parent, isActive: true }, children)).toThrow('parent_inactive_required');
  });

  it.each([
    ['percent_total', [{ installmentPercent: 60, amount: 120.47 }, { installmentPercent: 30, amount: 60.24 }]],
    ['amount_mismatch', [{ installmentPercent: 63.16, amount: 120 }, { installmentPercent: 36.84, amount: 73.97 }]],
  ])('rejects %s split edge cases', (error, values) => {
    const parent = recurring({ id: 'parent', amount: 200.79 });
    const children = values.map((value) => recurring({ ...value, isActive: true, parentRecurringId: 'parent' as Recurring['parentRecurringId'] }));
    expect(() => validateRecurringSplit(parent, children)).toThrow(error);
  });

  it('rejects ownership, self-reference, and nested split relationships', () => {
    const parent = recurring({ id: 'parent', amount: 100 });
    const valid = { amount: 100, isActive: true, parentRecurringId: 'parent' as Recurring['parentRecurringId'], installmentPercent: 100 };
    expect(() => validateRecurringSplit(parent, [recurring({ ...valid, userId: 'other' as Recurring['userId'] })])).toThrow('ownership');
    expect(() => validateRecurringSplit(parent, [recurring({ ...valid, id: 'parent' })])).toThrow('self_reference');
    expect(() => validateRecurringSplit({ ...parent, parentRecurringId: 'other' as Recurring['parentRecurringId'] }, [recurring(valid)])).toThrow('single_level');
  });

  it('delegates annual group quotas and rejects non-provisioned groups', () => {
    const parent = recurring({ id: 'parent', amount: 100, isActive: true });
    const child = recurring({ id: 'child', amount: 100, isActive: true, monthOfYear: 7, parentRecurringId: 'parent' as Recurring['parentRecurringId'], installmentPercent: 100 });
    const group = fromRecurringSplit(parent, [child], [], new Date('2026-01-01T00:00:00Z'));
    expect(quotaForGroup(group, { obligation: { recurring: parent, children: [child] }, today: new Date('2026-01-01T00:00:00Z') }, new Date('2026-01-01T00:00:00Z'))).toBeGreaterThan(0);
    expect(() => quotaForGroup({ ...group, kind: 'loan' }, { obligation: { recurring: parent, children: [child] }, today: new Date() }, new Date())).toThrow('not_applicable');
  });
});

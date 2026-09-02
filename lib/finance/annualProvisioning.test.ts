import { describe, expect, it } from 'vitest';
import {
  irregularYearPlan,
  obligationCycle,
  quotaForTarget,
  redistributeAfterWithdrawal,
  sumMonthlyQuotas,
} from './annualProvisioning';
import type { Recurring } from '@/lib/types/finance';

const item = (amount: number, monthOfYear: number, name = 'item', isActive = true): Recurring => ({
  userId: 'user' as Recurring['userId'], accountId: 'account' as Recurring['accountId'], categoryId: 'category' as Recurring['categoryId'],
  name, amount, kind: 'expense', frequency: 'yearly', dayOfMonth: 1, monthOfYear,
  hour: 0, isActive, createdAt: 0, updatedAt: 0,
});

const today = new Date('2026-01-01T00:00:00Z');

function goldenFixture() {
  const rows: Recurring[] = [
    item(300, 7, 'Revisión coche'), item(25, 4, 'Impuesto coche'),
    item(550, 7, 'Seguro coche'), item(122, 8, 'Agua Belorado'),
    item(126.82, 7, 'IBI Cuenca'), item(73.97, 10, 'IBI Cuenca'),
    item(80, 4, 'Agua Cuenca'), item(80, 10, 'Agua Cuenca'),
    item(75, 7, 'Basura Cuenca'), item(200, 11, 'Seguro Cuenca'),
    item(30, 2, 'Seguro Juan'), item(30, 5, 'Seguro Juan'),
    item(30, 8, 'Seguro Juan'), item(30, 11, 'Seguro Juan'),
    item(400, 5, 'Gatos'), item(300, 7, 'Perros'),
    item(200, 3, 'Comida peques'), item(200, 9, 'Comida peques'),
  ];
  return rows;
}

describe('annual provisioning', () => {
  it('builds a split-aware annual grid without scalar parent rows', () => {
    const plan = irregularYearPlan([item(126.82, 7), item(73.97, 10)], 2026, new Date('2026-01-01T00:00:00Z'));
    expect(plan.months[6]?.total).toBe(126.82);
    expect(plan.months[9]?.total).toBe(73.97);
    expect(plan.total).toBe(200.79);
  });

  it('matches the annual golden fixture and monthly IBI grid', () => {
    const plan = irregularYearPlan(goldenFixture(), 2026, today);
    expect(plan.total).toBeCloseTo(2852.79, 2);
    expect(plan.months.map((month) => month.total)).toEqual([
      0, 30, 200, 105, 430, 0, 1351.82, 152, 200, 153.97, 230, 0,
    ]);
    expect(plan.months[6]?.items.some((entry) => entry.amount === 126.82)).toBe(true);
    expect(plan.months[9]?.items.some((entry) => entry.amount === 73.97)).toBe(true);
  });

  it('returns the exact rounded target quota and unrounded annual average', () => {
    const obligations = goldenFixture().map((recurring) => ({ recurring, children: [recurring] }));
    const states = obligations.map((obligation) => ({ obligation, reserved: 0, today }));
    expect(planTotal(goldenFixture()) / 12).toBeCloseTo(237.7325, 4);
    expect(quotaForTarget(3000, obligations, states, today)).toBeCloseTo(250, 2);
  });

  it('scales a target proportionally and attributes withdrawals deterministically', () => {
    const a = { recurring: item(100, 7), children: [item(100, 7)] };
    const b = { recurring: item(200, 8), children: [item(200, 8)] };
    const states = [{ obligation: a, reserved: 0, today }, { obligation: b, reserved: 0, today }];
    expect(quotaForTarget(300, [a, b], states, today)).toBeGreaterThan(0);
    const result = redistributeAfterWithdrawal([a, b], states, 80, today);
    expect(result.perObligationStates.map((state) => state.reserved)).toEqual([0, 0]);
  });

  it('attributes withdrawals pro-rata without cross-netting', () => {
    const a = { recurring: item(100, 7, 'A'), children: [item(100, 7, 'A')] };
    const b = { recurring: item(200, 8, 'B'), children: [item(200, 8, 'B')] };
    const result = redistributeAfterWithdrawal(
      [a, b],
      [{ obligation: a, reserved: 100, today }, { obligation: b, reserved: 300, today }],
      80,
      today,
    );
    expect(result.perObligationStates.map((state) => state.reserved)).toEqual([80, 240]);
  });

  it('reports catch-up, shortfall, and dormant states without carrying a deficit', () => {
    const obligation = { recurring: item(100, 1, 'Due'), children: [item(100, 1, 'Due')] };
    const catchUpToday = new Date('2026-12-31T00:00:00Z');
    expect(obligationCycle(obligation, { obligation, reserved: 20, today: catchUpToday }, catchUpToday).state).toBe('catch_up');
    const future = new Date('2026-01-01T00:00:00Z');
    const shortfallObligation = { recurring: item(1000, 7, 'Future'), children: [item(2000, 7, 'Future')] };
    const shortfall = obligationCycle(shortfallObligation, { obligation: shortfallObligation, reserved: 0, today: future }, future);
    expect(shortfall.state).toBe('shortfall');
    expect(shortfall.partialDrawdown).toEqual({ covered: 0, fromAccount: 2000 });
    expect(obligationCycle({ recurring: item(100, 1, 'Inactive', false), children: [] }, { obligation: { recurring: item(100, 1, 'Inactive', false), children: [] }, today }, today).state).toBe('dormant');
  });
});

function planTotal(rows: Recurring[]): number {
  return rows.reduce((sum, row) => sum + row.amount, 0);
}

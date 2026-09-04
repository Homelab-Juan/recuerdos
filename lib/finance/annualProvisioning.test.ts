import { describe, expect, it } from 'vitest';
import {
  irregularYearPlan,
  obligationCycle,
  quotaForObligation,
  quotaForTarget,
  redistributeAfterWithdrawal,
  reservePaceForTarget,
  sumMonthlyQuotas,
  wasResetByDrawdown,
  type Obligation,
} from './annualProvisioning';
import { replayReserved, type ReserveLedgerLine } from './reserveLedger';
import { monthsBetween } from './goalPace';
import { nextOccurrenceForRecurring } from '@/domains/finance/utils/recurrenceTiming';
import type { Recurring } from '@/lib/types/finance';

const item = (amount: number, monthOfYear: number, name = 'item', isActive = true): Recurring => ({
  userId: 'user' as Recurring['userId'], accountId: 'account' as Recurring['accountId'], categoryId: 'category' as Recurring['categoryId'],
  name, amount, kind: 'expense', frequency: 'yearly', dayOfMonth: 1, monthOfYear,
  hour: 0, isActive, createdAt: 0, updatedAt: 0,
});

const today = new Date('2026-01-01T00:00:00Z');

function dayKey(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function parseDayKey(key: string): Date {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}

function nextDueDate(obligation: Obligation, ref: Date): Date {
  let best: Date | null = null;
  for (const row of obligation.children) {
    if (!row.isActive) continue;
    const date = nextOccurrenceForRecurring(row, ref);
    if (!best || date.getTime() < best.getTime()) best = date;
  }
  return best!;
}

function goldenFixture(): Recurring[] {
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

function goldenSplitFixture(): Obligation[] {
  const flat: Recurring[] = [
    item(300, 7, 'Revisión coche'), item(25, 4, 'Impuesto coche'),
    item(550, 7, 'Seguro coche'), item(122, 8, 'Agua Belorado'),
    item(80, 4, 'Agua Cuenca'), item(80, 10, 'Agua Cuenca'),
    item(75, 7, 'Basura Cuenca'), item(200, 11, 'Seguro Cuenca'),
    item(30, 2, 'Seguro Juan'), item(30, 5, 'Seguro Juan'),
    item(30, 8, 'Seguro Juan'), item(30, 11, 'Seguro Juan'),
    item(400, 5, 'Gatos'), item(300, 7, 'Perros'),
    item(200, 3, 'Comida peques'), item(200, 9, 'Comida peques'),
  ];
  const parent = item(200.79, 7, 'IBI Cuenca', false);
  const july: Recurring = { ...item(126.82, 7, 'IBI July'), parentRecurringId: 'ibi' as Recurring['parentRecurringId'], installmentPercent: 63.16 };
  const october: Recurring = { ...item(73.97, 10, 'IBI October'), parentRecurringId: 'ibi' as Recurring['parentRecurringId'], installmentPercent: 36.84 };
  return [
    ...flat.map((recurring) => ({ recurring, children: [recurring] })),
    { recurring: parent, children: [july, october] },
  ];
}

function fundedGoldenGroups() {
  return goldenSplitFixture().map((obligation, index) => {
    const parentId = `parent-${index}`;
    const parent = { ...obligation.recurring, id: parentId };
    const children = obligation.children.map((child, childIndex) => ({
      ...child,
      id: `${parentId}-child-${childIndex}`,
    }));
    return { parent, children };
  });
}

function fullyDrawnLines(groups: ReturnType<typeof fundedGoldenGroups>): ReserveLedgerLine[] {
  return groups.flatMap((group) => group.children.map((child, index) => ({
    amount: -child.amount,
    purpose: 'provisioning_drawdown',
    reserveId: 'provisioning',
    recurringId: child.id,
    createdAt: new Date(2025, (child.monthOfYear ?? 1) - 1, child.dayOfMonth ?? 1).getTime() + index,
  })));
}

describe('annual provisioning', () => {
  it('builds a split-aware annual grid without scalar parent rows', () => {
    const plan = irregularYearPlan([item(200.79, 7, 'IBI Cuenca', false), item(126.82, 7, 'IBI July'), item(73.97, 10, 'IBI October')], 2026, new Date('2026-01-01T00:00:00Z'));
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

  it('keeps the inactive-parent split out of the dormant state with a real quota', () => {
    const split = goldenSplitFixture().find((obligation) => obligation.recurring.isActive === false)!;
    expect(quotaForObligation(split, { obligation: split, reserved: 0, today }, today)).toBeGreaterThan(0);
    expect(quotaForObligation(split, { obligation: split, reserved: 0, today }, today)).toBeCloseTo(200.79 / 6, 2);
    expect(obligationCycle(split, { obligation: split, reserved: 0, today }, today).state).not.toBe('dormant');
  });

  it('treats a split whose children are all inactive as dormant', () => {
    const parent = item(200.79, 7, 'IBI Cuenca', false);
    const children = [
      { ...item(126.82, 7, 'IBI July', false), parentRecurringId: 'ibi' as Recurring['parentRecurringId'] },
      { ...item(73.97, 10, 'IBI October', false), parentRecurringId: 'ibi' as Recurring['parentRecurringId'] },
    ];
    const obligation = { recurring: parent, children };
    expect(quotaForObligation(obligation, { obligation, reserved: 0, today }, today)).toBe(0);
    expect(obligationCycle(obligation, { obligation, reserved: 0, today }, today).state).toBe('dormant');
  });

  it('produces the real 237.7325 cycle-average hero from the split-aware golden fixture', () => {
    const obligations = goldenSplitFixture();
    const samples = Array.from({ length: 12 }, (_, index) => new Date(Date.UTC(2026, index, 1)));
    const heroes = samples.map((sample) => {
      const states = obligations.map((obligation) => {
        const due = nextDueDate(obligation, sample);
        const cycleStartKey = dayKey(new Date(due.getFullYear() - 1, due.getMonth(), due.getDate()));
        const monthsElapsed = monthsBetween(parseDayKey(cycleStartKey), sample);
        return { obligation, reserved: (obligation.recurring.amount * monthsElapsed) / 12, today: sample };
      });
      return sumMonthlyQuotas(obligations, states, sample);
    });
    for (const hero of heroes) expect(hero).toBeCloseTo(237.7325, 4);
    expect(heroes.reduce((sum, hero) => sum + hero, 0) / heroes.length).toBeCloseTo(237.7325, 4);
  });

  it('returns the exact rounded target quota and unrounded annual average', () => {
    const obligations = goldenSplitFixture();
    const states = obligations.map((obligation) => ({ obligation, reserved: 0, today }));
    expect(quotaForTarget(3000, obligations, states, today)).toBeCloseTo(250, 2);
    expect(quotaForTarget(2852.79, obligations, states, today)).toBeCloseTo(237.7325, 4);
  });

  it('sources the reserve card pace from the hero quota for the default target and from the rounded target otherwise', () => {
    const obligations = goldenSplitFixture();
    const states = obligations.map((obligation) => ({ obligation, reserved: 0, today }));
    const planTotal = 2852.79;
    // Steady state: the golden 2852.79 / 12 equals the 237.7325 hero, so the
    // default-target pace renders the golden number from the hero source.
    expect(reservePaceForTarget(planTotal, planTotal, 237.7325, obligations, states, today)).toBeCloseTo(237.7325, 4);
    // A user-rounded target keeps the quotaForTarget path (3000 -> 250.00).
    expect(reservePaceForTarget(3000, planTotal, 237.7325, obligations, states, today)).toBeCloseTo(250, 2);
    // Catch-up state: the hero diverges from plan total / 12. The reserve card
    // must show the hero (what A1's planning card shows), not the old
    // quotaForTarget path — that is the number that would have rendered
    // before the unification.
    const catchUpHero = 260;
    const legacyPath = quotaForTarget(planTotal, obligations, states, today);
    expect(legacyPath).toBeCloseTo(237.7325, 4);
    const pace = reservePaceForTarget(planTotal, planTotal, catchUpHero, obligations, states, today);
    expect(pace).toBe(catchUpHero);
    expect(pace).not.toBeCloseTo(legacyPath, 4);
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

  it('resets a fully drawn funded reserve to flat pace after the due date', () => {
    const groups = fundedGoldenGroups();
    const obligations = groups.map(({ parent, children }) => ({ recurring: parent, children }));
    const lines = fullyDrawnLines(groups);
    const replay = replayReserved(
      { id: 'provisioning', kind: 'provisioning', totalAllocated: 2852.79 },
      [{ amount: 2852.79, createdAt: 100 }],
      lines,
      obligations,
      new Date('2026-01-02T00:00:00Z'),
    );
    expect(replay.reserved['parent-0']).toBeCloseTo(0, 4);
    const states = obligations.map((obligation) => ({
      obligation,
      reserved: replay.reserved[obligation.recurring.id!] ?? 0,
      today: new Date('2026-01-02T00:00:00Z'),
      ledgerLines: lines,
    }));
    expect(quotaForObligation(obligations[0]!, states[0]!, states[0]!.today)).toBeCloseTo(300 / 12, 4);
    expect(sumMonthlyQuotas(obligations, states, states[0]!.today)).toBeCloseTo(237.7325, 4);
  });

  it('does not carry an unrecovered shortfall into the next cycle pace', () => {
    const group = fundedGoldenGroups()[0]!;
    const obligations = [{ recurring: group.parent, children: group.children }];
    const drawdown = -50;
    const lines: ReserveLedgerLine[] = [{
      amount: drawdown,
      purpose: 'provisioning_drawdown',
      reserveId: 'provisioning',
      recurringId: group.children[0]!.id,
      createdAt: new Date('2026-07-01T00:00:00Z').getTime(),
    }];
    const replay = replayReserved(
      { id: 'provisioning', kind: 'provisioning', totalAllocated: 50 },
      [{ amount: 50, createdAt: 100 }],
      lines,
      obligations,
      new Date('2026-07-02T00:00:00Z'),
    );
    const state = {
      obligation: obligations[0]!,
      reserved: replay.reserved[group.parent.id],
      today: new Date('2026-07-02T00:00:00Z'),
      ledgerLines: lines,
    };
    expect(obligationCycle(obligations[0]!, state, state.today).plannedMonthly).toBeCloseTo(300 / 12, 4);
  });

  it('recognizes only a matching due-date drawdown as a cycle reset signal', () => {
    const obligation = { recurring: { ...item(100, 7), id: 'parent' }, children: [{ ...item(100, 7), id: 'child' }] };
    const due = new Date('2026-07-01T00:00:00Z');
    const line: ReserveLedgerLine = { amount: -100, purpose: 'provisioning_drawdown', recurringId: 'child', createdAt: due.getTime() };
    expect(wasResetByDrawdown(obligation, [line], due)).toBe(true);
    expect(wasResetByDrawdown(obligation, [{ ...line, createdAt: new Date('2026-07-03T00:00:00Z').getTime() }], due)).toBe(true);
    expect(wasResetByDrawdown(obligation, [{ ...line, createdAt: new Date('2026-07-28T00:00:00Z').getTime() }], due)).toBe(true);
    expect(wasResetByDrawdown(obligation, [], due)).toBe(false);
    expect(wasResetByDrawdown(obligation, [{ ...line, createdAt: new Date('2026-06-30T00:00:00Z').getTime() }], due)).toBe(false);
    expect(wasResetByDrawdown(obligation, [{ ...line, createdAt: new Date('2026-08-01T00:00:00Z').getTime() }], due)).toBe(false);
    expect(wasResetByDrawdown(obligation, [{ ...line, recurringId: 'other' }], due)).toBe(false);
  });

  it('keeps an unfunded obligation on normal pace after a lapsed due date', () => {
    const obligation = { recurring: item(100, 7), children: [item(100, 7)] };
    const lapsed = new Date('2026-08-02T00:00:00Z');
    const state = { obligation, reserved: 0, today: lapsed, ledgerLines: [] };
    expect(quotaForObligation(obligation, state, lapsed)).toBeCloseTo(100 / 10, 4);
  });
});

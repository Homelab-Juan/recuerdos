// Regression gate for scripts/generate-realistic-data.ts.
//
// The generator's write path needs `expo-sqlite`, which cannot load in the
// edge-runtime test env, so these tests cover the pure planner
// (`buildRealisticPlan`) and the exported natural-key contract that the writer
// dedupes on. End-to-end idempotency is verified in the app instead: running
// `?seed=realistic` twice must not move any count.
import { describe, expect, it } from 'vitest';
import type { HealthEventData } from '@/lib/types/health';
import type { RealisticPlan, PlannedTransaction } from './generate-realistic-data';
import {
  buildRealisticPlan,
  clearRealisticData,
  DEFAULT_WINDOW_DAYS,
  eventNaturalKey,
  generateRealisticData,
  REALISTIC_EVENT_SOURCE,
  REALISTIC_NAMESPACE,
  REALISTIC_WORKOUT_PREFIX,
  transactionNaturalKey,
} from './generate-realistic-data';

// Fixed reference instant: the plan must not depend on the wall clock.
const NOW = new Date('2026-09-28T12:00:00.000Z');
const plan = buildRealisticPlan({ now: NOW });
const expenses = plan.transactions.filter((tx) => tx.kind === 'expense');
const weekday = (dayKey: string): number => new Date(`${dayKey}T00:00:00.000Z`).getUTCDay();

describe('determinism', () => {
  it('produces byte-identical output for the same `now` and seed', () => {
    const second = buildRealisticPlan({ now: NOW });
    expect(JSON.stringify(second)).toBe(JSON.stringify(plan));
  });

  it('does not depend on the wall clock within the same UTC day', () => {
    const laterSameDay = buildRealisticPlan({ now: new Date('2026-09-28T23:59:59.000Z') });
    expect(laterSameDay.to).toBe(plan.to);
    expect(laterSameDay.from).toBe(plan.from);
    expect(laterSameDay.transactions).toHaveLength(plan.transactions.length);
  });

  it('shifts the whole window when `now` moves', () => {
    const nextDay = buildRealisticPlan({ now: new Date('2026-09-29T12:00:00.000Z') });
    expect(nextDay.to).toBe('2026-09-29');
    expect(nextDay.transactions.every((tx) => tx.dayKey >= nextDay.from)).toBe(true);
  });

  it('never uses Math.random', () => {
    const source = buildRealisticPlan.toString();
    expect(source).not.toContain('Math.random');
  });
});

describe('window coverage', () => {
  it('spans the trailing 120 days and ends on `now`', () => {
    expect(plan.windowDays).toBe(DEFAULT_WINDOW_DAYS);
    expect(plan.to).toBe('2026-09-28');
    expect(plan.from).toBe('2026-06-01');
    expect(expenses.every((tx) => tx.dayKey >= plan.from && tx.dayKey <= plan.to)).toBe(true);
  });

  it('is dense enough that day-by-day and week-by-week views both have data', () => {
    const days = new Set(expenses.map((tx) => tx.dayKey));
    expect(days.size).toBeGreaterThan(plan.windowDays * 0.9);
    const weeks = new Set(expenses.map((tx) => tx.dayKey.slice(0, 7) + tx.dayKey.slice(8, 10)));
    expect(weeks.size).toBeGreaterThan(16);
  });

  it('weighs recent days more densely than the far edge', () => {
    const total = (from: number, to: number): number =>
      expenses
        .filter((tx) => {
          const daysAgo = Math.round(
            (Date.parse(`${plan.to}T00:00:00.000Z`) - Date.parse(`${tx.dayKey}T00:00:00.000Z`)) /
              86_400_000,
          );
          return daysAgo >= from && daysAgo <= to;
        })
        .length;
    const last30 = total(0, 30);
    const first30 = total(plan.windowDays - 30, plan.windowDays - 1);
    expect(last30).toBeGreaterThan(first30);
  });
});

describe('finance shapes', () => {
  it('pays the salary exactly once per month, always on the 28th', () => {
    const salaries = plan.transactions.filter((tx) => tx.kind === 'income' && tx.categoryKey === 'Nómina');
    const byMonth = new Map<string, string[]>();
    for (const tx of salaries) {
      const key = tx.dayKey.slice(0, 7);
      byMonth.set(key, [...(byMonth.get(key) ?? []), tx.dayKey]);
    }
    expect(byMonth.size).toBeGreaterThanOrEqual(4);
    for (const [, days] of byMonth) {
      expect(days).toHaveLength(1);
      expect(days[0].endsWith('-28')).toBe(true);
    }
  });

  it('books rent on the 1st of every month as the dominant expense', () => {
    const rent = plan.transactions.filter((tx) => tx.categoryKey === 'Alquiler');
    const months = new Set(rent.map((tx) => tx.dayKey.slice(0, 7)));
    expect(months.size).toBeGreaterThanOrEqual(4);
    for (const tx of rent) expect(tx.dayKey.endsWith('-01')).toBe(true);
    const byCategory = new Map<string, number>();
    for (const tx of expenses) {
      byCategory.set(tx.categoryKey!, (byCategory.get(tx.categoryKey!) ?? 0) + tx.amount);
    }
    const housing = (byCategory.get('Alquiler') ?? 0) + (byCategory.get('Luz y gas') ?? 0) + (byCategory.get('Agua') ?? 0) + (byCategory.get('Fibra y móvil') ?? 0);
    const food = (byCategory.get('Supermercado') ?? 0) + (byCategory.get('Restaurantes') ?? 0) + (byCategory.get('Cafés') ?? 0);
    expect(housing).toBeGreaterThan(food);
  });

  it('keeps every amount at EUR 2-decimal precision', () => {
    for (const tx of plan.transactions) {
      expect(Math.round(tx.amount * 100)).toBeCloseTo(tx.amount * 100, 6);
      expect(tx.amount).toBeGreaterThan(0);
    }
  });

  it('leaves income above expenses in every month except the deliberate breach', () => {
    const months = new Map<string, { income: number; expense: number }>();
    for (const tx of plan.transactions) {
      const key = tx.dayKey.slice(0, 7);
      const bucket = months.get(key) ?? { income: 0, expense: 0 };
      if (tx.kind === 'income') bucket.income += tx.amount;
      if (tx.kind === 'expense') bucket.expense += tx.amount;
      months.set(key, bucket);
    }
    // The current month is partial (the window ends on `now`), so it is not a
    // fair test of a month's balance.
    const complete = [...months.entries()].filter(
      ([key, v]) => v.income > 0 && key !== plan.to.slice(0, 7),
    );
    expect(complete.length).toBeGreaterThanOrEqual(3);
    expect(complete.map(([key]) => key)).toContain(plan.breachMonthKey);
    for (const [key, bucket] of complete) {
      if (key === plan.breachMonthKey) {
        expect(bucket.expense, `breach month ${key}`).toBeGreaterThan(bucket.income);
        continue;
      }
      expect(bucket.income, `month ${key}`).toBeGreaterThan(bucket.expense);
    }
  });

  it('gives the budget-breach month a visibly higher discretionary spend', () => {
    const breach = plan.transactions.filter(
      (tx) => tx.kind === 'expense' && tx.dayKey.slice(0, 7) === plan.breachMonthKey,
    );
    expect(breach.length).toBeGreaterThan(0);
    // The three one-offs are the tell-tale large purchases.
    const big = breach.filter((tx) => tx.amount > 180);
    expect(big.length).toBeGreaterThanOrEqual(2);
  });

  it('populates transactionTime for a meaningful but partial share of expenses', () => {
    const timed = expenses.filter((tx) => tx.time).length;
    expect(timed / expenses.length).toBeGreaterThan(0.6);
    expect(timed / expenses.length).toBeLessThan(0.98);
    for (const tx of expenses) {
      if (!tx.time) continue;
      expect(tx.time).toMatch(/^([01]\d|2[0-3]):[0-5]\d$/);
    }
  });

  it('references many distinct categories and stores', () => {
    expect(new Set(expenses.map((tx) => tx.categoryKey)).size).toBeGreaterThanOrEqual(8);
    expect(new Set(expenses.map((tx) => tx.storeKey).filter(Boolean)).size).toBeGreaterThanOrEqual(8);
  });

  it('keeps grocery shopping on a weekly rhythm', () => {
    const groceryDays = expenses
      .filter((tx) => tx.categoryKey === 'Supermercado')
      .map((tx) => weekday(tx.dayKey));
    const weekendShare = groceryDays.filter((d) => d === 6).length / groceryDays.length;
    const wednesdayShare = groceryDays.filter((d) => d === 3).length / groceryDays.length;
    expect(weekendShare).toBeGreaterThan(0.1);
    expect(wednesdayShare).toBeGreaterThan(0.1);
  });

  it('books a monthly savings transfer into the savings account', () => {
    const transfers = plan.transactions.filter((tx) => tx.kind === 'transfer');
    expect(transfers.length).toBeGreaterThanOrEqual(4);
    for (const tx of transfers) {
      expect(tx.toAccountKey).toBe('savings');
      expect(tx.goalContributions?.length ?? 0).toBeGreaterThan(0);
    }
  });

  it('namespaces every name so the scoped clear can identify its own rows', () => {
    for (const tx of plan.transactions) {
      expect(tx.name.startsWith(REALISTIC_NAMESPACE)).toBe(true);
    }
    for (const category of plan.categories) {
      expect(category.name.startsWith(REALISTIC_NAMESPACE)).toBe(true);
    }
    for (const store of plan.stores) {
      expect(store.name.startsWith(REALISTIC_NAMESPACE)).toBe(true);
    }
    // Every store-tagged transaction must resolve to a planned store, or the
    // store dimension silently degrades to "No store" in `spendByStore`.
    const storeKeys = new Set(plan.stores.map((store) => store.key));
    for (const tx of expenses) {
      if (!tx.storeKey) continue;
      expect(storeKeys.has(tx.storeKey)).toBe(true);
    }
    for (const goal of plan.goals) {
      expect(goal.name.startsWith(REALISTIC_NAMESPACE)).toBe(true);
    }
  });
});

describe('fitness shapes', () => {
  it('clusters strength sessions on Mon/Wed/Fri and long cardio at weekends', () => {
    const strength = plan.workouts.filter((w) => w.name === 'Entrenamiento de Fuerza');
    const strengthDays = new Set(strength.map((w) => weekday(w.dayKey)));
    expect(strengthDays).toContain(1);
    expect(strengthDays).toContain(3);
    expect(strengthDays).toContain(5);
    const races = plan.workouts.filter((w) => w.name === 'Carrera');
    expect(races.length).toBeGreaterThan(4);
    for (const race of races) {
      const day = weekday(race.dayKey);
      expect(day === 6 || day === 0).toBe(true);
    }
  });

  it('leaves a deliberate ~2-week quiet run in the middle of the window', () => {
    const inGap = plan.workouts.filter((w) => {
      const daysAgo = Math.round(
        (Date.parse(`${plan.to}T00:00:00.000Z`) - Date.parse(`${w.dayKey}T00:00:00.000Z`)) /
          86_400_000,
      );
      return daysAgo >= 56 && daysAgo <= 69;
    });
    expect(inGap).toHaveLength(0);
    const assignedInGap = plan.assignments.filter((a) => {
      const daysAgo = Math.round(
        (Date.parse(`${plan.to}T00:00:00.000Z`) - Date.parse(`${a.dayKey}T00:00:00.000Z`)) /
          86_400_000,
      );
      return daysAgo >= 56 && daysAgo <= 69;
    });
    expect(assignedInGap).toHaveLength(0);
  });

  it('is denser recently than at the far edge', () => {
    const daysAgoOf = (dayKey: string): number =>
      Math.round(
        (Date.parse(`${plan.to}T00:00:00.000Z`) - Date.parse(`${dayKey}T00:00:00.000Z`)) /
          86_400_000,
      );
    const recent = plan.workouts.filter((w) => daysAgoOf(w.dayKey) <= 30).length;
    const early = plan.workouts.filter((w) => daysAgoOf(w.dayKey) > plan.windowDays - 30).length;
    expect(recent).toBeGreaterThan(early);
  });

  it('tags every workout external id with the clear marker and a unique natural key', () => {
    for (const workout of plan.workouts) {
      expect(workout.externalId.startsWith(REALISTIC_WORKOUT_PREFIX)).toBe(true);
      expect(workout.durationSeconds).toBeGreaterThan(0);
      expect(workout.endedAt - workout.startedAt).toBe(workout.durationSeconds * 1000);
    }
    const externalIds = new Set(plan.workouts.map((w) => w.externalId));
    expect(externalIds.size).toBe(plan.workouts.length);
  });

  it('logs progressive sets on a handful of recent strength days', () => {
    expect(new Set(plan.setLogs.map((l) => l.dayKey)).size).toBeGreaterThanOrEqual(3);
    for (const log of plan.setLogs) {
      expect(log.weight).toBeGreaterThan(0);
      expect(log.reps).toBeGreaterThan(0);
    }
    const squat = plan.setLogs.filter((l) => l.exerciseName === 'Sentadilla');
    const firstDay = squat[0].dayKey;
    const lastDay = squat[squat.length - 1].dayKey;
    expect(firstDay < lastDay).toBe(true);
    expect(squat[squat.length - 1].weight).toBeGreaterThan(squat[0].weight);
  });
});

describe('health shapes', () => {
  const eventsOf = (type: string): typeof plan.events =>
    plan.events.filter((event) => event.trackerType === type);

  it('records steps every single day of the window', () => {
    const steps = eventsOf('steps');
    expect(steps).toHaveLength(plan.windowDays);
    const days = new Set(steps.map((event) => event.dayKey));
    expect(days.size).toBe(plan.windowDays);
  });

  it('follows a weekday/weekend pattern with a slow upward trend', () => {
    const steps = eventsOf('steps').map(
      (event) => (event.data as { steps: number }).steps,
    );
    const weekend = eventsOf('steps')
      .filter((event) => weekday(event.dayKey) === 0 || weekday(event.dayKey) === 6)
      .map((event) => (event.data as { steps: number }).steps);
    const weekdaySteps = eventsOf('steps')
      .filter((event) => weekday(event.dayKey) >= 1 && weekday(event.dayKey) <= 5)
      .map((event) => (event.data as { steps: number }).steps);
    const mean = (list: number[]): number => list.reduce((a, b) => a + b, 0) / list.length;
    expect(mean(weekend)).toBeGreaterThan(mean(weekdaySteps));
    const firstThird = mean(steps.slice(0, 40));
    const lastThird = mean(steps.slice(-40));
    expect(lastThird).toBeGreaterThan(firstThird);
  });

  it('trends body weight down and then plateaus', () => {
    const weights = eventsOf('weight').map((event) => ({
      dayKey: event.dayKey,
      value: (event.data as { weight: number }).weight,
    }));
    expect(weights.length).toBeGreaterThanOrEqual(35);
    expect(weights[0].value - weights[weights.length - 1].value).toBeGreaterThan(4);
    const tail = weights.slice(-6);
    const tailDrift = Math.abs(tail[tail.length - 1].value - tail[0].value);
    const headDrift = Math.abs(weights[6].value - weights[0].value);
    expect(tailDrift).toBeLessThan(headDrift);
  });

  it('writes the flat measurement fields the measurement-trend SQL reads', () => {
    const measurements = eventsOf('measurement').filter(
      (event) => (event.data as { entryType?: string }).entryType === 'measurements',
    );
    expect(measurements.length).toBeGreaterThanOrEqual(7);
    const first = measurements[0].data as unknown as Record<string, number | string>;
    const last = measurements[measurements.length - 1].data as unknown as Record<string, number | string>;
    for (const field of ['body_fat', 'waist', 'hips', 'arms', 'thighs']) {
      expect(typeof first[field]).toBe('number');
      expect(last[field] as number).toBeLessThan(first[field] as number);
    }
  });

  it('writes clinical values under payload.values, where the intent SQL looks', () => {
    const bp = eventsOf('measurement').filter(
      (event) => (event.data as { subType?: string }).subType === 'blood_pressure',
    );
    const glucose = eventsOf('measurement').filter(
      (event) => (event.data as { subType?: string }).subType === 'blood_glucose',
    );
    expect(bp.length).toBeGreaterThanOrEqual(10);
    expect(glucose.length).toBeGreaterThanOrEqual(7);
    for (const event of [...bp, ...glucose]) {
      const payload = (event.data as unknown as { payload: { values: Record<string, number> } }).payload;
      for (const value of Object.values(payload.values)) {
        expect(Number.isFinite(value)).toBe(true);
      }
    }
  });

  it('pairs each weekly injection with a next-day side-effect child', () => {
    const medication = eventsOf('medication');
    const parents = medication.filter((event) => !event.parentDayKey);
    const children = medication.filter((event) => event.parentDayKey);
    expect(parents.length).toBeGreaterThanOrEqual(16);
    expect(children.length).toBe(parents.length - 1);
    const parentDays = new Set(parents.map((event) => event.dayKey));
    for (const child of children) {
      expect(parentDays.has(child.parentDayKey!)).toBe(true);
      expect(child.cycleDay).toBe(1);
    }
  });

  it('carries a monthly steps-goal history across the window', () => {
    expect(plan.stepGoals.length).toBeGreaterThanOrEqual(4);
    for (let i = 1; i < plan.stepGoals.length; i += 1) {
      expect(plan.stepGoals[i].goal).toBeGreaterThan(plan.stepGoals[i - 1].goal);
    }
  });
});

describe('idempotency contract', () => {
  // The writer dedupes on these keys, so applying the plan twice through the
  // same store must add zero rows — the property a refresh depends on.
  const apply = (store: Map<string, unknown>, items: { key: string; value: unknown }[]): number => {
    let added = 0;
    for (const item of items) {
      if (store.has(item.key)) continue;
      store.set(item.key, item.value);
      added += 1;
    }
    return added;
  };

  const txItems = (p: RealisticPlan): { key: string; value: PlannedTransaction }[] =>
    p.transactions.map((tx) => ({ key: transactionNaturalKey(tx), value: tx }));

  const eventItems = (p: RealisticPlan): { key: string; value: HealthEventData }[] =>
    p.events.map((event) => ({
      key: `${event.trackerType}|${eventNaturalKey(event.dayKey, event.data)}`,
      value: event.data,
    }));

  it('has no duplicate transaction natural keys inside one plan', () => {
    const store = new Map<string, unknown>();
    const items = txItems(plan);
    expect(apply(store, items)).toBe(items.length);
    expect(store.size).toBe(items.length);
  });

  it('adds zero transactions when the same plan is applied twice', () => {
    const store = new Map<string, unknown>();
    apply(store, txItems(plan));
    expect(apply(store, txItems(plan))).toBe(0);
    // A second run at a later `now` only re-derives the same stable keys for
    // the overlapping days, so it cannot double-count either.
    const tomorrow = buildRealisticPlan({ now: new Date('2026-09-29T12:00:00.000Z') });
    expect(apply(store, txItems(tomorrow))).toBeLessThan(tomorrow.transactions.length);
  });

  it('adds zero health events when the same plan is applied twice', () => {
    const store = new Map<string, unknown>();
    const items = eventItems(plan);
    apply(store, items);
    expect(apply(store, items)).toBe(0);
    expect(store.size).toBe(items.length);
  });

  it('is insensitive to amount float noise in the transaction key', () => {
    expect(transactionNaturalKey({ dayKey: '2026-09-01', kind: 'expense', amount: 10 })).toBe(
      transactionNaturalKey({ dayKey: '2026-09-01', kind: 'expense', amount: 10.000001 }),
    );
  });

  it('is stable across plan rebuilds for the same instant', () => {
    expect(txItems(plan).map((item) => item.key)).toEqual(
      txItems(buildRealisticPlan({ now: NOW })).map((item) => item.key),
    );
  });
});

describe('guards', () => {
  it('refuses to clear without an explicit confirmation', async () => {
    await expect(clearRealisticData('user_1')).rejects.toThrow(/confirm: true/);
    await expect(clearRealisticData('user_1', { confirm: false })).rejects.toThrow(/confirm: true/);
  });

  it('refuses a generate call without a user id', async () => {
    await expect(generateRealisticData('')).rejects.toThrow(/authenticated user/);
  });

  it('marks health events with the clear source tag it relies on', () => {
    expect(REALISTIC_EVENT_SOURCE).toBe('realistic-seed');
    expect(REALISTIC_NAMESPACE).toBe('RealData · ');
  });
});

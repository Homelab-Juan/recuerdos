import { describe, expect, it } from 'vitest';

import { MAX_BRIEFING_ROWS, buildBriefing, hasBriefingContent, type BriefingInput } from './briefing';

const TODAY = '2026-09-28';

function input(overrides: Partial<BriefingInput> = {}): BriefingInput {
  return {
    todayKey: TODAY,
    hasFinanceData: true,
    formatCurrency: (value) => `${value.toFixed(2)} €`,
    formatNumber: (value) => String(Math.round(value)),
    routine: { resolved: false, name: null, done: false },
    steps: { tracked: false, value: 0, goal: null },
    spendToday: { resolved: true, total: 0, count: 0 },
    recurringDue: [],
    loanAlerts: { overdue: 0, review: 0 },
    hasHealthTrackers: false,
    ...overrides,
  };
}

/** A baseline with one real signal, so each test can isolate one change. */
function withRoutine(overrides: Partial<BriefingInput> = {}): BriefingInput {
  return input({ routine: { resolved: true, name: 'Push', done: false }, ...overrides });
}

describe('buildBriefing honesty rules', () => {
  it('collapses to the no-data line when no domain has content', () => {
    const briefing = buildBriefing(input());
    expect(briefing.hasAnyData).toBe(false);
    expect(briefing.headlineKey).toBe('home.brief.headline_no_data');
    expect(briefing.rows).toEqual([]);
    expect(briefing.steps).toBeNull();
  });

  it('does not treat a resolved-but-empty read as data', () => {
    // Finance resolved, but there is no transaction, recurring or alert.
    expect(hasBriefingContent(input({ hasFinanceData: true }))).toBe(false);
  });

  it('does not treat a resolved-but-unassigned routine as data', () => {
    expect(
      hasBriefingContent(input({ routine: { resolved: true, name: null, done: false } })),
    ).toBe(false);
  });

  it('treats any real content as data', () => {
    expect(hasBriefingContent(input({ hasHealthTrackers: true }))).toBe(true);
    expect(hasBriefingContent(input({ spendToday: { resolved: true, total: 3, count: 1 } }))).toBe(true);
    expect(
      hasBriefingContent(input({ routine: { resolved: true, name: 'Push', done: true } })),
    ).toBe(true);
  });
});

describe('buildBriefing ordering', () => {
  it('puts the most urgent signal first: overdue before due before routine', () => {
    const briefing = buildBriefing(
      withRoutine({
        recurringDue: [
          { name: 'Alquiler', amount: 900, nextDayKey: '2026-09-27' },
          { name: 'Netflix', amount: 12, nextDayKey: TODAY },
        ],
        loanAlerts: { overdue: 1, review: 2 },
      }),
    );
    expect(briefing.rows.map((row) => row.id)).toEqual([
      'recurring_overdue',
      'loans_overdue',
      'recurring_due',
      'loans_review',
      'routine_pending',
      'spend_none',
    ]);
  });

  it('counts only actionable rows towards the headline', () => {
    const briefing = buildBriefing(
      withRoutine({
        recurringDue: [{ name: 'Netflix', amount: 12, nextDayKey: TODAY }],
        loanAlerts: { overdue: 1, review: 0 },
      }),
    );
    expect(briefing.actionableCount).toBe(3);
    expect(briefing.headlineKey).toBe('home.brief.headline_count');
    expect(briefing.headlineVars).toEqual({ count: 3 });
  });

  it('uses a singular headline for exactly one actionable row', () => {
    const briefing = buildBriefing(withRoutine());
    expect(briefing.actionableCount).toBe(1);
    expect(briefing.headlineKey).toBe('home.brief.headline_one');
    expect(briefing.headlineVars).toEqual({});
  });

  it('says "all clear" when nothing needs the user, even with data present', () => {
    const briefing = buildBriefing(
      input({
        spendToday: { resolved: true, total: 42, count: 2 },
        routine: { resolved: true, name: 'Push', done: true },
      }),
    );
    expect(briefing.actionableCount).toBe(0);
    expect(briefing.headlineKey).toBe('home.brief.headline_clear');
  });

  it('caps the rendered rows so the hero stays a 2-second read', () => {
    const briefing = buildBriefing(
      withRoutine({
        recurringDue: Array.from({ length: 6 }, (_, index) => ({
          name: `Item ${index}`,
          amount: 10,
          nextDayKey: TODAY,
        })),
        loanAlerts: { overdue: 3, review: 3 },
        steps: { tracked: true, value: 10, goal: 100 },
      }),
    );
    expect(briefing.rows.length).toBeGreaterThan(MAX_BRIEFING_ROWS);
  });
});

describe('buildBriefing rows', () => {
  it('omits the routine row until the assignment read has resolved', () => {
    const briefing = buildBriefing(
      input({ spendToday: { resolved: true, total: 5, count: 1 } }),
    );
    expect(briefing.rows.some((row) => row.id.startsWith('routine'))).toBe(false);
  });

  it('treats a resolved empty routine as neutral, not actionable', () => {
    const briefing = buildBriefing(
      input({
        hasHealthTrackers: true,
        routine: { resolved: true, name: null, done: false },
        spendToday: { resolved: true, total: 0, count: 0 },
      }),
    );
    const row = briefing.rows.find((candidate) => candidate.id === 'routine_none');
    expect(row?.tone).toBe('neutral');
    expect(row?.actionable).toBe(false);
    expect(row?.valueKey).toBe('home.brief.value_no_routine');
  });

  it('marks a completed routine positive and no longer actionable', () => {
    const briefing = buildBriefing(
      input({ routine: { resolved: true, name: 'Push', done: true } }),
    );
    const row = briefing.rows.find((candidate) => candidate.id === 'routine_done');
    expect(row?.tone).toBe('positive');
    expect(row?.actionable).toBe(false);
  });

  it('says "nothing yet" instead of a fake zero when no expense happened today', () => {
    const briefing = buildBriefing(withRoutine({ spendToday: { resolved: true, total: 0, count: 0 } }));
    const row = briefing.rows.find((candidate) => candidate.id === 'spend_none');
    expect(row?.valueKey).toBe('home.brief.value_none_today');
  });

  it('drops the spend row while finance is unresolved (stale scope / logged out)', () => {
    const briefing = buildBriefing(
      input({ hasFinanceData: false, spendToday: { resolved: true, total: 0, count: 0 } }),
    );
    expect(briefing.rows.some((row) => row.id.startsWith('spend'))).toBe(false);
  });

  it('omits the steps row without a steps tracker', () => {
    const briefing = buildBriefing(
      input({ spendToday: { resolved: true, total: 0, count: 0 }, steps: { tracked: false, value: 9000, goal: 10000 } }),
    );
    expect(briefing.rows.some((row) => row.id === 'steps')).toBe(false);
    expect(briefing.steps).toBeNull();
  });

  it('reports steps without a goal as an unmeasured value, not a 0% bar', () => {
    const briefing = buildBriefing(
      input({ spendToday: { resolved: true, total: 0, count: 0 }, steps: { tracked: true, value: 9000, goal: null } }),
    );
    const row = briefing.rows.find((candidate) => candidate.id === 'steps');
    expect(row?.valueKey).toBe('home.brief.value_steps');
    expect(row?.vars.goal).toBeUndefined();
    expect(briefing.steps?.ratio).toBeNull();
    expect(briefing.steps?.metGoal).toBe(false);
  });

  it('clamps the steps ratio so an over-goal day never overflows the bar', () => {
    const briefing = buildBriefing(
      input({ spendToday: { resolved: true, total: 0, count: 0 }, steps: { tracked: true, value: 25000, goal: 10000 } }),
    );
    expect(briefing.steps?.ratio).toBe(1);
    expect(briefing.steps?.metGoal).toBe(true);
    const row = briefing.rows.find((candidate) => candidate.id === 'steps');
    expect(row?.tone).toBe('positive');
  });

  it('points every row at a real route', () => {
    const briefing = buildBriefing(
      withRoutine({
        recurringDue: [{ name: 'Netflix', amount: 12, nextDayKey: TODAY }],
        loanAlerts: { overdue: 1, review: 1 },
        steps: { tracked: true, value: 10, goal: 100 },
        spendToday: { resolved: true, total: 12, count: 1 },
      }),
    );
    for (const row of briefing.rows) {
      expect(row.href).toMatch(/^\/(finance|workouts|health)/);
    }
  });
});

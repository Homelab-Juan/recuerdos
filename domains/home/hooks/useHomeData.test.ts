import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import React from 'react';
import TestRenderer, { act } from 'react-test-renderer';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const useFinanceDashboardMock = vi.fn();
const useMonthDetailMock = vi.fn();
const useHealthHomeMock = vi.fn();
const useWorkoutDayMock = vi.fn();
const useCurrentUserIdMock = vi.fn();

vi.mock('@/domains/activity', () => ({
  useActivityOverview: () => {
    throw new Error('useHomeData must not depend on the shaped activity cards');
  },
}));
vi.mock('@/domains/finance', () => ({
  useFinanceDashboard: (...args: unknown[]) => useFinanceDashboardMock(...args),
  useMonthDetail: (...args: unknown[]) => useMonthDetailMock(...args),
}));
vi.mock('@/domains/health', () => ({
  useHealthHome: (...args: unknown[]) => useHealthHomeMock(...args),
}));
vi.mock('@/domains/workouts', () => ({
  useWorkoutDay: (...args: unknown[]) => useWorkoutDayMock(...args),
}));
vi.mock('@/lib/auth', () => ({
  useCurrentUserId: () => useCurrentUserIdMock(),
}));

import { useHomeData } from './useHomeData';

const source = readFileSync(fileURLToPath(new URL('./useHomeData.ts', import.meta.url)), 'utf8');

/** Mounts the hook and records the value of EVERY render (the stale-scope
 * mask must hold for the transient render before the scope effect runs). */
function mount<T>(render: () => T) {
  const renders: T[] = [];
  function Harness() {
    renders.push(render());
    return null;
  }
  let renderer!: TestRenderer.ReactTestRenderer;
  act(() => {
    renderer = TestRenderer.create(React.createElement(Harness));
  });
  return {
    renders,
    get value() {
      return renders[renders.length - 1];
    },
    rerender: () => act(() => renderer.update(React.createElement(Harness))),
    unmount: () => act(() => renderer.unmount()),
  };
}

const financeDashboard = {
  hasData: true,
  isLoading: false,
  accounts: { netWorth: 100 },
  summary: { netBalance: 5, effectiveIncome: 20, effectiveExpense: 15, creditExpense: 0, effectiveFijos: 0 },
  netWorth: 100,
  netMonthly: 5,
  upcomingRecurrings: [] as unknown[],
  unreadLoanNotifications: [] as { kind: string }[],
};

const healthHome = {
  isLoading: false,
  setup: { isConfigured: true },
  dashboard: { nextInjectionInDays: 3, recentEntries: [] as { labelKey: string; unitKey?: string; value?: number }[] },
  trackers: [] as { type: string }[],
};

const workoutDay = {
  isLoading: false,
  displayContext: undefined as { routine: { name: string } } | null | undefined,
  stepsForSelectedDay: 0,
  goalForMonth: undefined as number | undefined,
  defaultDailyGoalSteps: undefined as number | undefined,
  workoutDoneByDayKey: {} as Record<string, boolean>,
};

function monthDetail(transactions: unknown[] = [], hasData = true) {
  return { transactions, hasData, isLoading: false };
}

beforeEach(() => {
  vi.clearAllMocks();
  useCurrentUserIdMock.mockReturnValue('user-a');
  useFinanceDashboardMock.mockReturnValue(financeDashboard);
  useMonthDetailMock.mockReturnValue(monthDetail());
  useHealthHomeMock.mockReturnValue(healthHome);
  useWorkoutDayMock.mockReturnValue(workoutDay);
});

describe('useHomeData thin-aggregator contract', () => {
  it('composes the per-domain query-hooks (finance, month detail, health, workouts)', () => {
    expect(source).toContain('useFinanceDashboard()');
    expect(source).toContain('useHealthHome()');
    expect(source).toContain('useWorkoutDay(todayKey, false)');
    expect(source).toContain('useMonthDetail(monthKey');
  });

  it('fetches nothing itself: no direct repository call, no write counters', () => {
    expect(source).not.toContain('@/lib/repositories');
    expect(source).not.toContain('dashboardRepository');
    expect(source).not.toContain('useWriteCount');
  });

  it('keeps the DomainCard type + formatAmount contract', () => {
    expect(source).toContain('export type DomainCard');
    expect(source).toContain('function formatAmount');
  });

  it('passes values through while the user scope is current', () => {
    const hook = mount(() => useHomeData());
    expect(useFinanceDashboardMock).toHaveBeenCalled();
    expect(useHealthHomeMock).toHaveBeenCalled();
    expect(useWorkoutDayMock).toHaveBeenCalled();
    expect(hook.value.scopeIsCurrent).toBe(true);
    expect(hook.value.hasFinanceData).toBe(true);
    expect(hook.value.isFinanceLoading).toBe(false);
    expect(hook.value.finance).toBe(financeDashboard);
    expect(hook.value.health).toBe(healthHome);
    expect(hook.value.tiles).toHaveLength(3);
  });

  it('masks the briefing for the stale-scope render during a user switch', () => {
    const hook = mount(() => useHomeData());
    useCurrentUserIdMock.mockReturnValue('user-b');
    hook.rerender();

    const stale = hook.renders.find((render) => render.scopeIsCurrent === false);
    expect(stale).toBeDefined();
    expect(stale!.hasFinanceData).toBe(false);
    expect(stale!.isFinanceLoading).toBe(true);
    expect(stale!.isBriefingLoading).toBe(true);
    expect(stale!.briefing.rows).toHaveLength(0);
    expect(stale!.tiles.every((tile: { value: string }) => tile.value === '—')).toBe(true);
    expect(hook.value.scopeIsCurrent).toBe(true);
    expect(hook.value.hasFinanceData).toBe(true);
  });

  it('masks everything while logged out (userId null)', () => {
    useCurrentUserIdMock.mockReturnValue(null);
    const hook = mount(() => useHomeData());
    expect(hook.value.scopeIsCurrent).toBe(false);
    expect(hook.value.hasFinanceData).toBe(false);
    expect(hook.value.isFinanceLoading).toBe(true);
    expect(hook.value.isBriefingLoading).toBe(true);
    expect(hook.value.briefing.rows).toHaveLength(0);
  });
});

describe('useHomeData briefing inputs', () => {
  it('reports an honest empty briefing when no domain has any content', () => {
    const hook = mount(() => useHomeData());
    expect(hook.value.briefing.hasAnyData).toBe(false);
    expect(hook.value.briefing.rows).toHaveLength(0);
    expect(hook.value.briefing.steps).toBeNull();
  });

  it("sums only today's expenses out of the month's transactions", () => {
    useMonthDetailMock.mockReturnValue(
      monthDetail([
        { dayKey: '2000-01-01', kind: 'expense', amount: 999 },
        { dayKey: new Date().toISOString().slice(0, 10), kind: 'expense', amount: -12.5 },
        { dayKey: new Date().toISOString().slice(0, 10), kind: 'expense', amount: -7.5 },
        { dayKey: new Date().toISOString().slice(0, 10), kind: 'income', amount: 100 },
      ]),
    );
    useFinanceDashboardMock.mockReturnValue({
      ...financeDashboard,
      upcomingRecurrings: [],
    });
    const hook = mount(() => useHomeData());
    const spend = hook.value.briefing.rows.find((row: { id: string }) => row.id === 'spend');
    expect(spend).toBeDefined();
    expect(spend!.valueKey).toBe('home.brief.value_amount');
    expect(spend!.vars.amount).toContain('20');
  });

  it('surfaces a steps row only when a steps tracker exists', () => {
    useHealthHomeMock.mockReturnValue({ ...healthHome, trackers: [{ type: 'steps' }] });
    useWorkoutDayMock.mockReturnValue({ ...workoutDay, stepsForSelectedDay: 4200, defaultDailyGoalSteps: 8000 });
    const hook = mount(() => useHomeData());
    const steps = hook.value.briefing.rows.find((row: { id: string }) => row.id === 'steps');
    expect(steps).toBeDefined();
    expect(hook.value.briefing.steps?.ratio).toBeCloseTo(0.525);
    expect(hook.value.briefing.steps?.metGoal).toBe(false);
  });

  it('marks a pending routine as actionable and a completed one as not', () => {
    useWorkoutDayMock.mockReturnValue({ ...workoutDay, displayContext: { routine: { name: 'Push' } } });
    const pending = mount(() => useHomeData());
    const pendingRow = pending.value.briefing.rows.find((row: { id: string }) => row.id === 'routine_pending');
    expect(pendingRow).toBeDefined();
    expect(pending.value.briefing.actionableCount).toBe(1);
    pending.unmount();

    useWorkoutDayMock.mockReturnValue({
      ...workoutDay,
      displayContext: { routine: { name: 'Push' } },
      workoutDoneByDayKey: { [pending.value.todayKey]: true },
    });
    const done = mount(() => useHomeData());
    expect(done.value.briefing.rows.some((row: { id: string }) => row.id === 'routine_pending')).toBe(false);
    expect(done.value.briefing.rows.some((row: { id: string }) => row.id === 'routine_done')).toBe(true);
    expect(done.value.briefing.headlineKey).toBe('home.brief.headline_clear');
  });

  it('routes unread loan alerts to the right brief rows', () => {
    useFinanceDashboardMock.mockReturnValue({
      ...financeDashboard,
      unreadLoanNotifications: [
        { kind: 'loan_rate_overdue' },
        { kind: 'loan_rate_review' },
        { kind: 'loan_rate_overdue' },
      ],
    });
    const hook = mount(() => useHomeData());
    const ids = hook.value.briefing.rows.map((row: { id: string }) => row.id);
    expect(ids).toContain('loans_overdue');
    expect(ids).toContain('loans_review');
    const overdue = hook.value.briefing.rows.find((row: { id: string }) => row.id === 'loans_overdue');
    expect(overdue!.vars.count).toBe(2);
    expect(overdue!.tone).toBe('critical');
  });
});

describe('useHomeData loading honesty', () => {
  it('reports settled once every domain read has answered', () => {
    const hook = mount(() => useHomeData());
    expect(hook.value.isBriefingLoading).toBe(false);
  });

  it.each([
    [
      'finance dashboard',
      () => useFinanceDashboardMock.mockReturnValue({ ...financeDashboard, isLoading: true, hasData: false }),
    ],
    ['month transactions', () => useMonthDetailMock.mockReturnValue(monthDetail([], false))],
    ['today workout', () => useWorkoutDayMock.mockReturnValue({ ...workoutDay, isLoading: true })],
    [
      'health dashboard',
      () => useHealthHomeMock.mockReturnValue({ ...healthHome, dashboard: undefined, trackers: [] }),
    ],
  ])('stays in the loading state while %s is unresolved, never claiming "no data"', (_label, arrange) => {
    arrange();
    const hook = mount(() => useHomeData());
    expect(hook.value.isBriefingLoading).toBe(true);
  });

  it('does not surface the honest-empty state while a read is unresolved', () => {
    useWorkoutDayMock.mockReturnValue({ ...workoutDay, isLoading: true });
    const hook = mount(() => useHomeData());
    // `buildBriefing` still reports "no content", but the screen shows the
    // loading headline and no rows, so the user never sees a wrong claim.
    expect(hook.value.briefing.hasAnyData).toBe(false);
    expect(hook.value.isBriefingLoading).toBe(true);
  });
});

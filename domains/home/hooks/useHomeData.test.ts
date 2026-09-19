import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import React from 'react';
import TestRenderer, { act } from 'react-test-renderer';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const useActivityOverviewMock = vi.fn();
const useFinanceDashboardMock = vi.fn();
const useHealthHomeMock = vi.fn();
const useCurrentUserIdMock = vi.fn();

vi.mock('@/domains/activity', () => ({
  useActivityOverview: (...args: unknown[]) => useActivityOverviewMock(...args),
}));
vi.mock('@/domains/finance', () => ({
  useFinanceDashboard: (...args: unknown[]) => useFinanceDashboardMock(...args),
}));
vi.mock('@/domains/health', () => ({
  useHealthHome: (...args: unknown[]) => useHealthHomeMock(...args),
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

const activityCards = [
  {
    id: 'exercise' as const,
    title: 'Exercise',
    subtitle: 'Today',
    href: '/workouts' as const,
    metrics: [
      { label: 'Routine', value: 'Push' },
      { label: 'Steps', value: '8000' },
    ],
  },
  {
    id: 'health' as const,
    title: 'Health',
    subtitle: 'Recent',
    href: '/health' as const,
    metrics: [{ label: 'Last record', value: '2026-09-18' }],
  },
];

const financeDashboard = {
  hasData: true,
  isLoading: false,
  accounts: {
    netWorth: 100,
    checkingBalance: 40,
    checkingMinusCreditBalance: 30,
    savingsBalance: 20,
    investmentBalance: 10,
  },
  summary: {
    netBalance: 5,
    effectiveIncome: 20,
    effectiveExpense: 15,
    creditExpense: 0,
    effectiveFijos: 0,
  },
  netWorth: 100,
  netMonthly: 5,
  unreadLoanNotifications: [] as unknown[],
};

const healthHome = {
  isLoading: false,
  setup: { isConfigured: true },
  dashboard: { nextInjectionInDays: 3, recentEntries: [] },
  trackers: [],
};

beforeEach(() => {
  vi.clearAllMocks();
  useActivityOverviewMock.mockReturnValue(activityCards);
  useFinanceDashboardMock.mockReturnValue(financeDashboard);
  useHealthHomeMock.mockReturnValue(healthHome);
});

describe('useHomeData thin-aggregator contract', () => {
  it('composes the per-domain query-hooks (activity, finance, health)', () => {
    expect(source).toContain('useActivityOverview(');
    expect(source).toContain('useFinanceDashboard()');
    expect(source).toContain('useHealthHome()');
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
    useCurrentUserIdMock.mockReturnValue('user-a');
    const hook = mount(() => useHomeData());
    expect(useActivityOverviewMock).toHaveBeenCalled();
    expect(useFinanceDashboardMock).toHaveBeenCalled();
    expect(useHealthHomeMock).toHaveBeenCalled();
    expect(hook.value.scopeIsCurrent).toBe(true);
    expect(hook.value.hasFinanceData).toBe(true);
    expect(hook.value.isFinanceLoading).toBe(false);
    expect(hook.value.activityCards[0].metrics[0].value).toBe('Push');
    expect(hook.value.finance).toBe(financeDashboard);
    expect(hook.value.health).toBe(healthHome);
  });

  it('masks activity metrics + finance for the stale-scope render during a user switch', () => {
    useCurrentUserIdMock.mockReturnValue('user-a');
    const hook = mount(() => useHomeData());

    useCurrentUserIdMock.mockReturnValue('user-b');
    hook.rerender();

    // The render before the scope effect reconciles must be fully masked:
    // no previous user's values, no finance data.
    const stale = hook.renders.find((render) => render.scopeIsCurrent === false);
    expect(stale).toBeDefined();
    expect(stale!.hasFinanceData).toBe(false);
    expect(stale!.isFinanceLoading).toBe(true);
    for (const card of stale!.activityCards) {
      for (const metric of card.metrics) {
        expect(metric.value).toBe('—');
      }
    }
    // And once the scope is reconciled, values pass through again.
    expect(hook.value.scopeIsCurrent).toBe(true);
    expect(hook.value.hasFinanceData).toBe(true);
  });

  it('masks everything while logged out (userId null)', () => {
    useCurrentUserIdMock.mockReturnValue(null);
    const hook = mount(() => useHomeData());
    expect(hook.value.scopeIsCurrent).toBe(false);
    expect(hook.value.hasFinanceData).toBe(false);
    expect(hook.value.isFinanceLoading).toBe(true);
    for (const card of hook.value.activityCards) {
      for (const metric of card.metrics) {
        expect(metric.value).toBe('—');
      }
    }
  });
});

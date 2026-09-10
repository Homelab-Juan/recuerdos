import React from 'react';
import * as TestRenderer from 'react-test-renderer';
import { act } from 'react-test-renderer';
import { describe, expect, it, vi } from 'vitest';
import { useActivityDay } from './useActivityDay';

const repos = vi.hoisted(() => ({
  workoutRepository: { listWorkouts: vi.fn() },
  trackerRepository: { list: vi.fn() },
  eventRepository: { listByTracker: vi.fn() },
}));
vi.mock('@/lib/auth', () => ({ useCurrentUserId: () => 'user-1' }));
vi.mock('@/shared/ui/components', () => ({ useSwipeableTab: () => ({ refreshKey: 0, writeCount: 0 }) }));
vi.mock('@/shared/hooks', async () => ({
  useStaleWhileRevalidate: (await import('@/shared/hooks/useStaleWhileRevalidate')).useStaleWhileRevalidate,
}));
vi.mock('@/lib/repositories', () => repos);
// Health-owned steps-goal facade (C3): the hook no longer imports health
// repositories via the barrel, so the facade's DB-touching functions are
// rewired to the same barrel mocks. Pure helpers are stubbed for the empty
// configs these tests use (no monthly goals configured).
vi.mock('@/lib/repositories/health/stepsGoal', () => ({
  normalizeLegacyStepsConfig: () => ({ defaultDailyGoalSteps: undefined, monthlyGoals: undefined }),
  resolveMonthlyGoal: () => undefined,
  getStepsTracker: async () => (await repos.trackerRepository.list())[0] ?? null,
  getStepsEvents: async () => repos.eventRepository.listByTracker(),
}));

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

function render<T>(fn: () => T) {
  let value!: T;
  function Harness() { value = fn(); return null; }
  let renderer!: TestRenderer.ReactTestRenderer;
  act(() => { renderer = TestRenderer.create(React.createElement(Harness)); });
  return { get value() { return value; }, unmount: () => act(() => renderer.unmount()) };
}

describe('useActivityDay runtime state', () => {
  it('aggregates initial loading and resolves empty collections', async () => {
    repos.workoutRepository.listWorkouts.mockResolvedValue([]);
    repos.trackerRepository.list.mockResolvedValue([]);
    const mounted = render(() => useActivityDay('2026-08-28'));
    expect(mounted.value.isLoading).toBe(true);
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    expect(mounted.value.isLoading).toBe(false);
    expect(mounted.value.stepsHistory).toEqual([]);
    mounted.unmount();
  });

  it('refreshes steps while retaining data and exposes the eventual error', async () => {
    const tracker = { id: 'tracker-1', config: {} };
    const events = [{ id: 'event-1', dayKey: '2026-08-28', occurredAt: 1, data: { entryType: 'steps', steps: 1200 } }];
    repos.workoutRepository.listWorkouts.mockResolvedValue([]);
    repos.trackerRepository.list.mockResolvedValue([tracker]);
    repos.eventRepository.listByTracker.mockResolvedValue(events);
    const mounted = render(() => useActivityDay('2026-08-28'));
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    expect(mounted.value.stepsHistory).toEqual([{ dayKey: '2026-08-28', steps: 1200 }]);

    const failure = new Error('steps failed');
    const pending = deferred<unknown>();
    repos.trackerRepository.list.mockReturnValue(pending.promise);
    await act(async () => { mounted.value.refreshSteps(); await Promise.resolve(); });
    expect(mounted.value.isRefreshing).toBe(true);
    expect(mounted.value.stepsHistory).toEqual([{ dayKey: '2026-08-28', steps: 1200 }]);
    await act(async () => { pending.reject(failure); await pending.promise.catch(() => undefined); });
    expect(mounted.value.isRefreshing).toBe(false);
    expect(mounted.value.error).toBe(failure);
    expect(mounted.value.stepsHistory).toEqual([{ dayKey: '2026-08-28', steps: 1200 }]);
    mounted.unmount();
  });
});

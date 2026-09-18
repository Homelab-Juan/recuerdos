import React from 'react';
import * as TestRenderer from 'react-test-renderer';
import { act } from 'react-test-renderer';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useWorkoutDay } from './useWorkoutDay';

const activity = vi.hoisted(() => ({
  state: { isLoading: false, isRefreshing: false, error: undefined as unknown, ingestedWorkouts: [], stepsHistory: [], stepsTracker: undefined },
}));
const repositories = vi.hoisted(() => ({
  workoutRepository: {
    getAssignmentForDay: vi.fn(), getLogsForDay: vi.fn(), getNotesForDay: vi.fn(),
    getPreviousLogsForExercises: vi.fn(), getPreviousNotesForExercises: vi.fn(), getVolumeForRange: vi.fn(),
    logSet: vi.fn(), upsertNote: vi.fn(),
    listWorkouts: vi.fn().mockResolvedValue([]),
  },
  routineRepository: { getById: vi.fn(), listExercises: vi.fn(), list: vi.fn() },
  trackerRepository: { update: vi.fn(), create: vi.fn() },
  stepsGoal: { saveStepsGoal: vi.fn() },
}));
vi.mock('@/lib/auth', () => ({ useCurrentUserId: () => 'user-1' }));
vi.mock('@/shared/ui/components', () => ({ useSwipeableTab: () => ({ refreshKey: 0, writeCount: 0 }) }));
vi.mock('@/shared/hooks', async () => ({ useStaleWhileRevalidate: (await import('@/shared/hooks/useStaleWhileRevalidate')).useStaleWhileRevalidate }));
vi.mock('@/lib/repositories', () => repositories);
// Health-owned steps-goal facade (C3): useWorkoutDay calls saveStepsGoal
// instead of trackerRepository directly; keep the seam stubbed (this suite
// never exercises the steps-goal write path).
vi.mock('@/lib/repositories/health/stepsGoal', () => ({ saveStepsGoal: repositories.stepsGoal.saveStepsGoal }));
vi.mock('./useActivityDay', () => ({ useActivityDay: () => activity.state }));

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

function mount<T>(fn: () => T) {
  let value!: T;
  function Harness() { value = fn(); return null; }
  let renderer!: TestRenderer.ReactTestRenderer;
  act(() => { renderer = TestRenderer.create(React.createElement(Harness)); });
  return { get value() { return value; }, rerender: () => act(() => renderer.update(React.createElement(Harness))), unmount: () => act(() => renderer.unmount()) };
}

const assignment = (routineId: string) => ({ id: `a-${routineId}`, userId: 'user-1', dayKey: '2026-08-28', routineId, createdAt: 1, updatedAt: 1 });
const exercise = { exerciseId: 'exercise-1', name: 'Squat', sets: 3, reps: 5, order: 1, trackSides: false };
const flush = async () => { for (let i = 0; i < 8; i += 1) await Promise.resolve(); };

describe('useWorkoutDay runtime state', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    activity.state = { isLoading: false, isRefreshing: false, error: undefined, ingestedWorkouts: [], stepsHistory: [], stepsTracker: undefined };
    repositories.workoutRepository.getAssignmentForDay.mockResolvedValue(null);
    repositories.workoutRepository.getLogsForDay.mockResolvedValue([]);
    repositories.workoutRepository.getNotesForDay.mockResolvedValue([]);
    repositories.workoutRepository.getPreviousLogsForExercises.mockResolvedValue([]);
    repositories.workoutRepository.getPreviousNotesForExercises.mockResolvedValue([]);
    repositories.workoutRepository.getVolumeForRange.mockResolvedValue([]);
    repositories.routineRepository.list.mockResolvedValue([]);
    repositories.routineRepository.getById.mockImplementation(async (id) => ({ name: `Routine ${id}` }));
    repositories.routineRepository.listExercises.mockResolvedValue([exercise]);
  });

  it('activates dependent queries only after assignment, then resets the chain on day switch', async () => {
    let day = '2026-08-28';
    const dayOne = deferred<ReturnType<typeof assignment> | null>();
    const dayTwo = deferred<ReturnType<typeof assignment> | null>();
    const routineTwo = deferred<{ name: string }>();
    const exercisesTwo = deferred<typeof exercise[]>();
    const previousLogsTwo = deferred<any[]>();
    const previousNotesTwo = deferred<any[]>();
    repositories.workoutRepository.getAssignmentForDay.mockImplementation((_user: string, key: string) =>
      key === '2026-08-28' ? dayOne.promise : dayTwo.promise);
    repositories.routineRepository.getById.mockImplementation((id: string) =>
      id === 'routine-2' ? routineTwo.promise : Promise.resolve({ name: `Routine ${id}` }));
    repositories.routineRepository.listExercises.mockImplementation((id: string) =>
      id === 'routine-2' ? exercisesTwo.promise : Promise.resolve([exercise]));
    repositories.workoutRepository.getPreviousLogsForExercises.mockImplementation((_user: string, ids: string[], key: string) =>
      key === '2026-08-29' ? previousLogsTwo.promise : Promise.resolve([]));
    repositories.workoutRepository.getPreviousNotesForExercises.mockImplementation((_user: string, ids: string[], key: string) =>
      key === '2026-08-29' ? previousNotesTwo.promise : Promise.resolve([]));
    const mounted = mount(() => useWorkoutDay(day, false));
    expect(repositories.routineRepository.getById).not.toHaveBeenCalled();
    expect(repositories.routineRepository.listExercises).not.toHaveBeenCalled();
    expect(repositories.workoutRepository.getPreviousLogsForExercises).not.toHaveBeenCalled();
    await act(async () => { dayOne.resolve(assignment('routine-1')); await flush(); });
    expect(repositories.routineRepository.getById).toHaveBeenCalledWith('routine-1');
    expect(repositories.routineRepository.listExercises).toHaveBeenCalledWith('routine-1');
    await act(flush);
    expect(repositories.workoutRepository.getPreviousLogsForExercises).toHaveBeenCalled();
    expect(mounted.value.routineId).toBe('routine-1');
    repositories.routineRepository.getById.mockClear();
    repositories.routineRepository.listExercises.mockClear();
    repositories.workoutRepository.getPreviousLogsForExercises.mockClear();
    repositories.workoutRepository.getPreviousNotesForExercises.mockClear();
    day = '2026-08-29';
    mounted.rerender();
    // The new resource key clears the old dependent snapshots before day-two assignment resolves.
    expect(mounted.value.routineId).toBeUndefined();
    expect(mounted.value.displayContext).toBeUndefined();
    expect(mounted.value.displayExercises).toEqual([]);
    expect(repositories.routineRepository.getById).not.toHaveBeenCalledWith('routine-2');
    expect(repositories.routineRepository.listExercises).not.toHaveBeenCalledWith('routine-2');
    expect(repositories.workoutRepository.getPreviousLogsForExercises.mock.calls.some((call) => call[2] === '2026-08-29')).toBe(false);
    expect(repositories.workoutRepository.getPreviousNotesForExercises.mock.calls.some((call) => call[2] === '2026-08-29')).toBe(false);
    await act(async () => { dayTwo.resolve({ ...assignment('routine-2'), dayKey: '2026-08-29' }); await flush(); });
    expect(repositories.routineRepository.getById).toHaveBeenCalledWith('routine-2');
    expect(repositories.routineRepository.listExercises).toHaveBeenCalledWith('routine-2');
    expect(repositories.workoutRepository.getPreviousLogsForExercises.mock.calls.some((call) => call[2] === '2026-08-29')).toBe(false);
    await act(async () => { routineTwo.resolve({ name: 'Routine B' }); exercisesTwo.resolve([{ ...exercise, exerciseId: 'exercise-2', name: 'Deadlift' }]); await flush(); });
    expect(repositories.workoutRepository.getPreviousLogsForExercises).toHaveBeenCalledWith('user-1', ['exercise-2'], '2026-08-29');
    expect(repositories.workoutRepository.getPreviousNotesForExercises).toHaveBeenCalledWith('user-1', ['exercise-2'], '2026-08-29');
    const previousLog = { exerciseId: 'exercise-2', setNumber: 1, reps: 4, weight: 80 };
    const previousNote = { exerciseId: 'exercise-2', notes: 'last time' };
    await act(async () => { previousLogsTwo.resolve([previousLog]); previousNotesTwo.resolve([previousNote]); await flush(); });
    expect(mounted.value.routineId).toBe('routine-2');
    expect(mounted.value.displayContext).toEqual({ routine: { id: 'routine-2', name: 'Routine B' } });
    expect(mounted.value.displayExercises).toEqual([{ id: 'exercise-2', name: 'Deadlift', sets: 3, reps: 5, trackSides: false, notes: undefined }]);
    expect(mounted.value.displayPreviousLogs).toEqual([previousLog]);
    expect(mounted.value.displayPreviousNotes).toEqual([previousNote]);
    mounted.unmount();
  });

  it('resolves a missing assignment to displayContext null so the empty state renders (audit #19)', async () => {
    repositories.workoutRepository.getAssignmentForDay.mockResolvedValue(null);
    const mounted = mount(() => useWorkoutDay('2026-08-28', false));
    await act(flush);
    expect(mounted.value.routineId).toBeUndefined();
    expect(mounted.value.displayContext).toBeNull();
    mounted.unmount();
  });

  it('includes ActivityDay loading, refresh, and error in aggregate status', async () => {    activity.state = { ...activity.state, isLoading: true };
    let day = '2026-08-28';
    const mounted = mount(() => useWorkoutDay(day, false));
    expect(mounted.value.isLoading).toBe(true);
    activity.state = { ...activity.state, isLoading: false, isRefreshing: true, error: new Error('activity failed') };
    await act(async () => mounted.rerender());
    expect(mounted.value.isRefreshing).toBe(true);
    expect(mounted.value.error).toEqual(activity.state.error);
    mounted.unmount();
  });

  it('optimistically logs and reconciles or rolls back a rejected write', async () => {
    const write = deferred<{ data: any }>();
    repositories.workoutRepository.logSet.mockReturnValue(write.promise);
    const mounted = mount(() => useWorkoutDay('2026-08-28', false));
    await act(flush);
    let pending!: Promise<unknown>;
    await act(async () => { pending = mounted.value.handleLog('exercise-1' as any, 1, 5, 20); });
    expect(mounted.value.displayLogs).toMatchObject([{ exerciseId: 'exercise-1', reps: 5, weight: 20 }]);
    const saved = { id: 'log-1', userId: 'user-1', exerciseId: 'exercise-1', dayKey: '2026-08-28', setNumber: 1, reps: 5, weight: 20, createdAt: 1, updatedAt: 2 };
    await act(async () => { write.resolve({ data: saved }); await pending; await flush(); });
    expect(mounted.value.displayLogs).toEqual([{ exerciseId: 'exercise-1', setNumber: 1, reps: 5, weight: 20 }]);
    const failure = new Error('write failed');
    repositories.workoutRepository.logSet.mockRejectedValue(failure);
    await expect(mounted.value.handleLog('exercise-1' as any, 2, 3, 10)).rejects.toBe(failure);
    expect(mounted.value.displayLogs).toEqual([{ exerciseId: 'exercise-1', setNumber: 1, reps: 5, weight: 20 }]);
    mounted.unmount();
  });

  it('optimistically saves notes and reconciles without duplicates', async () => {
    const write = deferred<{ data: any }>();
    repositories.workoutRepository.upsertNote.mockReturnValue(write.promise);
    const mounted = mount(() => useWorkoutDay('2026-08-28', false));
    await act(flush);
    let pending!: Promise<unknown>;
    await act(async () => { pending = mounted.value.handleSaveNote('exercise-1' as any, 'done'); });
    expect(mounted.value.displayNotes).toEqual([{ exerciseId: 'exercise-1', notes: 'done' }]);
    const saved = { id: 'note-1', userId: 'user-1', exerciseId: 'exercise-1', dayKey: '2026-08-28', notes: 'done', createdAt: 1, updatedAt: 2 };
    await act(async () => { write.resolve({ data: saved }); await pending; await flush(); });
    expect(mounted.value.displayNotes).toEqual([{ exerciseId: 'exercise-1', notes: 'done' }]);
    mounted.unmount();
  });

  it.each([
    ['log', 'handleLog'],
    ['note', 'handleSaveNote'],
  ] as const)('%s keeps the newest same-key projection across reverse completion', async (kind, handler) => {
    const older = deferred<{ data: any }>();
    const newer = deferred<{ data: any }>();
    const method = kind === 'log' ? repositories.workoutRepository.logSet : repositories.workoutRepository.upsertNote;
    method.mockReturnValueOnce(older.promise).mockReturnValueOnce(newer.promise);
    const mounted = mount(() => useWorkoutDay('2026-08-28', false));
    await act(flush);
    let oldPending!: Promise<unknown>;
    let newPending!: Promise<unknown>;
    await act(async () => {
      oldPending = kind === 'log'
        ? mounted.value[handler]('exercise-1' as any, 1, 5, 20)
        : mounted.value[handler]('exercise-1' as any, 'old');
      newPending = kind === 'log'
        ? mounted.value[handler]('exercise-1' as any, 1, 8, 30)
        : mounted.value[handler]('exercise-1' as any, 'new');
    });
    expect(kind === 'log' ? mounted.value.displayLogs : mounted.value.displayNotes).toMatchObject(
      kind === 'log' ? [{ exerciseId: 'exercise-1', reps: 8, weight: 30 }] : [{ exerciseId: 'exercise-1', notes: 'new' }],
    );
    const oldData = kind === 'log'
      ? { id: 'old', exerciseId: 'exercise-1', setNumber: 1, reps: 5, weight: 20 }
      : { id: 'old', exerciseId: 'exercise-1', notes: 'old' };
    const newData = kind === 'log'
      ? { id: 'new', exerciseId: 'exercise-1', setNumber: 1, reps: 8, weight: 30 }
      : { id: 'new', exerciseId: 'exercise-1', notes: 'new' };
    await act(async () => { newer.resolve({ data: newData }); await newPending; await flush(); });
    await act(async () => { older.resolve({ data: oldData }); await oldPending; await flush(); });
    expect(kind === 'log' ? mounted.value.displayLogs : mounted.value.displayNotes).toEqual([kind === 'log'
      ? { exerciseId: 'exercise-1', setNumber: 1, reps: 8, weight: 30, side: undefined }
      : { exerciseId: 'exercise-1', notes: 'new' }]);
    mounted.unmount();
  });

  it.each([
    ['log', 'handleLog'],
    ['note', 'handleSaveNote'],
  ] as const)('%s newest failure rolls back to the older projection and stale completion cannot cross day scopes', async (kind, handler) => {
    const older = deferred<{ data: any }>();
    const newer = deferred<{ data: any }>();
    const method = kind === 'log' ? repositories.workoutRepository.logSet : repositories.workoutRepository.upsertNote;
    method.mockReturnValueOnce(older.promise).mockReturnValueOnce(newer.promise);
    let day = '2026-08-28';
    const mounted = mount(() => useWorkoutDay(day, false));
    await act(flush);
    let oldPending!: Promise<unknown>;
    let newPending!: Promise<unknown>;
    await act(async () => {
      oldPending = kind === 'log' ? mounted.value[handler]('exercise-1' as any, 1, 5, 20) : mounted.value[handler]('exercise-1' as any, 'old');
      newPending = kind === 'log' ? mounted.value[handler]('exercise-1' as any, 1, 8, 30) : mounted.value[handler]('exercise-1' as any, 'new');
    });
    await act(async () => { newer.reject(new Error('new failed')); await expect(newPending).rejects.toThrow('new failed'); await flush(); });
    expect(kind === 'log' ? mounted.value.displayLogs : mounted.value.displayNotes).toMatchObject(
      kind === 'log' ? [{ reps: 5, weight: 20 }] : [{ notes: 'old' }],
    );
    const committed = kind === 'log'
      ? { id: 'old', exerciseId: 'exercise-1', setNumber: 1, reps: 5, weight: 20 }
      : { id: 'old', exerciseId: 'exercise-1', notes: 'old' };
    await act(async () => { older.resolve({ data: committed }); await oldPending; await flush(); });
    expect(kind === 'log' ? mounted.value.displayLogs : mounted.value.displayNotes).toEqual([kind === 'log'
      ? { exerciseId: 'exercise-1', setNumber: 1, reps: 5, weight: 20, side: undefined }
      : { exerciseId: 'exercise-1', notes: 'old' }]);
    const stale = deferred<{ data: any }>();
    method.mockReturnValue(stale.promise);
    const stalePending = kind === 'log' ? mounted.value[handler]('exercise-1' as any, 2, 9, 40) : mounted.value[handler]('exercise-1' as any, 'stale');
    day = '2026-08-29';
    mounted.rerender();
    await act(flush);
    stale.resolve({ data: kind === 'log' ? { id: 'stale', exerciseId: 'exercise-1', setNumber: 2, reps: 9, weight: 40 } : { id: 'stale', exerciseId: 'exercise-1', notes: 'stale' } });
    await stalePending;
    await act(flush);
    expect(kind === 'log' ? mounted.value.displayLogs : mounted.value.displayNotes).toEqual([]);
    mounted.unmount();
  });
});

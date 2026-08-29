import { act, create } from 'react-test-renderer';
import { describe, expect, it, vi } from 'vitest';
import { createElement, useEffect } from 'react';
import { queryRuntime, useQueryRuntime } from './queryRuntime';

describe('query runtime contract', () => {
  it('coalesces, protects generations, filters scopes, serves stale snapshots, and clears', async () => {
    queryRuntime.clearAll();
    const deferred: Array<{ resolve: (value: string) => void }> = [];
    const loader = vi.fn(() => new Promise<string>((resolve) => deferred.push({ resolve })));
    const options = { userId: 'u1', scopes: ['finance_transactions'], staleTimeMs: 0 };
    const first = queryRuntime.fetch('u1:key', loader, options);
    expect(queryRuntime.fetch('u1:key', loader, options)).toBe(first);
    deferred[0].resolve('one');
    await first;
    queryRuntime.invalidate({ scopes: ['other'] });
    expect(queryRuntime.getSnapshot<string>('u1:key')?.data).toBe('one');
    const second = queryRuntime.fetch('u1:key', loader, options);
    expect(queryRuntime.getSnapshot<string>('u1:key')?.data).toBe('one');
    expect(queryRuntime.getSnapshot<string>('u1:key')?.isRefreshing).toBe(true);
    queryRuntime.invalidate({ scopes: ['finance_transactions'] });
    // The invalidation is queued behind the existing request rather than
    // starting an overlapping repository load.
    deferred[1].resolve('stale');
    await expect(second).resolves.toBe('stale');
    const third = queryRuntime.fetch('u1:key', loader, options);
    expect(loader).toHaveBeenCalledTimes(3);
    deferred[2].resolve('two');
    await expect(third).resolves.toBe('two');
    expect(queryRuntime.getSnapshot<string>('u1:key')?.data).toBe('two');
    queryRuntime.clearUser('u1');
    expect(queryRuntime.getSnapshot('u1:key')).toBeUndefined();
  });

  it('keeps user snapshots isolated and clears only the requested user', async () => {
    queryRuntime.clearAll();
    const userOneLoader = vi.fn().mockResolvedValue('one');
    const userTwoLoader = vi.fn().mockResolvedValue('two');

    await queryRuntime.fetch('u1:key', userOneLoader, { userId: 'u1', scopes: ['finance_transactions'] });
    await queryRuntime.fetch('u2:key', userTwoLoader, { userId: 'u2', scopes: ['finance_transactions'] });

    expect(queryRuntime.getSnapshot<string>('u1:key')?.data).toBe('one');
    expect(queryRuntime.getSnapshot<string>('u2:key')?.data).toBe('two');
    queryRuntime.clearUser('u1');
    expect(queryRuntime.getSnapshot('u1:key')).toBeUndefined();
    expect(queryRuntime.getSnapshot<string>('u2:key')?.data).toBe('two');
  });

  it('reflects resolved data in a subscribing hook without leaving stale loading snapshots behind', async () => {
    queryRuntime.clearAll();
    let resolveRequest!: (value: string) => void;
    const loader = vi.fn(() => new Promise<string>((resolve) => { resolveRequest = resolve; }));
    let latestSnapshot: ReturnType<typeof useQueryRuntime<string>> | undefined;

    function Probe() {
      const snapshot = useQueryRuntime<string>('hook-key', loader, { userId: 'u1', scopes: ['finance_transactions'] });
      latestSnapshot = snapshot;
      useEffect(() => {
        if (snapshot?.data) {
          // no op; the hook render itself is the regression signal.
        }
      }, [snapshot]);
      return null;
    }

    let testRenderer: ReturnType<typeof create>;

    await act(async () => {
      testRenderer = create(createElement(Probe));
      await Promise.resolve();
    });

    expect(latestSnapshot?.data).toBeUndefined();

    await act(async () => {
      resolveRequest('ready');
      await Promise.resolve();
    });

    expect(latestSnapshot?.data).toBe('ready');
    testRenderer!.unmount();
  });

  it('does not invalidate a different user key when invalidating by key', async () => {
    queryRuntime.clearAll();
    const userOneLoader = vi.fn().mockResolvedValue('one');
    const userTwoLoader = vi.fn().mockResolvedValue('two');

    await queryRuntime.fetch('u1:key', userOneLoader, { userId: 'u1', scopes: ['finance_transactions'] });
    await queryRuntime.fetch('u2:key', userTwoLoader, { userId: 'u2', scopes: ['finance_transactions'] });
    queryRuntime.invalidate({ key: 'u1:key' });

    expect(queryRuntime.getSnapshot<string>('u1:key')?.updatedAt).toBe(0);
    expect(queryRuntime.getSnapshot<string>('u2:key')?.data).toBe('two');
  });

  it('retains active subscriptions but evicts inactive entries by age', async () => {
    queryRuntime.clearAll();
    let now = 1000;
    const clock = vi.spyOn(Date, 'now').mockImplementation(() => now);
    const loader = vi.fn().mockResolvedValue('value');
    const unsubscribe = queryRuntime.subscribe('active', () => undefined);

    await queryRuntime.fetch('inactive', loader, { retentionMs: 100 });
    await queryRuntime.fetch('active', loader, { retentionMs: 100 });
    now += 101;
    await queryRuntime.fetch('new', loader, { retentionMs: 100 });

    expect(queryRuntime.getSnapshot('inactive')).toBeUndefined();
    expect(queryRuntime.getSnapshot('active')).toBeDefined();
    unsubscribe();
    clock.mockRestore();
  });

  it('does not publish or restart a request that settles after clearAll', async () => {
    queryRuntime.clearAll();
    let resolveRequest!: (value: string) => void;
    const loader = vi.fn(() => new Promise<string>((resolve) => { resolveRequest = resolve; }));
    const listener = vi.fn();

    const unsubscribe = queryRuntime.subscribe('late', listener);
    const request = queryRuntime.fetch('late', loader, { userId: 'u1' });
    queryRuntime.invalidate({ key: 'late' });
    const notificationsBeforeClear = listener.mock.calls.length;
    queryRuntime.clearAll();
    resolveRequest('stale');
    await expect(request).resolves.toBe('stale');
    await Promise.resolve();

    expect(queryRuntime.getSnapshot('late')).toBeUndefined();
    expect(loader).toHaveBeenCalledTimes(1);
    expect(listener).toHaveBeenCalledTimes(notificationsBeforeClear);
    unsubscribe();
  });
});

import React from 'react';
import TestRenderer, { act } from 'react-test-renderer';
import { describe, expect, it, vi } from 'vitest';
import { useStaleWhileRevalidate } from './useStaleWhileRevalidate';

type Deferred<T> = { promise: Promise<T>; resolve: (value: T) => void; reject: (error: unknown) => void };
const deferred = <T,>(): Deferred<T> => {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
};

function mount<T>(render: () => T) {
  let value!: T;
  function Harness() { value = render(); return null; }
  let renderer!: TestRenderer.ReactTestRenderer;
  act(() => { renderer = TestRenderer.create(React.createElement(Harness)); });
  return { get value() { return value; }, rerender: () => act(() => renderer.update(React.createElement(Harness))), unmount: () => act(() => renderer.unmount()) };
}
const flush = () => act(async () => { await Promise.resolve(); await Promise.resolve(); });

describe('useStaleWhileRevalidate', () => {
  it('initial load resolves with an empty array', async () => {
    const query = vi.fn(async () => [] as string[]);
    const hook = mount(() => useStaleWhileRevalidate(query));
    expect(hook.value.isLoading).toBe(true);
    await flush();
    expect(hook.value.data).toEqual([]);
  });

  it('accepts null as loaded data', async () => {
    const hook = mount(() => useStaleWhileRevalidate(async () => null));
    await flush();
    expect(hook.value.data).toBeNull();
    expect(hook.value.isLoading).toBe(false);
  });

  it('explicit refetch calls query again and refreshes without loading', async () => {
    const next = deferred<number>();
    const query = vi.fn().mockResolvedValueOnce(1).mockReturnValueOnce(next.promise);
    const hook = mount(() => useStaleWhileRevalidate(query));
    await flush();
    await act(async () => { void hook.value.refetch(); await Promise.resolve(); });
    expect(query).toHaveBeenCalledTimes(2);
    expect(hook.value.isRefreshing).toBe(true);
    expect(hook.value.isLoading).toBe(false);
    await act(async () => { next.resolve(2); await next.promise; });
    expect(hook.value.data).toBe(2);
  });

  it('retains data on refresh failure and calls onError with the exact error', async () => {
    const failure = new Error('failed');
    const query = vi.fn().mockResolvedValueOnce(7).mockRejectedValueOnce(failure);
    const onError = vi.fn();
    const hook = mount(() => useStaleWhileRevalidate(query, { onError }));
    await flush();
    await act(async () => { await hook.value.refetch(); });
    expect(hook.value.data).toBe(7);
    expect(hook.value.error).toBe(failure);
    expect(onError).toHaveBeenCalledWith(failure);
  });

  it('resets data and loading when resource identity changes', async () => {
    let resource = 'one';
    const second = deferred<string>();
    const query = vi.fn().mockResolvedValueOnce('one').mockReturnValueOnce(second.promise);
    const hook = mount(() => useStaleWhileRevalidate(query, { resourceKey: resource }));
    await flush();
    resource = 'two'; hook.rerender();
    expect(hook.value.data).toBeUndefined();
    expect(hook.value.isLoading).toBe(true);
    await act(async () => { second.resolve('two'); await second.promise; });
  });

  it('does not query while disabled, then loads when enabled', async () => {
    let enabled = false;
    const query = vi.fn(async () => 'ready');
    const hook = mount(() => useStaleWhileRevalidate(query, { enabled }));
    expect(query).not.toHaveBeenCalled();
    expect(hook.value.isLoading).toBe(false);
    enabled = true; hook.rerender();
    expect(hook.value.isLoading).toBe(true);
    await flush();
    expect(query).toHaveBeenCalledOnce();
    expect(hook.value.data).toBe('ready');
  });

  it('does not reuse a snapshot across users', async () => {
    let userId = 'user-a';
    const query = vi.fn(() => Promise.resolve(userId));
    const hook = mount(() => useStaleWhileRevalidate(query, {
      userId,
      queryKey: 'fitness.same-resource',
      resourceKey: 'all',
    }));

    await flush();
    expect(hook.value.data).toBe('user-a');

    userId = 'user-b';
    hook.rerender();
    expect(hook.value.data).toBeUndefined();

    await flush();
    expect(hook.value.data).toBe('user-b');
  });

  it('does not read or expose a snapshot while disabled', async () => {
    const query = vi.fn(async () => 'should-not-load');
    const hook = mount(() => useStaleWhileRevalidate(query, {
      enabled: false,
      userId: 'disabled-user',
      queryKey: 'fitness.disabled-resource',
      resourceKey: 'all',
    }));

    expect(query).not.toHaveBeenCalled();
    expect(hook.value.data).toBeUndefined();
    expect(hook.value.isLoading).toBe(false);
    expect(hook.value.isRefreshing).toBe(false);
  });

  it('hides the cached snapshot when transitioning from enabled to disabled', async () => {
    let enabled = true;
    const failure = new Error('refresh failed');
    const query = vi.fn().mockResolvedValueOnce('cached').mockRejectedValueOnce(failure);
    const hook = mount(() => useStaleWhileRevalidate(query, {
      enabled,
      userId: 'toggle-user',
      queryKey: 'fitness.toggle-resource',
      resourceKey: 'all',
    }));

    await flush();
    expect(hook.value.data).toBe('cached');

    await act(async () => { await hook.value.refetch(); });
    expect(hook.value.data).toBe('cached');
    expect(hook.value.error).toBe(failure);

    enabled = false;
    hook.rerender();
    expect(hook.value.data).toBeUndefined();
    expect(hook.value.error).toBeUndefined();
    expect(hook.value.isLoading).toBe(false);
    expect(hook.value.isRefreshing).toBe(false);
  });

  it('deduplicates an explicit refresh while the first request is in flight', async () => {
    const first = deferred<string>(); const second = deferred<string>();
    let refreshKey = 0;
    const query = vi.fn().mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    const hook = mount(() => useStaleWhileRevalidate(query, { refreshKey }));
    refreshKey = 1; hook.rerender();
    await act(async () => { first.resolve('old'); await first.promise; });
    expect(query).toHaveBeenCalledOnce();
    expect(hook.value.data).toBe('old');
  });

  it('retains data during refresh and updateData supports optimistic snapshots', async () => {
    const pending = deferred<number>();
    const query = vi.fn().mockResolvedValueOnce(1).mockReturnValueOnce(pending.promise);
    const hook = mount(() => useStaleWhileRevalidate(query));
    await flush(); act(() => hook.value.updateData(99)); expect(hook.value.data).toBe(99);
    await act(async () => { void hook.value.refetch(); await Promise.resolve(); });
    expect(hook.value.data).toBe(99); expect(hook.value.isRefreshing).toBe(true);
    hook.unmount(); pending.resolve(2); await flush();
  });
});

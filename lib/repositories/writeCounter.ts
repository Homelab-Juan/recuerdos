import { useSyncExternalStore } from 'react'
import { invalidateQueryRuntime } from '@/lib/queryRuntime'

/**
 * Table-scoped write versions for local-first reactivity.
 *
 * Every repository write (insert/update/delete) calls `bumpWriteCount()`,
 * which increments a module-level counter and notifies subscribers.  Data-reading
 * hooks add `useWriteCount()` to their `useEffect` dependency array so they
 * re-run after every write to local SQLite, keeping the UI in sync without
 * requiring a Convex round-trip or a tab switch.
 */

export type WriteScope = string | readonly string[]
const _versions = new Map<string, number>()
const _listeners = new Map<string, Set<() => void>>()
let _nextVersion = 0

function scopes(scope: WriteScope): readonly string[] {
  return typeof scope === 'string' ? [scope] : scope
}

/** Return the current version for a table (or the maximum of several tables). */
export function getWriteCount(scope: WriteScope): number {
  return Math.max(0, ...scopes(scope).map((name) => _versions.get(name) ?? 0))
}

/** Subscribe to write count changes.  Returns an unsubscribe function. */
export function subscribeToWriteCount(scope: WriteScope, listener: () => void): () => void {
  const listeners = scopes(scope).map((name) => {
    let set = _listeners.get(name)
    if (!set) { set = new Set(); _listeners.set(name, set) }
    set.add(listener)
    return [name, set] as const
  })
  return () => {
    for (const [name, set] of listeners) {
      set.delete(listener)
      if (set.size === 0) _listeners.delete(name)
    }
  }
}

/** Notify consumers that a local row in this table changed. */
export function bumpWriteCount(tableName: string): void {
  _versions.set(tableName, ++_nextVersion)
  invalidateQueryRuntime(tableName)
  for (const cb of _listeners.get(tableName) ?? []) cb()
}

/**
 * React hook that returns the current write count.
 * Components re-render automatically when the counter increments.
 */
export function useWriteCount(scope: WriteScope): number {
  return useSyncExternalStore(
    (listener) => subscribeToWriteCount(scope, listener),
    () => getWriteCount(scope),
    () => getWriteCount(scope),
  )
}

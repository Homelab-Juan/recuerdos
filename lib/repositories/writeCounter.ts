import { useSyncExternalStore } from 'react'

/**
 * Global write counter for local-first reactivity.
 *
 * Every repository write (insert/update/delete) calls `bumpWriteCount()`,
 * which increments a module-level counter and notifies subscribers.  Data-reading
 * hooks add `useWriteCount()` to their `useEffect` dependency array so they
 * re-run after every write to local SQLite, keeping the UI in sync without
 * requiring a Convex round-trip or a tab switch.
 */

let _writeCount = 0
const _listeners = new Set<() => void>()

function _notify(): void {
  for (const cb of _listeners) cb()
}

/** Return the current write version.  Starts at 0 and increments on every write. */
export function getWriteCount(): number {
  return _writeCount
}

/** Subscribe to write count changes.  Returns an unsubscribe function. */
export function subscribeToWriteCount(listener: () => void): () => void {
  _listeners.add(listener)
  return () => {
    _listeners.delete(listener)
  }
}

/** Bump the write counter — call after every local DB write. */
export function bumpWriteCount(): void {
  _writeCount++
  _notify()
}

/**
 * React hook that returns the current write count.
 * Components re-render automatically when the counter increments.
 */
export function useWriteCount(): number {
  return useSyncExternalStore(subscribeToWriteCount, getWriteCount, getWriteCount)
}

/** Opt-in, in-memory diagnostics used only by the performance baseline harness. */
export type PerformanceData = Record<string, number | string | boolean | null>
export type PerformanceEvent = { name: string; durationMs?: number; data?: PerformanceData }

type PerformanceGlobals = typeof globalThis & { __RECUERDOS_PERF__?: boolean }
const MAX_EVENTS = 1000
const marks = new Map<string, number>()
const events: PerformanceEvent[] = []

function active(): boolean {
  try {
    return (globalThis as PerformanceGlobals).__RECUERDOS_PERF__ === true ||
      // Expo inlines EXPO_PUBLIC_* values at bundle time. The global remains
      // available to harnesses which load the bundle without that transform.
      process.env.EXPO_PUBLIC_RECUERDOS_PERF === '1'
  } catch { return false }
}

function now(): number {
  try { return typeof performance?.now === 'function' ? performance.now() : Date.now() } catch { return Date.now() }
}

export function recordPerformanceEvent(event: PerformanceEvent): void {
  if (!active() || events.length >= MAX_EVENTS) return
  try {
    events.push(event)
    if (typeof console?.error === 'function') console.error('[perf-baseline]', JSON.stringify(event))
  } catch { /* diagnostics must never affect application work */ }
}

export function getPerformanceEvents(): readonly PerformanceEvent[] { return events.slice() }

/** Records a marker at most once for the lifetime of this JS bundle. */
export function markPerformanceOnce(name: string, data?: PerformanceData): boolean {
  if (!active() || marks.has(name)) return false
  const timestamp = now()
  marks.set(name, timestamp)
  recordPerformanceEvent({ name, data: { js: true, ...data } })
  return true
}

/** Measures two one-shot markers, without throwing when either is absent. */
export function measurePerformanceOnce(name: string, start: string, end: string, data?: PerformanceData): void {
  if (!active()) return
  const startedAt = marks.get(start)
  const finishedAt = marks.get(end)
  if (startedAt === undefined || finishedAt === undefined) return
  recordPerformanceEvent({ name, durationMs: Math.max(0, finishedAt - startedAt), data: { js: true, ...data } })
}

export async function measurePerformance<T>(name: string, operation: () => Promise<T>, data?: PerformanceData): Promise<T> {
  if (!active()) return operation()
  const startedAt = now()
  try { return await operation() } finally { recordPerformanceEvent({ name, durationMs: Math.max(0, now() - startedAt), data }) }
}

export function measurePerformanceSync<T>(name: string, operation: () => T, data?: PerformanceData): T {
  if (!active()) return operation()
  const startedAt = now()
  try { return operation() } finally { recordPerformanceEvent({ name, durationMs: Math.max(0, now() - startedAt), data }) }
}

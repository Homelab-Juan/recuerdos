import Constants from 'expo-constants'
import { eq } from 'drizzle-orm'
import { syncLogs, syncMeta } from '@/lib/db/schema'
import { getDb } from '@/lib/db/driver'
import { generateId } from './idGenerator'
import { getItem, setItem } from '@/lib/kvStore'

export type SyncLogLevel = 'debug' | 'info' | 'warn' | 'error'
export type SyncTrigger = 'interval' | 'watermark' | 'appstate' | 'manual' | 'enqueue' | 'restore'

export interface SyncLogEntry {
  level: SyncLogLevel
  event: string
  trigger?: SyncTrigger
  tableName?: string
  recordId?: string
  data?: Record<string, unknown>
}

export interface SyncLogRow {
  id: string
  cycleId: string
  ts: number
  level: SyncLogLevel
  event: string
  trigger?: SyncTrigger | null
  tableName?: string | null
  recordId?: string | null
  data?: string | null
  clientId: string
  appVersion?: string | null
}

const DEBUG_KEY = 'sync.log.debugEnabled'
const CLIENT_ID_KEY = 'clientId'
const CLOCK_OFFSET_KEY = 'serverClockOffsetMs'

let currentCycleId: string | null = null
let cachedClientId: string | null = null
let sink: ((row: SyncLogRow) => void | Promise<void>) | null = null

export type CycleStatKey = 'pushed' | 'pulled' | 'rejectedCount'

// Per-cycle outcome stats, accumulated by the engine via addCycleStat and
// merged into cycle_complete by runSyncCycle. Counts only — never payload values.
const cycleStats: Record<CycleStatKey, number> = {
  pushed: 0,
  pulled: 0,
  rejectedCount: 0,
}

function resetCycleStats(): void {
  cycleStats.pushed = 0
  cycleStats.pulled = 0
  cycleStats.rejectedCount = 0
}

export function addCycleStat(key: CycleStatKey, delta: number): void {
  try {
    if (typeof delta !== 'number' || !Number.isFinite(delta)) return
    cycleStats[key] = Math.max(0, cycleStats[key] + delta)
  } catch {
    // The stats accumulator must never throw to its callers.
  }
}

export function getCycleId(): string | null {
  return currentCycleId
}

export function setSyncLogSink(
  next: ((row: SyncLogRow) => void | Promise<void>) | null,
): void {
  sink = next
}

export function setDebugEnabled(enabled: boolean): void {
  try {
    setItem(DEBUG_KEY, enabled)
  } catch {
    // Toggle failure is non-fatal; logger must never throw.
  }
}

function isDebugEnabled(): boolean {
  try {
    return getItem<boolean>(DEBUG_KEY) === true
  } catch {
    return false
  }
}

export function logSyncEvent(entry: SyncLogEntry): void {
  try {
    if (entry.level === 'debug' && !isDebugEnabled()) return
    // Capture the ambient cycle id and timestamp synchronously — emit() is
    // async, and runSyncCycle clears the ambient id in its finally block.
    const cycleId = getCycleId() ?? ''
    const ts = Date.now()
    void emit(entry, cycleId, ts)
  } catch {
    // The logger must never throw to its callers.
  }
}

async function emit(entry: SyncLogEntry, cycleId: string, ts: number): Promise<void> {
  try {
    const clientId = await readClientId()
    const row: SyncLogRow = {
      id: generateId(),
      cycleId,
      ts,
      level: entry.level,
      event: entry.event,
      clientId,
      appVersion: readAppVersion(),
    }
    if (entry.trigger) row.trigger = entry.trigger
    if (entry.tableName) row.tableName = entry.tableName
    if (entry.recordId) row.recordId = entry.recordId
    if (entry.data) row.data = JSON.stringify(entry.data)

    mirrorToConsole(row)

    if (sink) {
      try {
        await sink(row)
      } catch {
        // Sink failures must never propagate into the sync path.
      }
    }

    await persist(row)
  } catch {
    // Internal errors are swallowed — logging must never break sync.
  }
}

async function persist(row: SyncLogRow): Promise<void> {
  const db = await getDb()
  await db.insert(syncLogs).values(row)
}

export async function readClientId(): Promise<string> {
  if (cachedClientId) return cachedClientId
  const db = await getDb()
  const existing = await db
    .select()
    .from(syncMeta)
    .where(eq(syncMeta.key, CLIENT_ID_KEY))
    .get()
  if (existing?.value) {
    cachedClientId = existing.value
    return existing.value
  }
  const id = generateId()
  try {
    await db.insert(syncMeta).values({ key: CLIENT_ID_KEY, value: id })
  } catch {
    // Persisting the generated id is best-effort; cache it regardless.
  }
  cachedClientId = id
  return id
}

export async function getServerClockOffsetMs(): Promise<number | null> {
  try {
    const db = await getDb()
    const existing = await db
      .select()
      .from(syncMeta)
      .where(eq(syncMeta.key, CLOCK_OFFSET_KEY))
      .get()
    if (!existing) return null
    const offset = Number(existing.value)
    return Number.isFinite(offset) ? offset : null
  } catch {
    return null
  }
}

export async function runSyncCycle<T>(
  trigger: SyncTrigger,
  fn: () => Promise<T>,
): Promise<T> {
  if (currentCycleId) {
    if (__DEV__) {
      try {
        console.warn('[sync-log] nested sync cycle attempt — reusing cycle', currentCycleId)
      } catch {
        // Console mirror is best-effort; never throw.
      }
    }
    return await fn()
  }

  currentCycleId = generateId()
  resetCycleStats()
  const startedAt = Date.now()
  try {
    logSyncEvent({
      level: 'info',
      event: 'cycle_start',
      trigger,
      data: { trigger, clockOffsetMs: await getServerClockOffsetMs() },
    })
    const result = await fn()
    logSyncEvent({
      level: 'info',
      event: 'cycle_complete',
      trigger,
      data: {
        durationMs: Date.now() - startedAt,
        pushed: cycleStats.pushed,
        pulled: cycleStats.pulled,
        rejectedCount: cycleStats.rejectedCount,
      },
    })
    return result
  } catch (err) {
    logSyncEvent({
      level: 'error',
      event: 'cycle_error',
      trigger,
      data: { message: sanitizeError(err) },
    })
    throw err
  } finally {
    currentCycleId = null
    resetCycleStats()
  }
}

function sanitizeError(err: unknown): string {
  if (err instanceof Error) return err.message
  if (typeof err === 'string') return err
  try {
    return JSON.stringify(err)
  } catch {
    return String(err)
  }
}

export function readAppVersion(): string | null {
  try {
    return Constants.expoConfig?.version ?? null
  } catch {
    return null
  }
}

function mirrorToConsole(row: SyncLogRow): void {
  if (!__DEV__) return
  try {
    console.log(
      '[sync-log]',
      row.level,
      row.event,
      {
        cycleId: row.cycleId,
        trigger: row.trigger ?? undefined,
        tableName: row.tableName ?? undefined,
        recordId: row.recordId ?? undefined,
        appVersion: row.appVersion ?? undefined,
        data: row.data ? JSON.parse(row.data) : undefined,
      },
    )
  } catch {
    // Console mirror is best-effort; never break logging because of it.
  }
}
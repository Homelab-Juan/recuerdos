import { and, asc, eq, gte, inArray } from 'drizzle-orm'
import type { SQL } from 'drizzle-orm'
import { syncLogs } from '@/lib/db/schema'
import { getDb } from '@/lib/db/driver'
import { getServerClockOffsetMs, readAppVersion, readClientId } from './logger'
import type { SyncLogLevel } from './logger'

type SyncLogSelectRow = typeof syncLogs.$inferSelect

export interface SyncLogExportOptions {
  since?: number
  errorsOnly?: boolean
  cycleId?: string
  maxLines?: number
}

export interface RecentCycleListOptions {
  since?: number
  errorsOnly?: boolean
  cycleId?: string
}

export interface RecentCycle {
  cycleId: string
  trigger: string
  startedAt: number
  outcome: 'ok' | 'error'
  durationMs: number | null
  errorCount: number
}

const DEFAULT_MAX_LINES = 5000
const DEFAULT_CYCLE_LIMIT = 20

export async function exportSyncLogsToNdjson(
  opts: SyncLogExportOptions = {},
): Promise<string> {
  const db = await getDb()

  const conditions: SQL[] = []
  if (opts.since) conditions.push(gte(syncLogs.ts, opts.since))
  if (opts.errorsOnly) conditions.push(inArray(syncLogs.level, ['warn', 'error']))
  if (opts.cycleId) conditions.push(eq(syncLogs.cycleId, opts.cycleId))

  const rows = await db
    .select()
    .from(syncLogs)
    .where(and(...conditions))
    .orderBy(asc(syncLogs.ts))
    .limit(opts.maxLines ?? DEFAULT_MAX_LINES)
    .all()

  const header = {
    event: 'export_header',
    exportedAt: Date.now(),
    clientId: await readClientId(),
    appVersion: readAppVersion(),
    filter: buildFilterLabel(opts),
    totalLines: rows.length,
    clockOffsetMs: await getServerClockOffsetMs(),
  }

  const lines = [JSON.stringify(header)]
  for (const row of rows) {
    lines.push(JSON.stringify(serializeRow(row)))
  }
  return lines.join('\n')
}

export async function listRecentSyncCycles(
  limit = DEFAULT_CYCLE_LIMIT,
  opts: RecentCycleListOptions = {},
): Promise<RecentCycle[]> {
  const db = await getDb()
  const rows = await db.select().from(syncLogs).orderBy(asc(syncLogs.ts)).all()

  const byCycle = new Map<string, AggregatedCycle>()
  for (const row of rows) {
    if (opts.since != null && row.ts < opts.since) continue
    if (opts.cycleId != null && row.cycleId !== opts.cycleId) continue

    let agg = byCycle.get(row.cycleId)
    if (!agg) {
      agg = {
        cycleId: row.cycleId,
        trigger: 'unknown',
        startedAt: 0,
        hasCycleError: false,
        durationMs: null,
        errorCount: 0,
      }
      byCycle.set(row.cycleId, agg)
    }
    if (row.event === 'cycle_start') {
      agg.trigger = row.trigger ?? 'unknown'
      agg.startedAt = row.ts
    } else if (row.event === 'cycle_complete') {
      agg.durationMs = parseDurationMs(row.data)
    } else if (row.event === 'cycle_error') {
      agg.hasCycleError = true
    }
    if (row.level === 'error') agg.errorCount += 1
  }

  let cycles = [...byCycle.values()]
  if (opts.errorsOnly) cycles = cycles.filter((c) => c.hasCycleError)
  cycles.sort((a, b) => b.startedAt - a.startedAt)
  return cycles.slice(0, limit).map((c) => ({
    cycleId: c.cycleId,
    trigger: c.trigger,
    startedAt: c.startedAt,
    outcome: c.hasCycleError ? 'error' : 'ok',
    durationMs: c.durationMs,
    errorCount: c.errorCount,
  }))
}

interface AggregatedCycle {
  cycleId: string
  trigger: string
  startedAt: number
  hasCycleError: boolean
  durationMs: number | null
  errorCount: number
}

function buildFilterLabel(opts: SyncLogExportOptions): string {
  const parts: string[] = []
  if (opts.since) parts.push(`since:${opts.since}`)
  if (opts.errorsOnly) parts.push('errors-only')
  if (opts.cycleId) parts.push(`cycle:${opts.cycleId}`)
  return parts.length > 0 ? parts.join('+') : 'all'
}

function serializeRow(row: SyncLogSelectRow): Record<string, unknown> {
  return {
    id: row.id,
    cycleId: row.cycleId,
    ts: row.ts,
    level: row.level as SyncLogLevel,
    event: row.event,
    trigger: row.trigger ?? null,
    tableName: row.tableName ?? null,
    recordId: row.recordId ?? null,
    data: parseData(row.data),
    clientId: row.clientId,
    appVersion: row.appVersion ?? null,
  }
}

function parseData(raw: string | null | undefined): unknown {
  if (raw == null) return null
  try {
    return JSON.parse(raw)
  } catch {
    return raw
  }
}

function parseDurationMs(raw: string | null | undefined): number | null {
  if (raw == null) return null
  try {
    const parsed = JSON.parse(raw) as { durationMs?: unknown }
    if (parsed && typeof parsed === 'object' && typeof parsed.durationMs === 'number') {
      return parsed.durationMs
    }
    return null
  } catch {
    return null
  }
}
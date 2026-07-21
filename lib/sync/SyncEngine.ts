import { and, eq, inArray } from 'drizzle-orm'
import { syncQueue, syncMeta } from '@/lib/db/schema'
import { getDb } from '@/lib/db/driver'
import { TABLE_MAP } from './tableMap'
import { rebuildFinanceAccountBalances, rebuildFinanceMonthlySummaries } from '@/lib/repositories/finance/triggers'
import type { SyncProvider, SyncChange, SyncResult, PullResult } from './SyncProvider'
import type { RestoreStage } from './restoreState'

type Listener = () => void

// Tables with text-based primary keys — the Convex _id must be stored as the local PK `id`
const TEXT_ID_TABLES = new Set([
  'fitness_routines',
  'fitness_exercises',
  'fitness_calendar_assignments',
  'fitness_workout_logs',
  'fitness_exercise_notes',
  'fitness_workouts',
  'health_trackers',
  'health_events',
  'health_tracker_items',
  'finance_budgets',
  'finance_budget_rules',
  'finance_goals',
  'finance_savings',
  'finance_loan_rate_periods',
  'finance_loan_amortization_events',
  'finance_monthly_summaries',
  'finance_split_items',
  'finance_notifications',
])

// Web SQLite can store omitted/undefined JSON-mode text columns as an empty
// string, which Drizzle's SQLiteTextJson then fails to parse. Ensure every
// JSON-mode text column has a real value before we write it.
function isJsonTextColumn(col: unknown): col is { columnType: 'SQLiteTextJson' } {
  return (
    col !== null &&
    typeof col === 'object' &&
    'columnType' in col &&
    (col as { columnType: string }).columnType === 'SQLiteTextJson'
  )
}

function normalizeJsonTextColumns(
  table: any,
  record: Record<string, unknown>,
): Record<string, unknown> {
  const out: Record<string, unknown> = { ...record }
  for (const key of Object.keys(table)) {
    const col = table[key]
    if (!isJsonTextColumn(col)) continue
    const value = out[key]
    if (value === undefined || value === '') {
      out[key] = null
    }
  }
  return out
}

const BATCH_SIZE = 50
const RETRY_LIMIT = 3
const RETRY_BACKOFF_MS = [1000, 5000, 30000]

export class SyncEngine {
  private provider: SyncProvider
  private intervalId: ReturnType<typeof setInterval> | null = null
  private unsubscribe?: () => void
  private isSyncingGetter: boolean = false
  private listeners = new Set<Listener>()
  private onProgress?: (info: { pulled: number; stage: string }) => void

  constructor(provider: SyncProvider) {
    this.provider = provider
  }

  setProgressCallback(cb: (info: { pulled: number; stage: string }) => void): void {
    this.onProgress = cb
  }

  async start(intervalMs: number): Promise<void> {
    if (this.provider.isOnline()) {
      // If lastPulledAt is '0' or missing, a full restore (pullAll) will handle
      // the initial data pull — skip the redundant sync here.
      const shouldSkip = await this.hasNeverSynced()
      if (!shouldSkip) {
        await this.sync()
      }
    }

    this.unsubscribe = this.provider.subscribe(() => {
      if (this.provider.isOnline()) {
        this.sync()
      }
    })

    this.intervalId = setInterval(() => {
      if (this.provider.isOnline()) {
        this.sync()
      }
    }, intervalMs)
  }

  stop(): void {
    if (this.intervalId !== null) {
      clearInterval(this.intervalId)
      this.intervalId = null
    }
    this.unsubscribe?.()
    this.unsubscribe = undefined
  }

  /**
   * True when no data has ever been synced (fresh install or DB reset).
   * In this case start() skips its initial sync because pullAll() will
   * handle the full pull during the restore flow.
   */
  private async hasNeverSynced(): Promise<boolean> {
    try {
      const db = await getDb()
      const meta = await db
        .select()
        .from(syncMeta)
        .where(eq(syncMeta.key, 'lastPulledAt'))
        .get()
      return !meta || meta.value === '0'
    } catch {
      return true
    }
  }

  private setSyncing(value: boolean): void {
    if (this.isSyncingGetter === value) return
    this.isSyncingGetter = value
    for (const cb of this.listeners) cb()
  }

  async sync(): Promise<void> {
    if (this.isSyncingGetter || !this.provider.isOnline()) return
    this.setSyncing(true)
    try {
      await this.push()
      await this.pull()
    } finally {
      this.setSyncing(false)
    }
  }

  /**
   * Whether the engine is currently pushing or pulling. Read directly from
   * the singleton for synchronous consumption; subscribe for changes.
   */
  get isSyncing(): boolean {
    return this.isSyncingGetter
  }

  /**
   * Subscribe to sync-in-flight transitions. Returns an unsubscribe
   * function. The callback fires synchronously on every transition.
   */
  subscribeIsSyncing(listener: Listener): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  async pullAll(onStage?: (stage: RestoreStage) => void): Promise<void> {
    // Wait for any in-progress sync to finish, then block new ones.
    while (this.isSyncingGetter) {
      await new Promise((r) => setTimeout(r, 100))
    }
    this.setSyncing(true)
    try {
      // Reset lastPulledAt so the full sync starts from scratch.
      const db = await getDb()
      const existing = await db
        .select()
        .from(syncMeta)
        .where(eq(syncMeta.key, 'lastPulledAt'))
        .get()
      if (existing) {
        await db.update(syncMeta)
          .set({ value: '0' })
          .where(eq(syncMeta.key, 'lastPulledAt'))
      } else {
        await db.insert(syncMeta).values({ key: 'lastPulledAt', value: '0' })
      }

      onStage?.('downloading')
      await this.pull()

      onStage?.('finalizing')
    } finally {
      this.setSyncing(false)
    }
  }

  async push(): Promise<void> {
    const db = await getDb()
    const pending = await db
      .select()
      .from(syncQueue)
      .where(eq(syncQueue.status, 'pending'))
      .limit(BATCH_SIZE)
      .all()

    if (pending.length === 0) return

    const changes: SyncChange[] = pending.map((row) => ({
      tableName: row.tableName,
      recordId: row.recordId,
      operation: row.operation as 'insert' | 'update' | 'delete',
      payload: row.payload,
      clientId: row.clientId,
      clientTimestamp: row.clientTimestamp,
    }))

    const result: SyncResult = await this.provider.push(changes)

    const acceptedIds: string[] = []

    for (const row of pending) {
      if (result.accepted.includes(row.id)) {
        acceptedIds.push(row.id)
      } else if (result.rejected.includes(row.id)) {
        const newRetryCount = row.retryCount + 1
        if (newRetryCount >= RETRY_LIMIT) {
          await db
            .update(syncQueue)
            .set({ status: 'conflict', retryCount: newRetryCount, lastError: 'retry_limit_exceeded' })
            .where(eq(syncQueue.id, row.id))
        } else {
          await db
            .update(syncQueue)
            .set({
              retryCount: newRetryCount,
              status: 'pending',
              lastError: 'conflict',
            })
            .where(eq(syncQueue.id, row.id))
        }
      }
      // Row not in either list: leave it as pending for the next cycle
      // (shouldn't happen in practice, but safe fallback).
    }

    if (acceptedIds.length > 0) {
      await db
        .update(syncQueue)
        .set({ status: 'synced' })
        .where(inArray(syncQueue.id, acceptedIds))
    }
  }

  private async pull(): Promise<void> {
    const db = await getDb()
    const meta = await db
      .select()
      .from(syncMeta)
      .where(eq(syncMeta.key, 'lastPulledAt'))
      .get()

    const since = meta ? parseInt(meta.value, 10) : 0

    let cursor: string | null = null
    let hasMore = true
    let totalPulled = 0
    let pulledFinanceTransactions = false

    while (hasMore) {
      let result: PullResult
      try {
        result = await this.provider.pull(since, cursor ?? undefined)
      } catch (e) {
        console.error('[sync] pull failed:', e)
        throw e
      }

      if (result.changes.length > 0) {
        const hadFinance = await this.applyPulledRecords(result.changes)
        if (hadFinance) pulledFinanceTransactions = true
        totalPulled += result.changes.length
      }

      cursor = result.cursor
      hasMore = result.hasMore

      // Update lastPulledAt incrementally after each page so partial syncs
      // don't re-pull everything on restart.
      const existing = await db
        .select()
        .from(syncMeta)
        .where(eq(syncMeta.key, 'lastPulledAt'))
        .get()

      if (existing) {
        await db
          .update(syncMeta)
          .set({ value: String(result.timestamp) })
          .where(eq(syncMeta.key, 'lastPulledAt'))
      } else {
        await db
          .insert(syncMeta)
          .values({ key: 'lastPulledAt', value: String(result.timestamp) })
      }

      this.onProgress?.({ pulled: totalPulled, stage: 'pulling' })

      // Yield to UI thread between pages
      if (hasMore) await new Promise((r) => setTimeout(r, 50))
    }

    if (pulledFinanceTransactions) {
      const rebuildDb = await getDb()
      await rebuildFinanceAccountBalances(rebuildDb)
      await rebuildFinanceMonthlySummaries(rebuildDb)
    }
  }

  private async applyPulledRecords(changes: SyncChange[]): Promise<boolean> {
    const db = await getDb()
    const now = Date.now()
    let hasFinanceTransactions = false

    for (const change of changes) {
      if (change.tableName === 'finance_transactions') {
        hasFinanceTransactions = true
      }

      const mapping = TABLE_MAP[change.tableName]
      if (!mapping) {
        console.warn(`[sync] unknown table: ${change.tableName}`)
        continue
      }

      const { table, idColumn } = mapping
      const convexId = change.recordId
      const payload = { ...(change.payload as Record<string, unknown>) }

      // Strip system fields from the payload that we manage locally
      const convexCreatedAt = payload._creationTime as number | undefined
      delete payload._id // Convex internal ID — stored in convexId
      delete payload._creationTime // Convex internal timestamp

      // Inject createdAt/updatedAt for tables that have them in Drizzle
      // but not in the Convex schema (fitness tables, etc.)
      if (payload.createdAt === undefined) {
        payload.createdAt = convexCreatedAt ?? now
      }
      if (payload.updatedAt === undefined) {
        payload.updatedAt = now
      }

      let existing
      if (change.tableName === 'finance_monthly_summaries') {
        // This table uses (userId, monthKey) as its local PK, not convexId
        const uid = payload.userId as string | undefined
        const mk = payload.monthKey as string | undefined
        if (uid && mk) {
          existing = await db
            .select({ id: table.id })
            .from(table)
            .where(and(eq((table as any).userId, uid), eq((table as any).monthKey, mk)))
            .get()
        }
      } else {
        existing = await db
          .select({ id: table[idColumn] })
          .from(table)
          .where(eq(table[idColumn], convexId))
          .get()
      }

      if (existing) {
        // Update: server wins (last-write-wins).
        // IMPORTANT: Do NOT overwrite the local 'id' column.
        // Only update domain fields and syncedAt.
        const { id: _dropId, ...domainFields } = payload
        const normalizedDomainFields = normalizeJsonTextColumns(table, domainFields)
        const matchCol = change.tableName === 'finance_monthly_summaries' ? table.id : table[idColumn]
        const matchVal = change.tableName === 'finance_monthly_summaries' ? existing.id : convexId
        await db
          .update(table)
          .set({ ...normalizedDomainFields, syncedAt: now })
          .where(eq(matchCol, matchVal))
      } else {
        // Insert: use the payload's id if present (client-generated UUID),
        // or let SQLite auto-generate for integer PK tables.
        // Set convexId for future match lookups (skip for tables where
        // idColumn === 'id', meaning the Convex _id IS the local PK).
        const isTextId = TEXT_ID_TABLES.has(change.tableName)
        const insertData: Record<string, unknown> = {
          ...payload,
          syncedAt: now,
        }
        if (idColumn !== 'id') {
          insertData.convexId = convexId
        }
        // For text-PK tables, the Convex _id serves as the local PK
        if (isTextId) {
          insertData.id = convexId
        }
        // finance_monthly_summaries uses userId_monthKey as its local PK
        // to match the trigger format, avoiding duplicate rows
        if (change.tableName === 'finance_monthly_summaries') {
          const uid = insertData.userId as string
          const mk = insertData.monthKey as string
          if (uid && mk) {
            insertData.id = `${uid}_${mk}`
          }
        }
        const normalizedInsertData = normalizeJsonTextColumns(table, insertData)
        await db.insert(table).values(normalizedInsertData)
      }
    }

    return hasFinanceTransactions
  }
}

let _instance: SyncEngine | null = null

export function getSyncEngine(): SyncEngine | null {
  return _instance
}

export function setSyncEngine(engine: SyncEngine): void {
  _instance = engine
}
import { and, eq, inArray } from 'drizzle-orm'
import { syncQueue, syncMeta } from '@/lib/db/schema'
import { getDb } from '@/lib/db/driver'
import { TABLE_MAP } from './tableMap'
import { recordIdMapping } from './syncIdMap'
import { bumpWriteCount } from '@/lib/repositories/writeCounter'
import type { SyncProvider, SyncChange, SyncResult } from './SyncProvider'
import type { RestoreStage } from './restoreState'
import { logSyncEvent, runSyncCycle, addCycleStat, type SyncTrigger } from './logger'
import { measurePerformance } from '@/lib/performance/diagnostics'

type Listener = () => void

/**
 * Domain-owned post-pull hook (domain-coupling facade).
 *
 * Runs after a pull's pages are applied, with the live set of changed
 * tables. Hooks may add derived tables (e.g. finance rebuilds add their
 * balance/summary tables) so write-count subscribers refresh. The engine
 * never names a domain here — composition roots register hooks.
 */
export type PostPullHook = (
  db: Awaited<ReturnType<typeof getDb>>,
  changedTables: Set<string>,
) => Promise<void>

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
  'user_preferences',
  'finance_wealth_allocations',
  'finance_investment_groups',
  'finance_investment_assets',
  'finance_emergency_funds',
  'finance_emergency_fund_allocations',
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

// Cap for per-record logging series: at most 50 individual rows, then one aggregate.
const PER_RECORD_LOG_CAP = 50

// Truncate ids to a short prefix so logs stay compact and never leak full ids.
function shortId(id: string): string {
  return id.length <= 8 ? id : id.slice(0, 8)
}

// Reduce an unknown thrown value to a loggable, PII-free string.
function sanitizeErrorMessage(err: unknown): string {
  if (err instanceof Error) return err.message
  if (typeof err === 'string') return err
  try {
    return JSON.stringify(err)
  } catch {
    return String(err)
  }
}

// Pull cursor overlap: query from up to five minutes before the stored
// cursor so a write whose server timestamp lands just before the persisted
// `lastPulledAt` is not skipped by the next `.gte("updatedAt", since)` query.
const PULL_OVERLAP_MS = 300_000

export class SyncEngine {
  private provider: SyncProvider
  private intervalId: ReturnType<typeof setInterval> | null = null
  private unsubscribe?: () => void
  private isSyncingGetter: boolean = false
  private stopped: boolean = false
  private listeners = new Set<Listener>()
  private onProgress?: (info: { pulled: number; stage: string }) => void
  private drainPromise: Promise<void> | null = null
  private pendingPush = false
  private pendingSyncTrigger: SyncTrigger | null = null
  private pendingRestore: { onStage?: (stage: RestoreStage) => void } | null = null
  private watermarkTimeout: ReturnType<typeof setTimeout> | null = null
  private postPullHooks: PostPullHook[]

  constructor(provider: SyncProvider, postPullHooks: PostPullHook[] = []) {
    this.provider = provider
    this.postPullHooks = postPullHooks
  }

  setProgressCallback(cb: (info: { pulled: number; stage: string }) => void): void {
    this.onProgress = cb
  }

  async start(intervalMs: number): Promise<void> {
    this.stopped = false

    if (this.provider.isOnline()) {
      const shouldSkip = await this.hasNeverSynced()
      if (!shouldSkip) {
        await this.sync()
      }
    }

    // Guard: if stop() was called during the initial sync (e.g. React cleanup
    // during HMR or Strict Mode), don't set up subscription/interval on an
    // orphaned engine. This prevents leaked intervals from accumulating.
    if (this.stopped) return

    this.unsubscribe = this.provider.subscribe(() => {
      if (this.stopped) {
        logSyncEvent({ level: 'info', event: 'cycle_skip', trigger: 'watermark', data: { reason: 'engine stopped' } })
        return
      }
      if (!this.provider.isOnline()) {
        logSyncEvent({ level: 'info', event: 'cycle_skip', trigger: 'watermark', data: { reason: 'offline' } })
        return
      }
      // Debounce slightly: active-budget changes and other rapid mutations
      // can fire the watermark while local repository writes and React
      // re-renders are still hitting SQLite. A short delay lets those
      // operations complete before the sync push starts.
      if (this.watermarkTimeout !== null) {
        clearTimeout(this.watermarkTimeout)
      }
      this.watermarkTimeout = setTimeout(() => {
        this.watermarkTimeout = null
        if (this.stopped) {
          logSyncEvent({ level: 'info', event: 'cycle_skip', trigger: 'watermark', data: { reason: 'engine stopped' } })
          return
        }
        if (this.provider.isOnline()) {
          this.sync('watermark')
        } else {
          logSyncEvent({ level: 'info', event: 'cycle_skip', trigger: 'watermark', data: { reason: 'offline' } })
        }
      }, 250)
    })

    this.intervalId = setInterval(() => {
      if (this.provider.isOnline()) {
        this.sync('interval')
      }
    }, intervalMs)
  }

  stop(): void {
    this.stopped = true
    if (this.intervalId !== null) {
      clearInterval(this.intervalId)
      this.intervalId = null
    }
    if (this.watermarkTimeout !== null) {
      clearTimeout(this.watermarkTimeout)
      this.watermarkTimeout = null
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

  async sync(trigger: SyncTrigger = 'manual'): Promise<void> {
    if (this.stopped) {
      logSyncEvent({ level: 'info', event: 'cycle_skip', trigger, data: { reason: 'engine stopped' } })
      return
    }
    if (!this.provider.isOnline()) {
      logSyncEvent({ level: 'info', event: 'cycle_skip', trigger, data: { reason: 'offline' } })
      return
    }
    this.pendingSyncTrigger ??= trigger
    await this.drain()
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
    if (this.stopped) return
    this.pendingRestore = { onStage }
    await this.drain()
  }

  async push(): Promise<void> {
    if (this.stopped) return
    if (!this.provider.isOnline()) return
    this.pendingPush = true
    await this.drain()
  }

  /**
   * The single gate for all sync work. Requests arriving while a provider call
   * is in flight only set a flag; the loop observes it and runs the coalesced
   * work after the current cycle. In particular, a watermark notification is
   * never lost just because an interval or enqueue push is already running.
   */
  private async drain(): Promise<void> {
    if (this.drainPromise) return this.drainPromise

    this.drainPromise = (async () => {
      this.setSyncing(true)
      try {
        while (!this.stopped && (this.pendingRestore || this.pendingSyncTrigger || this.pendingPush)) {
          if (this.pendingRestore) {
            const restore = this.pendingRestore
            this.pendingRestore = null
            await this.runRestore(restore.onStage)
            continue
          }
          const trigger = this.pendingSyncTrigger
          if (trigger) {
            this.pendingSyncTrigger = null
            // A full cycle always starts with doPush(), so an enqueue request
            // already waiting in the drain is satisfied by this cycle.
            this.pendingPush = false
            await runSyncCycle(trigger, async () => {
              if (this.stopped) return
              await measurePerformance('sync.push', () => this.doPush())
              if (this.stopped) return
              await measurePerformance('sync.pull', () => this.pull())
            })
            continue
          }
          this.pendingPush = false
          await runSyncCycle('enqueue', () => measurePerformance('sync.push', () => this.doPush()))
        }
      } finally {
        this.setSyncing(false)
        this.drainPromise = null
      }
    })()
    return this.drainPromise
  }

  private async runRestore(onStage?: (stage: RestoreStage) => void): Promise<void> {
    await runSyncCycle('restore', async () => {
      const db = await getDb()
      const existing = await db.select().from(syncMeta).where(eq(syncMeta.key, 'lastPulledAt')).get()
      if (existing) {
        await db.update(syncMeta).set({ value: '0' }).where(eq(syncMeta.key, 'lastPulledAt'))
      } else {
        await db.insert(syncMeta).values({ key: 'lastPulledAt', value: '0' })
      }
      onStage?.('downloading')
      await this.pull()
      onStage?.('finalizing')
    })
  }

  private async doPush(): Promise<void> {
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

    // PII-safe payload summary: key names only, never values.
    const payloadKeysSummary = Array.from(
      new Set(
        changes.flatMap((c) =>
          typeof c.payload === 'string'
            ? ['<encrypted>']
            : Object.keys(c.payload as object),
        ),
      ),
    ).sort()

    logSyncEvent({
      level: 'info',
      event: 'push_batch_start',
      data: { count: changes.length, payloadKeys: payloadKeysSummary },
    })

    const result: SyncResult = await this.provider.push(changes)

    logSyncEvent({
      level: 'info',
      event: 'push_result',
      data: { accepted: result.accepted.length, rejected: result.rejected.length },
    })

    addCycleStat('pushed', result.accepted.length)
    addCycleStat('rejectedCount', result.rejected.length)

    const acceptedIds: string[] = []
    const seenRecordIds = new Set<string>()
    let rejectedLogCount = 0

    for (const row of pending) {
      if (seenRecordIds.has(row.recordId)) continue
      seenRecordIds.add(row.recordId)

      if (result.accepted.includes(row.recordId)) {
        // Mark ALL rows with this recordId as accepted (handles duplicates)
        for (const r of pending) {
          if (r.recordId === row.recordId) acceptedIds.push(r.id)
        }
      } else if (result.rejected.includes(row.recordId)) {
        rejectedLogCount++
        const newRetryCount = row.retryCount + 1
        if (rejectedLogCount <= PER_RECORD_LOG_CAP) {
          logSyncEvent({
            level: 'warn',
            event: 'push_rejected',
            tableName: row.tableName,
            recordId: shortId(row.recordId),
            data: { retryCount: row.retryCount },
          })
        }
        if (newRetryCount >= RETRY_LIMIT) {
          logSyncEvent({
            level: 'error',
            event: 'push_retry_limit_exceeded',
            tableName: row.tableName,
            recordId: shortId(row.recordId),
          })
        }
        for (const r of pending) {
          if (r.recordId !== row.recordId) continue
          if (newRetryCount >= RETRY_LIMIT) {
            await db
              .update(syncQueue)
              .set({ status: 'conflict', retryCount: newRetryCount, lastError: 'retry_limit_exceeded' })
              .where(eq(syncQueue.id, r.id))
          } else {
            await db
              .update(syncQueue)
              .set({
                retryCount: newRetryCount,
                status: 'pending',
                lastError: 'conflict',
              })
              .where(eq(syncQueue.id, r.id))
          }
        }
      }
      // Row not in either list: leave it as pending for the next cycle
      // (shouldn't happen in practice, but safe fallback).
    }

    if (rejectedLogCount > PER_RECORD_LOG_CAP) {
      logSyncEvent({
        level: 'info',
        event: 'push_rejected_aggregate',
        data: { count: rejectedLogCount },
      })
    }

    if (acceptedIds.length > 0) {
      await db
        .update(syncQueue)
        .set({ status: 'synced' })
        .where(inArray(syncQueue.id, acceptedIds))
    }

    // RecordId → Convex _id mapping for accepted inserts: update the local
    // domain table so convexId reflects the real Convex _id, not the
    // client-generated UUID. This ensures later operations (delete, update)
    // send the correct recordId to the mutation.
    if (result.insertIdMap) {
      for (const [clientUuid, convexId] of Object.entries(result.insertIdMap)) {
        const row = pending.find((r) => r.recordId === clientUuid)
        if (!row) {
          logSyncEvent({
            level: 'warn',
            event: 'idmap_row_missing',
            data: {
              clientUuidPrefix: shortId(clientUuid),
              convexIdPrefix: shortId(convexId),
            },
          })
          continue
        }
        const mapping = TABLE_MAP[row.tableName]
        if (!mapping || mapping.idColumn === 'id') continue
        // Persist client UUID → Convex _id durably for EVERY accepted insert
        // (Strategy 16-A), including text-PK tables where the local `id`
        // column keeps the client UUID forever. Child rows enqueued in later
        // push batches resolve their parent FK through this map instead of
        // reusing the parent's local `id`. Best-effort: a map-write failure
        // must not block the convex_id patch below.
        await recordIdMapping(row.tableName, clientUuid, convexId)
        // Use raw SQLite client to bypass Drizzle's strict column types for dynamic tables
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const client = (db as any).$client
        if (client?.runAsync) {
          await client.runAsync(
            `UPDATE ${row.tableName} SET convex_id = ? WHERE convex_id = ?`,
            [convexId, clientUuid],
          )
        } else {
          logSyncEvent({
            level: 'error',
            event: 'idmap_write_failed',
            tableName: row.tableName,
            data: {
              clientUuidPrefix: shortId(clientUuid),
              convexIdPrefix: shortId(convexId),
            },
          })
        }
      }
      // The patch above rewrites convex_id on the accepted local rows
      // (client UUID → real Convex _id). Local readers key on convexId
      // (e.g. transaction update/delete look up eq(convexId, id)), so a UI
      // holding the pre-push client UUID would fail its next edit/delete
      // with "not found" until something re-reads. Bumping the patched
      // tables forces subscribed lists to refresh with the new ids.
      const patchedTables = new Set<string>()
      for (const clientUuid of Object.keys(result.insertIdMap)) {
        const row = pending.find((r) => r.recordId === clientUuid)
        const mapping = row ? TABLE_MAP[row.tableName] : undefined
        if (row && mapping && mapping.idColumn !== 'id') patchedTables.add(row.tableName)
      }
      for (const table of patchedTables) bumpWriteCount(table)
    }
  }

  private async pull(): Promise<void> {
    const db = await getDb()
    const meta = await db
      .select()
      .from(syncMeta)
      .where(eq(syncMeta.key, 'lastPulledAt'))
      .get()

    const storedSince = meta ? parseInt(meta.value, 10) : 0
    // Clamp the pull start to no more than PULL_OVERLAP_MS before the stored
    // cursor. Computed once from the persisted cursor, then used for every
    // page of this pull run. Never subtracted again per page.
    const effectiveSince = Math.max(0, storedSince - PULL_OVERLAP_MS)

    let cursor: string | null = null
    let hasMore = true
    let totalPulled = 0
    const changedTables = new Set<string>()

    while (hasMore) {
      // A write can land after the first read snapshot but before response
      // handling, making the page appear empty and causing the stored cursor
      // to skip the write forever. When the provider reports an ordinary
      // empty page (no decoded changes, timestamp not below the stored
      // cursor), retry once with the exact same `effectiveSince` and page
      // cursor so the write gets a chance to appear. Ciphertext rewinds
      // (timestamp < storedSince) and non-empty pages are never retried.
      let result = await this.provider.pull(effectiveSince, cursor ?? undefined)
      if (
        result.changes.length === 0 &&
        result.timestamp >= storedSince
      ) {
        logSyncEvent({
          level: 'info',
          event: 'pull_empty_page_retry',
          data: { storedSince, timestamp: result.timestamp },
        })
        result = await this.provider.pull(effectiveSince, cursor ?? undefined)
      }

      logSyncEvent({
        level: 'info',
        event: 'pull_page_fetched',
        data: {
          changes: result.changes.length,
          hasMore: result.hasMore,
          cursorPrefix: result.cursor?.slice(0, 20),
          timestamp: result.timestamp,
        },
      })

      if (result.changes.length > 0) {
        // Document-watermark timestamp: persist the detected offset so logs
        // from different devices can be correlated across local clocks. This
        // now measures newest-write lag rather than true clock skew. Never
        // overwritten on empty/ciphertext-rewind pages (local-derived timestamp).
        const offset = result.timestamp - Date.now()
        const offsetMeta = await db
          .select()
          .from(syncMeta)
          .where(eq(syncMeta.key, 'serverClockOffsetMs'))
          .get()
        if (offsetMeta) {
          await db
            .update(syncMeta)
            .set({ value: String(offset) })
            .where(eq(syncMeta.key, 'serverClockOffsetMs'))
        } else {
          await db
            .insert(syncMeta)
            .values({ key: 'serverClockOffsetMs', value: String(offset) })
        }

        const appliedTables = await this.applyPulledRecords(result.changes)
        for (const table of appliedTables) changedTables.add(table)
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

      // Ordinary empty pages must not advance the stored cursor: the overlap
      // makes `effectiveSince` lower than the stored value, so advancing to a
      // newer empty-page timestamp would skip a write that lands in the
      // overlap window. Ciphertext rewinds (empty + timestamp < storedSince)
      // must still persist the lower timestamp, and non-empty pages advance
      // normally.
      const isOrdinaryEmptyPage =
        result.changes.length === 0 && result.timestamp >= storedSince

      if (!isOrdinaryEmptyPage) {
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
      } else {
        logSyncEvent({
          level: 'info',
          event: 'cursor_advance_skipped',
          data: { storedSince, timestamp: result.timestamp },
        })
      }

      this.onProgress?.({ pulled: totalPulled, stage: 'pulling' })

      // Yield to UI thread between pages
      if (hasMore) await new Promise((r) => setTimeout(r, 50))
    }

    addCycleStat('pulled', totalPulled)

    if (this.postPullHooks.length > 0) {
      const hookDb = await getDb()
      for (const hook of this.postPullHooks) {
        await hook(hookDb, changedTables)
      }
    }

    for (const table of changedTables) bumpWriteCount(table)
  }

  private async applyPulledRecords(changes: SyncChange[]): Promise<Set<string>> {
    const db = await getDb()
    const now = Date.now()
    const changedTables = new Set<string>()
    let applyErrorCount = 0

    logSyncEvent({
      level: 'info',
      event: 'apply_batch_start',
      data: { count: changes.length, tables: [...new Set(changes.map((c) => c.tableName))] },
    })

    // Pull-vs-pending guard: snapshot unsynced outbox rows before applying
    // this batch. A pull landing between a local edit and its push must not
    // clobber the edit — server-wins would overwrite it, and a tombstone
    // delete could then reject-and-park the still-pending edit as conflict.
    // Skipped records keep both their local row and their pending queue row:
    // the next push sends the edit and a later pull converges. Fail-open: if
    // the queue is unreadable, preserve the previous behavior rather than
    // stalling sync.
    let pendingKeys = new Set<string>()
    try {
      const pendingRows = await db
        .select({ tableName: syncQueue.tableName, recordId: syncQueue.recordId })
        .from(syncQueue)
        .where(eq(syncQueue.status, 'pending'))
        .all()
      pendingKeys = new Set(pendingRows.map((r) => `${r.tableName} ${r.recordId}`))
    } catch (err) {
      logSyncEvent({
        level: 'error',
        event: 'pending_guard_lookup_failed',
        data: { message: sanitizeErrorMessage(err) },
      })
    }

    for (const change of changes) {
      const mapping = TABLE_MAP[change.tableName]
      if (!mapping) {
        logSyncEvent({
          level: 'warn',
          event: 'unknown_table',
          tableName: change.tableName,
        })
        continue
      }

      // Skip records with unsynced local edits (see guard above). This covers
      // updates, inserts, and hard deletes alike.
      if (pendingKeys.has(`${change.tableName} ${change.recordId}`)) {
        logSyncEvent({
          level: 'info',
          event: 'apply_skipped_pending',
          tableName: change.tableName,
          recordId: shortId(change.recordId),
          data: { op: change.operation },
        })
        continue
      }

      try {
        const { table, idColumn } = mapping
        const convexId = change.recordId

        // Handle delete operations first — hard deletes on the server must be
        // propagated as local deletes on every pulling device.
        if (change.operation === 'delete') {
          if (change.tableName === 'finance_monthly_summaries') {
            // This table is keyed locally by (userId, monthKey), not by convexId
            // (no convex_id column exists — see lib/sync/tableMap.ts). Mirror the
            // insert/update special case below: match on the payload's own key
            // fields. A tombstone with an empty payload is skipped rather than
            // producing an invalid `WHERE = ?` expression (the generic
            // eq(table.convexId, ...) branch would render exactly that).
            const deletePayload = change.payload as Record<string, unknown> | undefined
            const uid = deletePayload?.userId as string | undefined
            const mk = deletePayload?.monthKey as string | undefined
            if (uid && mk) {
              const result = await db
                .delete(table)
                .where(
                  and(
                    eq((table as any).userId, uid),
                    eq((table as any).monthKey, mk),
                  ),
                )
              if (result.changes > 0) changedTables.add(change.tableName)
            }
          } else {
            const result = await db.delete(table).where(eq((table as any).convexId, convexId))
            if (result.changes > 0) changedTables.add(change.tableName)
          }
          continue
        }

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
          const current = await (db as any).select().from(table).where(eq(matchCol, matchVal)).get()
          delete normalizedDomainFields.syncedAt
          delete normalizedDomainFields.updatedAt
          const isSemanticallyChanged = current === undefined || Object.entries(normalizedDomainFields).some(
            ([key, value]) => JSON.stringify((current as Record<string, unknown>)[key]) !== JSON.stringify(value),
          )
          if (isSemanticallyChanged) {
            changedTables.add(change.tableName)
          }
          await db.update(table).set({ ...normalizedDomainFields, syncedAt: now }).where(eq(matchCol, matchVal))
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
          changedTables.add(change.tableName)
        }
      } catch (err) {
        applyErrorCount++
        if (applyErrorCount <= PER_RECORD_LOG_CAP) {
          logSyncEvent({
            level: 'error',
            event: 'apply_record_error',
            tableName: change.tableName,
            recordId: shortId(change.recordId),
            data: { op: change.operation, message: sanitizeErrorMessage(err) },
          })
        }
      }
    }

    if (applyErrorCount > PER_RECORD_LOG_CAP) {
      logSyncEvent({
        level: 'info',
        event: 'apply_record_error_aggregate',
        data: { count: applyErrorCount },
      })
    }

    return changedTables
  }
}

let _instance: SyncEngine | null = null

export function getSyncEngine(): SyncEngine | null {
  return _instance
}

export function setSyncEngine(engine: SyncEngine): void {
  _instance = engine
}

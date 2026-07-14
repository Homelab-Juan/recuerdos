import { eq, inArray } from 'drizzle-orm'
import { syncQueue, syncMeta, fitnessRoutines, fitnessExercises, fitnessCalendarAssignments, fitnessWorkoutLogs, fitnessExerciseNotes, fitnessWorkouts, financeAccounts, financeCategories, financeTransactions, healthTrackers, healthEvents, healthTrackerItems } from '@/lib/db/schema'
import { getDb } from '@/lib/db/driver'
import { generateId } from './idGenerator'
import type { SyncProvider, SyncChange, SyncResult } from './SyncProvider'

const DOMAIN_TABLES: Record<string, any> = {
  fitness_routines: fitnessRoutines,
  fitness_exercises: fitnessExercises,
  fitness_calendar_assignments: fitnessCalendarAssignments,
  fitness_workout_logs: fitnessWorkoutLogs,
  fitness_exercise_notes: fitnessExerciseNotes,
  fitness_workouts: fitnessWorkouts,
  health_trackers: healthTrackers,
  health_events: healthEvents,
  health_tracker_items: healthTrackerItems,
  finance_transactions: financeTransactions,
  finance_accounts: financeAccounts,
  finance_categories: financeCategories,
}

// Tables with text-based primary keys (fit + health) vs auto-increment integer (finance)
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
])

const BATCH_SIZE = 50
const RETRY_LIMIT = 3
const RETRY_BACKOFF_MS = [1000, 5000, 30000]

export class SyncEngine {
  private provider: SyncProvider
  private intervalId: ReturnType<typeof setInterval> | null = null
  private syncing = false

  constructor(provider: SyncProvider) {
    this.provider = provider
  }

  async start(intervalMs: number): Promise<void> {
    if (this.provider.isOnline()) {
      await this.sync()
    }

    this.provider.subscribe(async () => {
      if (this.provider.isOnline()) {
        await this.sync()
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
  }

  async sync(): Promise<void> {
    if (this.syncing || !this.provider.isOnline()) return
    this.syncing = true
    try {
      await this.push()
      await this.pull()
    } finally {
      this.syncing = false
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
      payload: (row.payload ?? {}) as Record<string, unknown>,
      clientId: row.clientId,
      clientTimestamp: row.clientTimestamp,
    }))

    const result: SyncResult = await this.provider.push(changes)

    const acceptedIds: string[] = []

    for (let i = 0; i < pending.length; i++) {
      const row = pending[i]
      if (i < result.pushed) {
        acceptedIds.push(row.id)
      } else {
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
              lastError: result.conflicts > 0 ? 'conflict' : undefined,
            })
            .where(eq(syncQueue.id, row.id))
        }
      }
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
    const { changes, timestamp } = await this.provider.pull(since)

    if (changes.length > 0) {
      await this.applyPulledRecords(changes)
    }

    const existing = await db
      .select()
      .from(syncMeta)
      .where(eq(syncMeta.key, 'lastPulledAt'))
      .get()

    if (existing) {
      if (changes.length > 0) {
        await db
          .update(syncMeta)
          .set({ value: String(timestamp) })
          .where(eq(syncMeta.key, 'lastPulledAt'))
      }
    } else {
      await db
        .insert(syncMeta)
        .values({ key: 'lastPulledAt', value: String(timestamp) })
    }
  }

  private async applyPulledRecords(changes: SyncChange[]): Promise<void> {
    const db = await getDb()
    const now = Date.now()

    for (const change of changes) {
      const convexId = change.recordId
      // Skip if already in sync_queue (already pulled)
      const alreadyPulled = await db
        .select()
        .from(syncQueue)
        .where(eq(syncQueue.recordId, convexId))
        .get()

      if (alreadyPulled) continue

      // Apply to domain table if we know how to map it
      const domainTable = DOMAIN_TABLES[change.tableName]
      if (domainTable) {
        const { _id, _creationTime: convexCreatedAt, ...data } = change.payload as Record<string, unknown>
        const existing = await db
          .select()
          .from(domainTable)
          .where(eq(domainTable.convexId, convexId))
          .get()

        if (existing) {
          const { id: _dropId, convexId: _dropCid, ...rest } = data
          await db
            .update(domainTable)
            .set({ ...rest, updatedAt: now, syncedAt: now })
            .where(eq(domainTable.convexId, convexId))
        } else {
          const isTextId = TEXT_ID_TABLES.has(change.tableName)
          const { id: _srcId, ...insertData } = data
          const values: Record<string, unknown> = {
            ...insertData,
            convexId,
            createdAt: (data.createdAt as number) ?? (convexCreatedAt as number) ?? now,
            updatedAt: now,
            syncedAt: now,
          }
          if (isTextId) {
            values.id = convexId
          }
          await db.insert(domainTable).values(values)
        }
      }

      // Track in sync_queue so we don't re-pull
      await db.insert(syncQueue).values({
        id: generateId(),
        clientId: '',
        operation: change.operation,
        tableName: change.tableName,
        recordId: change.recordId,
        payload: change.payload,
        clientTimestamp: change.clientTimestamp,
        status: 'synced',
        retryCount: 0,
        createdAt: now,
      })
    }
  }
}

let _instance: SyncEngine | null = null

export function getSyncEngine(): SyncEngine | null {
  return _instance
}

export function setSyncEngine(engine: SyncEngine): void {
  _instance = engine
}

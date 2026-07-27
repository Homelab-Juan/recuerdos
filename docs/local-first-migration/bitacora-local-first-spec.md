# Bitácora/Recuerdos — Local-First Architecture Spec
**Version:** 1.0  
**Status:** Implementation-ready  
**Target:** DeepSeek/OpenCode coding agent  

---

## 0. Context & Constraints

- **App:** Expo SDK 56 + React Native 0.85.3 + TypeScript + Convex backend
- **Current state:** Convex is source of truth, database, API, realtime, and auth simultaneously
- **Goal:** SQLite on-device becomes source of truth. Convex demoted to sync transport + cloud replica
- **React Query:** NOT present in codebase — do not add it. Hooks call data layer directly
- **Offline level:** B — writes enqueued offline, synced on reconnect. Single active writer per account in practice
- **Future-proof for C:** multi-device conflict resolution must be addable without rewriting sync engine
- **Maintainability horizon:** 30 years. No clever abstractions. Boring proven patterns only
- **Migration constraint:** App stays functional throughout. No big-bang rewrite

---

## 1. Target Architecture

```
┌─────────────────────────────────────────┐
│                   UI                    │
│  (screens — zero data access changes)   │
└──────────────────┬──────────────────────┘
                   │
┌──────────────────▼──────────────────────┐
│            Domain Hooks                 │
│  useTransactions, useHealthDashboard…   │
│  (internal implementation swapped,      │
│   public interface unchanged)           │
└──────────────────┬──────────────────────┘
                   │
┌──────────────────▼──────────────────────┐
│            Repositories                 │
│  lib/repositories/<domain>/             │
│  Storage-agnostic. Returns domain types │
│  Never imports from convex/             │
└──────────────────┬──────────────────────┘
                   │
┌──────────────────▼──────────────────────┐
│          Storage Engine                 │
│  Drizzle ORM + platform adapter         │
│  Native: expo-sqlite                    │
│  Web:    wa-sqlite (WASM)               │
└──────────────────┬──────────────────────┘
                   │
         ┌─────────┴─────────┐
         │                   │
    [SQLite file]     [sync_queue table]
                             │
              ┌──────────────▼──────────────┐
              │         Sync Engine         │
              │  lib/sync/                  │
              │  Background. push/pull loop │
              └──────────────┬──────────────┘
                             │
              ┌──────────────▼──────────────┐
              │       SyncProvider          │
              │  interface (swappable)      │
              └──────────────┬──────────────┘
                             │
              ┌──────────────▼──────────────┐
              │    ConvexSyncProvider       │
              │  (current implementation)   │
              └─────────────────────────────┘
```

---

## 2. Domain Types — Decouple from Convex

### 2.1 Problem
Currently `Id<"finance_accounts">` from `convex/_generated/dataModel` leaks into every domain hook. Domain logic must not depend on Convex types.

### 2.2 Solution
Define domain-owned ID types and entity types in `lib/types/`.

```typescript
// lib/types/branded.ts
export type Brand<T, B extends string> = T & { readonly __brand: B }

export type AccountId   = Brand<string, 'AccountId'>
export type CategoryId  = Brand<string, 'CategoryId'>
export type TransactionId = Brand<string, 'TransactionId'>
export type LoanId      = Brand<string, 'LoanId'>
export type RecurringId = Brand<string, 'RecurringId'>
export type StoreId     = Brand<string, 'StoreId'>
export type BudgetId    = Brand<string, 'BudgetId'>
export type GoalId      = Brand<string, 'GoalId'>
export type SavingId    = Brand<string, 'SavingId'>
export type UserId      = Brand<string, 'UserId'>
export type TrackerId   = Brand<string, 'TrackerId'>
export type RoutineId   = Brand<string, 'RoutineId'>
export type ExerciseId  = Brand<string, 'ExerciseId'>
```

```typescript
// lib/types/finance.ts
import type { AccountId, CategoryId, TransactionId, ... } from './branded'

export type TransactionKind = 'income' | 'expense' | 'transfer' | 'initial_balance'

export interface Transaction {
  id: TransactionId
  userId: UserId
  accountId: AccountId
  name?: string
  amount: number
  categoryId?: CategoryId
  kind: TransactionKind
  toAccountId?: AccountId
  loanId?: LoanId
  recurringId?: RecurringId
  storeId?: StoreId
  splitGroupId?: TransactionId
  splitStatus?: string
  pillar?: string
  isSplit?: boolean
  goalAllocations?: GoalAllocation[]
  tags?: string[]
  receiptPath?: string
  occurredAt: number        // unix ms
  dayKey: string            // 'YYYY-MM-DD'
  excludeFromBudget?: boolean
  deletedAt?: number
  createdAt: number
  updatedAt: number
}

// ... Account, Category, Loan, Recurring, Store, Budget, BudgetRule, Goal, Saving
// Mirror the Convex schema fields exactly — same names, same optionality
// Replace Id<"table"> with domain branded types
// Replace Convex v.union validators with TypeScript union types
```

**Rule:** `lib/types/` never imports from `convex/`. Convex types live in `convex/` only.

---

## 3. Drizzle Schema

### 3.1 Platform adapter pattern

```typescript
// lib/db/driver.ts
import { Platform } from 'react-native'

export async function getDb() {
  if (Platform.OS === 'web') {
    const { getWaSqliteDb } = await import('./drivers/wa-sqlite')
    return getWaSqliteDb()
  } else {
    const { getExpoSqliteDb } = await import('./drivers/expo-sqlite')
    return getExpoSqliteDb()
  }
}
```

```typescript
// lib/db/drivers/expo-sqlite.ts
import * as ExpoSQLite from 'expo-sqlite'
import { drizzle } from 'drizzle-orm/expo-sqlite'
import * as schema from '../schema'

let _db: ReturnType<typeof drizzle> | null = null

export function getExpoSqliteDb() {
  if (!_db) {
    const sqlite = ExpoSQLite.openDatabaseSync('bitacora.db')
    _db = drizzle(sqlite, { schema })
  }
  return _db
}
```

```typescript
// lib/db/drivers/wa-sqlite.ts
import { drizzle } from 'drizzle-orm/wa-sqlite'
import * as schema from '../schema'

let _db: ReturnType<typeof drizzle> | null = null

export async function getWaSqliteDb() {
  if (!_db) {
    const { default: SQLiteESMFactory } = await import('wa-sqlite/dist/wa-sqlite-async.mjs')
    const { IDBBatchAtomicVFS } = await import('wa-sqlite/src/examples/IDBBatchAtomicVFS.js')
    const sqlite3 = await SQLiteESMFactory()
    const vfs = await IDBBatchAtomicVFS.create('bitacora', sqlite3)
    sqlite3.vfs_register(vfs, true)
    const db = await sqlite3.open_v2('bitacora')
    _db = drizzle(db, { schema })
  }
  return _db
}
```

### 3.2 Drizzle schema — finance tables (representative subset)

```typescript
// lib/db/schema/finance.ts
import { sqliteTable, text, integer, real, blob } from 'drizzle-orm/sqlite-core'

export const financeAccounts = sqliteTable('finance_accounts', {
  id:             text('id').primaryKey(),          // client-generated UUID
  userId:         text('user_id').notNull(),
  name:           text('name').notNull(),
  type:           text('type').notNull(),           // checking|savings|investment|credit
  currency:       text('currency').notNull(),
  initialBalance: real('initial_balance').notNull(),
  currentBalance: real('current_balance').notNull(),
  isDeleted:      integer('is_deleted', { mode: 'boolean' }).notNull().default(false),
  parentAccountId: text('parent_account_id'),
  creditLimit:    real('credit_limit'),
  paymentDay:     integer('payment_day'),
  resetDay:       integer('reset_day'),
  installmentMonths: integer('installment_months'),
  interestRate:   real('interest_rate'),
  closingTime:    text('closing_time'),
  timezone:       text('timezone'),
  createdAt:      integer('created_at').notNull(),  // unix ms
  updatedAt:      integer('updated_at').notNull(),
  // Sync metadata
  syncedAt:       integer('synced_at'),             // last confirmed server sync
  convexId:       text('convex_id'),                // Convex _id for mapping
})

export const financeTransactions = sqliteTable('finance_transactions', {
  id:             text('id').primaryKey(),
  userId:         text('user_id').notNull(),
  accountId:      text('account_id').notNull(),
  name:           text('name'),
  amount:         real('amount').notNull(),
  categoryId:     text('category_id'),
  kind:           text('kind').notNull(),
  toAccountId:    text('to_account_id'),
  loanId:         text('loan_id'),
  loanAmortizationEventId: text('loan_amortization_event_id'),
  savingId:       text('saving_id'),
  recurringId:    text('recurring_id'),
  storeId:        text('store_id'),
  splitGroupId:   text('split_group_id'),
  splitStatus:    text('split_status'),
  pillar:         text('pillar'),
  isSplit:        integer('is_split', { mode: 'boolean' }),
  goalAllocations: text('goal_allocations', { mode: 'json' }),   // JSON array
  externalRef:    text('external_ref'),
  participants:   text('participants', { mode: 'json' }),
  tags:           text('tags', { mode: 'json' }),
  receiptPath:    text('receipt_path'),
  occurredAt:     integer('occurred_at').notNull(),
  dayKey:         text('day_key').notNull(),
  transactionTime: integer('transaction_time'),
  source:         text('source'),
  excludeFromBudget: integer('exclude_from_budget', { mode: 'boolean' }),
  creditCardPaymentCreditAccountId: text('credit_card_payment_credit_account_id'),
  cycleAttributionStatus: text('cycle_attribution_status'),
  deletedAt:      integer('deleted_at'),
  createdAt:      integer('created_at').notNull(),
  updatedAt:      integer('updated_at').notNull(),
  syncedAt:       integer('synced_at'),
  convexId:       text('convex_id'),
})

// Denormalized tables — maintained by write-path triggers (see section 5)
export const financeAccountBalances = sqliteTable('finance_account_balances', {
  accountId:      text('account_id').primaryKey(),
  movement:       real('movement').notNull().default(0),
  updatedAt:      integer('updated_at').notNull(),
})

export const financeMonthlySummaries = sqliteTable('finance_monthly_summaries', {
  id:             text('id').primaryKey(),          // `${userId}:${monthKey}`
  userId:         text('user_id').notNull(),
  monthKey:       text('month_key').notNull(),       // 'YYYY-MM'
  income:         real('income').notNull().default(0),
  expense:        real('expense').notNull().default(0),
  creditExpense:  real('credit_expense').notNull().default(0),
  netBalance:     real('net_balance').notNull().default(0),
  categoryTotals: text('category_totals', { mode: 'json' }),
  accountMovements: text('account_movements', { mode: 'json' }),
  loanPayments:   text('loan_payments', { mode: 'json' }),
  savingContributions: text('saving_contributions', { mode: 'json' }),
  recurringTransactions: text('recurring_transactions', { mode: 'json' }),
  updatedAt:      integer('updated_at').notNull(),
})

// ... finance_categories, finance_loans, finance_loan_rate_periods,
//     finance_loan_amortization_events, finance_recurring, finance_stores,
//     finance_budgets, finance_budget_rules, finance_goals, finance_savings,
//     finance_split_items, finance_notifications
//     All follow same pattern: domain fields + syncedAt + convexId
```

### 3.3 Sync infrastructure tables

```typescript
// lib/db/schema/sync.ts
export const syncQueue = sqliteTable('sync_queue', {
  id:               text('id').primaryKey(),        // client UUID
  clientId:         text('client_id').notNull(),    // device identifier
  operation:        text('operation').notNull(),    // 'insert'|'update'|'delete'
  tableName:        text('table_name').notNull(),
  recordId:         text('record_id').notNull(),    // local id
  payload:          text('payload', { mode: 'json' }).notNull(),
  clientTimestamp:  integer('client_timestamp').notNull(),  // unix ms, when created locally
  serverTimestamp:  integer('server_timestamp'),    // set after server confirms
  status:           text('status').notNull().default('pending'), // 'pending'|'synced'|'conflict'
  retryCount:       integer('retry_count').notNull().default(0),
  lastError:        text('last_error'),
  createdAt:        integer('created_at').notNull(),
})

export const syncMeta = sqliteTable('sync_meta', {
  key:    text('key').primaryKey(),   // e.g. 'lastPulledAt', 'clientId'
  value:  text('value').notNull(),
})
```

### 3.4 Remaining domain tables

```typescript
// lib/db/schema/health.ts
// health_trackers, health_events, health_tracker_items
// Same pattern: domain fields + syncedAt + convexId

// lib/db/schema/fitness.ts  
// fitness_routines, fitness_exercises, fitness_calendar_assignments,
// fitness_workout_logs, fitness_exercise_notes, fitness_workouts
// Same pattern

// lib/db/schema/social.ts
// social_friends, social_friend_requests, social_friend_profiles
// NOTE: social sync is lower priority — read-only from Convex in Phase 1

// lib/db/schema/index.ts — barrel export of all tables
```

---

## 4. Repository Layer

### 4.1 Interface pattern

```typescript
// lib/repositories/types.ts
export interface ListOptions {
  userId: UserId
  limit?: number
  offset?: number
  since?: number    // updatedAt filter for incremental reads
}

export interface WriteResult<T> {
  data: T
  queued: boolean   // true if written to sync_queue (offline or sync)
}
```

```typescript
// lib/repositories/finance/transactionRepository.ts
import type { Transaction, TransactionId, UserId } from '@/lib/types/finance'
import type { ListOptions, WriteResult } from '../types'
import { getDb } from '@/lib/db/driver'
import { financeTransactions } from '@/lib/db/schema'
import { eq, and, desc, gte } from 'drizzle-orm'
import { generateId } from '@/lib/sync/idGenerator'
import { enqueueWrite } from '@/lib/sync/queue'
import { applyTransactionTriggers } from '@/lib/repositories/finance/triggers'

export const transactionRepository = {

  async list(opts: ListOptions & { dayKey?: string; accountId?: AccountId }): Promise<Transaction[]> {
    const db = await getDb()
    const conditions = [
      eq(financeTransactions.userId, opts.userId),
      eq(financeTransactions.isDeleted ?? false, false),  // soft delete filter
    ]
    if (opts.dayKey) conditions.push(eq(financeTransactions.dayKey, opts.dayKey))
    if (opts.accountId) conditions.push(eq(financeTransactions.accountId, opts.accountId))
    
    return db.select()
      .from(financeTransactions)
      .where(and(...conditions))
      .orderBy(desc(financeTransactions.occurredAt))
      .limit(opts.limit ?? 100)
      .all() as Transaction[]
  },

  async getById(id: TransactionId): Promise<Transaction | null> {
    const db = await getDb()
    const result = await db.select()
      .from(financeTransactions)
      .where(eq(financeTransactions.id, id))
      .get()
    return (result as Transaction) ?? null
  },

  async create(data: Omit<Transaction, 'id' | 'createdAt' | 'updatedAt'>): Promise<WriteResult<Transaction>> {
    const db = await getDb()
    const now = Date.now()
    const record: Transaction = {
      ...data,
      id: generateId() as TransactionId,
      createdAt: now,
      updatedAt: now,
    }
    
    await db.insert(financeTransactions).values(record)
    await applyTransactionTriggers(db, 'insert', record)
    await enqueueWrite({ operation: 'insert', tableName: 'finance_transactions', recordId: record.id, payload: record })
    
    return { data: record, queued: true }
  },

  async update(id: TransactionId, patch: Partial<Transaction>): Promise<WriteResult<Transaction>> {
    const db = await getDb()
    const now = Date.now()
    const updated = { ...patch, updatedAt: now }
    
    await db.update(financeTransactions)
      .set(updated)
      .where(eq(financeTransactions.id, id))
    
    const record = await this.getById(id)
    await applyTransactionTriggers(db, 'update', record!)
    await enqueueWrite({ operation: 'update', tableName: 'finance_transactions', recordId: id, payload: updated })
    
    return { data: record!, queued: true }
  },

  async softDelete(id: TransactionId): Promise<WriteResult<void>> {
    const db = await getDb()
    const now = Date.now()
    
    await db.update(financeTransactions)
      .set({ deletedAt: now, updatedAt: now })
      .where(eq(financeTransactions.id, id))
    
    const record = await this.getById(id)
    await applyTransactionTriggers(db, 'delete', record!)
    await enqueueWrite({ operation: 'update', tableName: 'finance_transactions', recordId: id, payload: { deletedAt: now, updatedAt: now } })
    
    return { data: undefined, queued: true }
  },
}
```

### 4.2 Repository index

```
lib/repositories/
  finance/
    transactionRepository.ts
    accountRepository.ts
    categoryRepository.ts
    loanRepository.ts
    recurringRepository.ts
    storeRepository.ts
    budgetRepository.ts
    goalRepository.ts
    savingRepository.ts
    triggers.ts          ← write-path denormalization (see section 5)
  health/
    trackerRepository.ts
    eventRepository.ts
  fitness/
    routineRepository.ts
    workoutRepository.ts
  social/
    friendRepository.ts  ← read-only in Phase 1
  index.ts               ← barrel export
```

**Rule:** Repositories never import from `convex/`. Never import `useQuery`, `useMutation`, or any React hook. Pure async functions only.

---

## 5. Write-Path Triggers (Denormalization)

The Convex backend currently maintains `finance_account_balances` and `finance_monthly_summaries` via server-side triggers. In the local-first model, this logic moves to the repository write path.

```typescript
// lib/repositories/finance/triggers.ts
import type { Transaction } from '@/lib/types/finance'
import { financeAccountBalances, financeMonthlySummaries } from '@/lib/db/schema'
import { eq, and } from 'drizzle-orm'

type TriggerOperation = 'insert' | 'update' | 'delete'

export async function applyTransactionTriggers(
  db: DrizzleDb,
  operation: TriggerOperation,
  transaction: Transaction,
  previousTransaction?: Transaction,   // required for update
): Promise<void> {
  await updateAccountBalance(db, operation, transaction, previousTransaction)
  await updateMonthlySummary(db, operation, transaction, previousTransaction)
}

async function updateAccountBalance(
  db: DrizzleDb,
  operation: TriggerOperation,
  tx: Transaction,
  prev?: Transaction,
): Promise<void> {
  // Reverse previous contribution on update/delete
  if ((operation === 'update' || operation === 'delete') && prev) {
    const reverseDelta = computeBalanceDelta(prev) * -1
    await applyBalanceDelta(db, prev.accountId, reverseDelta)
    if (prev.toAccountId) {
      await applyBalanceDelta(db, prev.toAccountId, -reverseDelta)
    }
  }
  // Apply new contribution on insert/update
  if (operation === 'insert' || operation === 'update') {
    const delta = computeBalanceDelta(tx)
    await applyBalanceDelta(db, tx.accountId, delta)
    if (tx.toAccountId) {
      await applyBalanceDelta(db, tx.toAccountId, -delta)
    }
  }
}

function computeBalanceDelta(tx: Transaction): number {
  if (tx.deletedAt) return 0
  if (tx.excludeFromBudget) return 0
  switch (tx.kind) {
    case 'income':          return tx.amount
    case 'expense':         return -tx.amount
    case 'transfer':        return -tx.amount   // source account
    case 'initial_balance': return tx.amount
    default:                return 0
  }
}

async function applyBalanceDelta(db: DrizzleDb, accountId: string, delta: number): Promise<void> {
  // Upsert pattern
  const existing = await db.select()
    .from(financeAccountBalances)
    .where(eq(financeAccountBalances.accountId, accountId))
    .get()
  
  if (existing) {
    await db.update(financeAccountBalances)
      .set({ movement: existing.movement + delta, updatedAt: Date.now() })
      .where(eq(financeAccountBalances.accountId, accountId))
  } else {
    await db.insert(financeAccountBalances)
      .values({ accountId, movement: delta, updatedAt: Date.now() })
  }
}

// updateMonthlySummary follows same pattern:
// reverse previous month contribution, apply new month contribution
// monthKey derived from tx.dayKey.substring(0, 7)
```

**Note:** `finance_monthly_summaries` has complex fields (`categoryTotals`, `accountMovements`, etc.). Phase 1 can simplify to just `income`, `expense`, `netBalance` and mark the JSON fields as `null` to be filled by a background recalculation job. Full parity with Convex triggers is Phase 2.

---

## 6. Sync Engine

### 6.1 SyncProvider interface

```typescript
// lib/sync/SyncProvider.ts
export interface SyncChange {
  tableName: string
  recordId: string
  operation: 'insert' | 'update' | 'delete'
  payload: Record<string, unknown>
  clientId: string
  clientTimestamp: number
}

export interface SyncResult {
  pushed: number
  pulled: number
  conflicts: number
}

export interface RemoteRecord {
  tableName: string
  recordId: string          // maps to local id via convexId field
  convexId: string
  payload: Record<string, unknown>
  serverTimestamp: number
}

export interface SyncProvider {
  /** Push pending local changes to remote */
  push(changes: SyncChange[]): Promise<{ accepted: string[]; rejected: string[] }>
  
  /** Pull remote changes since a given server timestamp */
  pull(since: number): Promise<RemoteRecord[]>
  
  /** Subscribe to real-time remote changes */
  subscribe(callback: (records: RemoteRecord[]) => void): () => void
  
  /** Authenticate with the remote service */
  authenticate(): Promise<void>
  
  /** Current connectivity status */
  isOnline(): boolean
}
```

### 6.2 ConvexSyncProvider

```typescript
// lib/sync/providers/ConvexSyncProvider.ts
import { ConvexReactClient } from 'convex/react'
import type { SyncProvider, SyncChange, RemoteRecord } from '../SyncProvider'

export class ConvexSyncProvider implements SyncProvider {
  constructor(private client: ConvexReactClient) {}

  async push(changes: SyncChange[]): Promise<{ accepted: string[]; rejected: string[] }> {
    // Call a new Convex mutation: api.sync.applyChanges
    // Returns which recordIds were accepted vs rejected (conflict)
    const result = await this.client.mutation(api.sync.applyChanges, { changes })
    return result
  }

  async pull(since: number): Promise<RemoteRecord[]> {
    // Call a new Convex query: api.sync.getChangesSince
    // Returns all records with _creationTime or updatedAt > since
    const result = await this.client.query(api.sync.getChangesSince, { since })
    return result.map(mapConvexRecordToRemote)
  }

  subscribe(callback: (records: RemoteRecord[]) => void): () => void {
    // Use Convex's onUpdate subscription mechanism
    return this.client.onUpdate(api.sync.getChangesSince, { since: 0 }, (records) => {
      callback(records.map(mapConvexRecordToRemote))
    })
  }

  authenticate(): Promise<void> {
    // Convex auth is already handled by ConvexAuthProvider
    return Promise.resolve()
  }

  isOnline(): boolean {
    return this.client.connectionState().isWebSocketConnected
  }
}
```

### 6.3 Sync Engine core

```typescript
// lib/sync/SyncEngine.ts
import { syncQueue, syncMeta } from '@/lib/db/schema'
import type { SyncProvider } from './SyncProvider'
import { getDb } from '@/lib/db/driver'
import { eq, inArray } from 'drizzle-orm'

const BATCH_SIZE = 50
const RETRY_LIMIT = 3
const RETRY_BACKOFF_MS = [1000, 5000, 30000]

export class SyncEngine {
  private provider: SyncProvider
  private timer: ReturnType<typeof setInterval> | null = null
  private isSyncing = false

  constructor(provider: SyncProvider) {
    this.provider = provider
  }

  start(intervalMs = 30_000): void {
    this.timer = setInterval(() => this.sync(), intervalMs)
    // Also sync immediately on start if online
    if (this.provider.isOnline()) this.sync()
    // Subscribe to realtime updates
    this.provider.subscribe((records) => this.applyPulledRecords(records))
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer)
  }

  async sync(): Promise<void> {
    if (this.isSyncing || !this.provider.isOnline()) return
    this.isSyncing = true
    try {
      await this.push()
      await this.pull()
    } finally {
      this.isSyncing = false
    }
  }

  private async push(): Promise<void> {
    const db = await getDb()
    const pending = await db.select()
      .from(syncQueue)
      .where(eq(syncQueue.status, 'pending'))
      .orderBy(syncQueue.clientTimestamp)
      .limit(BATCH_SIZE)
      .all()

    if (pending.length === 0) return

    const { accepted, rejected } = await this.provider.push(
      pending.map(row => ({
        tableName: row.tableName,
        recordId: row.recordId,
        operation: row.operation as any,
        payload: row.payload as any,
        clientId: row.clientId,
        clientTimestamp: row.clientTimestamp,
      }))
    )

    const now = Date.now()
    if (accepted.length > 0) {
      await db.update(syncQueue)
        .set({ status: 'synced', serverTimestamp: now })
        .where(inArray(syncQueue.id, accepted))
    }
    if (rejected.length > 0) {
      // Increment retry count; mark as conflict if exceeded
      for (const id of rejected) {
        const row = pending.find(r => r.id === id)!
        if (row.retryCount >= RETRY_LIMIT) {
          await db.update(syncQueue)
            .set({ status: 'conflict' })
            .where(eq(syncQueue.id, id))
        } else {
          await db.update(syncQueue)
            .set({ retryCount: row.retryCount + 1 })
            .where(eq(syncQueue.id, id))
        }
      }
    }
  }

  private async pull(): Promise<void> {
    const db = await getDb()
    const meta = await db.select()
      .from(syncMeta)
      .where(eq(syncMeta.key, 'lastPulledAt'))
      .get()
    
    const since = meta ? parseInt(meta.value) : 0
    const records = await this.provider.pull(since)
    
    if (records.length > 0) {
      await this.applyPulledRecords(records)
      const latest = Math.max(...records.map(r => r.serverTimestamp))
      await db.insert(syncMeta)
        .values({ key: 'lastPulledAt', value: String(latest) })
        .onConflictDoUpdate({ target: syncMeta.key, set: { value: String(latest) } })
    }
  }

  private async applyPulledRecords(records: RemoteRecord[]): Promise<void> {
    // Apply server records to local SQLite
    // Strategy: server wins (last-write-wins with server timestamp)
    // For each record: upsert into the appropriate table
    // Map convexId → local id via the convexId column
    const db = await getDb()
    for (const record of records) {
      await upsertRemoteRecord(db, record)
    }
  }
}
```

### 6.4 Offline write queue

```typescript
// lib/sync/queue.ts
import { syncQueue, syncMeta } from '@/lib/db/schema'
import { getDb } from '@/lib/db/driver'
import { generateId } from './idGenerator'

interface EnqueueOptions {
  operation: 'insert' | 'update' | 'delete'
  tableName: string
  recordId: string
  payload: Record<string, unknown>
}

export async function enqueueWrite(opts: EnqueueOptions): Promise<void> {
  const db = await getDb()
  const clientId = await getClientId()
  
  await db.insert(syncQueue).values({
    id: generateId(),
    clientId,
    operation: opts.operation,
    tableName: opts.tableName,
    recordId: opts.recordId,
    payload: opts.payload,
    clientTimestamp: Date.now(),
    status: 'pending',
    retryCount: 0,
    createdAt: Date.now(),
  })
}

async function getClientId(): Promise<string> {
  const db = await getDb()
  const existing = await db.select()
    .from(syncMeta)
    .where(eq(syncMeta.key, 'clientId'))
    .get()
  
  if (existing) return existing.value
  
  const id = generateId()
  await db.insert(syncMeta).values({ key: 'clientId', value: id })
  return id
}
```

### 6.5 ID generation

```typescript
// lib/sync/idGenerator.ts
// UUIDs generated client-side. No dependency on Convex for ID allocation.
// This is essential for offline-first insert — you need the ID before the server confirms.
import 'react-native-get-random-values'  // polyfill for expo
import { v4 as uuidv4 } from 'uuid'

export function generateId(): string {
  return uuidv4()
}
```

---

## 7. Convex Backend Changes (New sync endpoints)

Two new Convex functions are required to support the sync protocol. All existing Convex functions remain unchanged during Phase 1.

```typescript
// convex/sync/index.ts

// Push: accept client changes and apply them
export const applyChanges = mutation({
  args: {
    changes: v.array(v.object({
      tableName: v.string(),
      recordId: v.string(),
      operation: v.union(v.literal('insert'), v.literal('update'), v.literal('delete')),
      payload: v.any(),
      clientId: v.string(),
      clientTimestamp: v.number(),
    }))
  },
  handler: async (ctx, { changes }) => {
    const userId = await requireAuth(ctx)
    const accepted: string[] = []
    const rejected: string[] = []
    
    for (const change of changes) {
      try {
        await applyChange(ctx, userId, change)
        accepted.push(change.recordId)
      } catch (e) {
        rejected.push(change.recordId)
      }
    }
    return { accepted, rejected }
  }
})

// Pull: return all changes since a server timestamp
export const getChangesSince = query({
  args: { since: v.number() },
  handler: async (ctx, { since }) => {
    const userId = await requireAuth(ctx)
    // Query all user tables for records with _creationTime > since OR updatedAt > since
    // Return normalized array of RemoteRecord
    // Phase 1: start with finance_transactions, finance_accounts, finance_categories only
    // Expand to all tables in Phase 2
  }
})
```

---

## 8. Hook Migration Pattern

This is the most surgical part — hooks change internally but their public interface stays identical so screens require zero changes.

### 8.1 Before (current)

```typescript
// domains/finance/hooks/useTransactions.ts — CURRENT
import { useCachedQuery } from '@/shared/hooks/useCachedQuery'
import { useConvexMutation } from '@/lib/convex/mutations'
import { api } from '@/lib/convex/queries'

export function useTransactions(accountId?: AccountId) {
  const data = useCachedQuery(api.finance.listTransactions, { accountId })
  const create = useConvexMutation(api.finance.createTransaction)
  const update = useConvexMutation(api.finance.updateTransaction)
  const softDelete = useConvexMutation(api.finance.softDeleteTransaction)

  return { transactions: data ?? [], create, update, softDelete, isLoading: data === undefined }
}
```

### 8.2 After (Phase 1)

```typescript
// domains/finance/hooks/useTransactions.ts — PHASE 1
import { useState, useEffect, useCallback } from 'react'
import { transactionRepository } from '@/lib/repositories/finance/transactionRepository'
import { useCurrentUserId } from '@/lib/auth/useCurrentUserId'
import type { Transaction, AccountId } from '@/lib/types/finance'

export function useTransactions(accountId?: AccountId) {
  const userId = useCurrentUserId()
  const [transactions, setTransactions] = useState<Transaction[]>([])
  const [isLoading, setIsLoading] = useState(true)

  const load = useCallback(async () => {
    if (!userId) return
    setIsLoading(true)
    const data = await transactionRepository.list({ userId, accountId })
    setTransactions(data)
    setIsLoading(false)
  }, [userId, accountId])

  useEffect(() => { load() }, [load])

  const create = useCallback(async (data: Parameters<typeof transactionRepository.create>[0]) => {
    const result = await transactionRepository.create(data)
    await load()   // refresh local state
    return result
  }, [load])

  const update = useCallback(async (id: TransactionId, patch: Partial<Transaction>) => {
    const result = await transactionRepository.update(id, patch)
    await load()
    return result
  }, [load])

  const softDelete = useCallback(async (id: TransactionId) => {
    await transactionRepository.softDelete(id)
    await load()
  }, [load])

  return { transactions, create, update, softDelete, isLoading }
}
```

**The screen (`TransactionsScreen.tsx`) does not change at all.**

### 8.3 routines/ domain — fix the violation

`domains/routines/RoutinesScreen.tsx` currently calls `useCachedQuery` and `useConvexMutation` inline. During Phase 1, extract these into `domains/routines/hooks/useRoutines.ts` following the same pattern. This fixes the only domain that violates the separation contract.

---

## 9. Auth Bridge

Auth remains in Convex during Phase 1. Add a thin bridge so repositories can get the current user ID without importing from Convex directly.

```typescript
// lib/auth/useCurrentUserId.ts
import { useQuery } from 'convex/react'
import { api } from '@/lib/convex/queries'
import type { UserId } from '@/lib/types/branded'

// Phase 1: still reads from Convex — acceptable, auth is not being migrated yet
export function useCurrentUserId(): UserId | null {
  const viewer = useQuery(api.users.viewer)
  return (viewer?._id as UserId) ?? null
}

// Non-hook version for use in repositories
// Repositories never call this directly — userId is always passed as a parameter
// This is only for hooks that need to resolve userId before calling repositories
```

---

## 10. Migration Phases

### Phase 1 — Local read layer (finance first)
**Goal:** Finance data reads from SQLite. Writes go to SQLite + sync_queue. Convex still receives writes via sync engine.

Steps (in order):
1. Add dependencies: `expo-sqlite`, `drizzle-orm`, `drizzle-orm/expo-sqlite`, `uuid`
2. Create `lib/db/schema/` — all finance tables + sync tables
3. Run Drizzle migrations to create SQLite schema
4. Create `lib/db/driver.ts` + `lib/db/drivers/expo-sqlite.ts`
5. Create `lib/sync/idGenerator.ts`, `lib/sync/queue.ts`
6. Create `lib/repositories/finance/triggers.ts`
7. Create `lib/repositories/finance/transactionRepository.ts` (transactions first — highest value)
8. Create `lib/repositories/finance/accountRepository.ts`
9. Create `lib/repositories/finance/categoryRepository.ts`
10. Add `convex/sync/index.ts` — `applyChanges` + `getChangesSince` (finance tables only)
11. Create `lib/sync/SyncProvider.ts` + `lib/sync/providers/ConvexSyncProvider.ts`
12. Create `lib/sync/SyncEngine.ts`
13. Wire `SyncEngine` in `app/_layout.tsx` — start on mount, stop on unmount
14. **Initial sync:** on first launch, pull all data from Convex into SQLite before switching reads
15. Migrate `domains/finance/hooks/useTransactions.ts` → repository pattern
16. Migrate `domains/finance/hooks/useAccounts.ts` → repository pattern
17. Migrate `domains/finance/hooks/useCategories.ts` → repository pattern
18. Verify: app works identically. Finance reads from SQLite. Writes sync to Convex in background.

### Phase 2 — Full sync + remaining domains
- Complete finance repositories (loans, recurring, stores, budgets, goals, savings)
- Migrate all finance hooks
- Migrate health hooks + repositories
- Migrate fitness hooks + repositories
- Full `finance_monthly_summaries` trigger parity
- Offline queue retry UI (show pending writes count in settings)
- Pull pagination for initial sync of large datasets

### Phase 3 — Demote Convex
- Convex becomes a replica only — no UI code touches Convex directly
- Auth migration (replace Convex auth with local-first auth or keep as provider behind interface)
- `ConvexSyncProvider` is now just one implementation — could swap for a self-hosted alternative

### Phase 4 — Fixes & completion
- Audit remaining gaps after the initial migration (reactive issues, lint errors, test regressions)
- Migrate remaining Convex reads in finance, health, workouts, home, and settings to local repositories
- Harden data integrity (transfer balances, monthly summaries, soft-delete cleanup)
- Add regression tests for tab reactivity and transfer logic
- Run full verification suite and document pre-existing baseline failures
- See `docs/migration/phase4/README.md` for the completed checklist

---

## 11. Web Platform

Web support requires `wa-sqlite` for Phase 1 web compatibility. The driver adapter handles this transparently.

**nginx/ingress config required (already partially in place per audit):**
```nginx
# Required headers for wa-sqlite SharedArrayBuffer support
add_header Cross-Origin-Opener-Policy "same-origin";
add_header Cross-Origin-Embedder-Policy "require-corp";

# WASM MIME type
types {
  application/wasm wasm;
}
```

**Metro config addition for WASM:**
```javascript
// metro.config.js
config.resolver.assetExts.push('wasm')
```

**Expo web build:**
- `wa-sqlite` must be lazy-imported (dynamic `import()`) — do not include in main bundle
- `lib/db/drivers/wa-sqlite.ts` already handles this via async import

Web is acceptable degraded in Phase 1 — if `wa-sqlite` integration causes friction, skip it and keep web reading from Convex (existing behavior) until Phase 2.

---

## 12. Design Invariants

These must hold throughout all phases and never be violated:

| Invariant | Enforcement |
|-----------|-------------|
| Repositories never import from `convex/` | ESLint rule: no-restricted-imports on `convex/` in `lib/repositories/` |
| Domain types never use `Id<"table">` | ESLint rule: no-restricted-imports on `convex/_generated` in `lib/types/` |
| Screens never import repositories directly | Screens import hooks only |
| All writes go through repositories | No direct Drizzle calls outside `lib/repositories/` |
| Every write is enqueued | `enqueueWrite` called in every repository mutating method |
| `clientId` included in every queue entry | Enables future C-level conflict resolution |
| `clientTimestamp` always set at write time | Enables ordering across devices |
| IDs generated client-side (UUID v4) | No server round-trip required for insert |
| Every table has `owner_id` / `userId` | Multi-tenant isolation ready |

---

## 13. File Structure Summary

```
lib/
  types/
    branded.ts
    finance.ts
    health.ts
    fitness.ts
    social.ts
    index.ts
  db/
    schema/
      finance.ts
      health.ts
      fitness.ts
      social.ts
      sync.ts
      index.ts
    drivers/
      expo-sqlite.ts
      wa-sqlite.ts
    driver.ts              ← platform dispatch
    migrations/            ← Drizzle migration files
  repositories/
    finance/
      transactionRepository.ts
      accountRepository.ts
      categoryRepository.ts
      loanRepository.ts
      recurringRepository.ts
      storeRepository.ts
      budgetRepository.ts
      goalRepository.ts
      savingRepository.ts
      triggers.ts
    health/
      trackerRepository.ts
      eventRepository.ts
    fitness/
      routineRepository.ts
      workoutRepository.ts
    types.ts
    index.ts
  sync/
    SyncProvider.ts
    SyncEngine.ts
    queue.ts
    idGenerator.ts
    providers/
      ConvexSyncProvider.ts
  auth/
    useCurrentUserId.ts
```

---

## 14. Dependencies to Add

```json
{
  "expo-sqlite": "~15.1.0",
  "drizzle-orm": "^0.38.0",
  "uuid": "^9.0.0",
  "react-native-get-random-values": "^1.11.0"
}
```

Dev dependencies:
```json
{
  "drizzle-kit": "^0.29.0"
}
```

For web (Phase 1 optional):
```json
{
  "wa-sqlite": "^1.0.0"
}
```

---

## 15. Risks & Mitigations

| Risk | Impact | Mitigation |
|------|--------|------------|
| Initial sync of large finance dataset blocks UI | High | Pull in background after first render; show progress indicator; paginate by month |
| Trigger logic diverges from Convex triggers | High | Write unit tests for `triggers.ts` against known transaction fixtures before switching reads |
| `convexId` mapping gaps during pull | Medium | Pull returns both `_id` (Convex) and computed local UUID; store `convexId` on every local row |
| wa-sqlite WASM not loading on web | Low | Keep web on Convex reads in Phase 1; unblock separately |
| Drizzle migration failures on device upgrade | Medium | Always ship forward-only migrations; never destructive |
| Sync queue grows unbounded (offline for weeks) | Low | Prune `synced` entries older than 30 days in background job |

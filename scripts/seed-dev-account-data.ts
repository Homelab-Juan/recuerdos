// Trigger-aware dev-account seed for e2e-dev@recuerdos.local (`?seed=dev-account`).
//
// WHY THIS EXISTS (and why scripts/seed-phase-c-dev-data.ts can't do this job):
// the phase-c fixture writes straight into local SQLite with `db.insert()`,
// bypassing `transactionRepository.create()` — so `applyTransactionTriggers()`
// never runs and the derived tables (`finance_monthly_summaries`,
// `finance_account_balances`, credit-cycle state) stay empty. The /finance
// summary view reads those derived tables, not the raw ledger, so it renders
// empty despite the rows existing. This seed goes through the real write path
// instead — every row is created via the same app-level repository calls the
// UI uses (`accountRepository` / `categoryRepository` / `storeRepository` /
// `recurringRepository` / `transactionRepository` / `routineRepository` /
// `workoutRepository` / `trackerRepository` / `eventRepository`), which fire
// the local triggers and enqueue the sync push. The one gap was
// `fitness_workouts` (watch imports arrive via sync pull; no local create
// existed), closed with `workoutRepository.importWorkout`, whose client-insert
// payload mirrors the case `applyChanges` accepts (`convex/tests/
// sync.applyChanges.test.ts`: "remaining client-writable sync tables").
//
// Volumes are grounded in docs/architecture/DATA_INVENTORY.md §1-4, §6:
// several months of finance (~8-10 tx/month + salary + transfer, categories in
// a two-level tree, stores + transactionTime populated per §6.3), several
// watch workouts with 20-58 HR / 21-59 energy samples (§6.1), health_events
// across the typed union with a steps tracker carrying monthlyGoals history
// (§6.4, §6.6), plans + logs for the plan-vs-actual streams (§6.5).
//
// Idempotent: every entity is found-by-natural-key first (name / externalId /
// (tracker, dayKey) / (account, dayKey, amount, name)) and re-used when
// present, so re-running never piles up duplicates. Verification is
// trigger-aware too: it snapshots derived tables before/after and requires
// the seeded writes to move them by exactly the expected amounts.
//
// Dev-only. Runs inside Expo web SQLite (same as the phase-c fixture).
import { and, eq } from 'drizzle-orm'
import { getDb } from '@/lib/db/driver'
import { financeAccountBalances, financeMonthlySummaries, financeTransactions } from '@/lib/db/schema'
import {
  accountRepository,
  categoryRepository,
  eventRepository,
  recurringRepository,
  routineRepository,
  storeRepository,
  trackerRepository,
  transactionRepository,
  workoutRepository,
} from '@/lib/repositories'
import { dashboardRepository } from '@/lib/repositories/finance/dashboardRepository'
import { saveStepsGoal } from '@/lib/repositories/health/stepsGoal'
import { getSyncEngine } from '@/lib/sync/SyncEngine'
import { generateId } from '@/lib/sync/idGenerator'
import type {
  AccountId,
  CategoryId,
  ExerciseId,
  RecurringId,
  RoutineId,
  StoreId,
  UserId,
} from '@/lib/types/branded'
import type { TransactionKind } from '@/lib/types/finance'
import type { HealthEvent, TrackerType } from '@/lib/types/health'
import { planHealDuplicateNamedEntities } from './seedHeal'

const TAG = '[seed-dev-account]'
const NS = 'DevSeed · '
const EPS = 0.01

function close(a: number, b: number): boolean {
  return Math.abs(a - b) < EPS
}

function fail(check: string, detail: Record<string, unknown>): never {
  throw new Error(`${TAG} trigger-check FAILED: ${check} ${JSON.stringify(detail)}`)
}

// Summary nested columns are records ({id: amount}) when written by the local
// SQLite triggers and arrays ([{…id, amount}]) when written by the Convex
// summary trigger. Normalize both to entries for shape-agnostic checks.
function normalizeTotals(value: unknown): { id: string; amount: number }[] {
  if (Array.isArray(value)) {
    return value.flatMap((e) => {
      const r = e as Record<string, unknown>
      const id = typeof r['categoryId'] === 'string' ? r['categoryId'] : typeof r['accountId'] === 'string' ? r['accountId'] : typeof r['recurringId'] === 'string' ? r['recurringId'] : null
      return id !== null && typeof r['amount'] === 'number' ? [{ id, amount: r['amount'] }] : []
    })
  }
  if (value && typeof value === 'object') {
    return Object.entries(value as Record<string, unknown>).flatMap(([id, v]) => {
      if (typeof v === 'number') return [{ id, amount: v }]
      if (v && typeof v === 'object') {
        const r = v as Record<string, unknown>
        const total = (typeof r['totalIn'] === 'number' ? r['totalIn'] : 0) - (typeof r['totalOut'] === 'number' ? r['totalOut'] : 0)
        return [{ id, amount: total }]
      }
      return []
    })
  }
  if (typeof value === 'string') {
    try {
      return normalizeTotals(JSON.parse(value) as unknown)
    } catch {
      return []
    }
  }
  return []
}

// Deterministic PRNG so HealthKit samples are stable across runs.
function mulberry32(seed: number): () => number {
  let s = seed
  return () => {
    s |= 0
    s = (s + 0x6d2b79f5) | 0
    let t = Math.imul(s ^ (s >>> 15), 1 | s)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

// ── Finance plan (deterministic; expectations computed from this) ────────────

type PlanTx = {
  month: string
  day: number
  time: string
  kind: TransactionKind
  amount: number
  account: 'checking' | 'savings'
  toAccount?: 'checking' | 'savings'
  category?: string
  store?: string
  name: string
  recurring?: 'rent'
  pillar?: 'income' | 'expense'
}

const MONTHS = ['2026-06', '2026-07', '2026-08']

function superTx(month: string, day: number, amount: number, time: string): PlanTx {
  return {
    month, day, time, kind: 'expense', amount,
    account: 'checking', category: `${NS}Supermercado`, store: `${NS}Mercadona`,
    name: `${NS}Compra semana`, pillar: 'expense',
  }
}

const PLAN: PlanTx[] = [
  // June 2026
  { month: '2026-06', day: 28, time: '08:00', kind: 'income', amount: 3100, account: 'checking', category: `${NS}Nómina`, name: `${NS}Nómina junio`, pillar: 'income' },
  { month: '2026-06', day: 1, time: '09:05', kind: 'expense', amount: 950, account: 'checking', category: `${NS}Alquiler`, name: `${NS}Alquiler junio`, recurring: 'rent', pillar: 'expense' },
  { month: '2026-06', day: 5, time: '10:20', kind: 'expense', amount: 60, account: 'checking', category: `${NS}Comunidad`, name: `${NS}Comunidad junio`, pillar: 'expense' },
  superTx('2026-06', 4, 85.4, '18:24'),
  superTx('2026-06', 12, 42.1, '12:40'),
  superTx('2026-06', 21, 67.25, '19:02'),
  { month: '2026-06', day: 9, time: '10:15', kind: 'expense', amount: 12.9, account: 'checking', category: `${NS}Salud`, store: `${NS}Farmacia Centro`, name: `${NS}Farmacia junio`, pillar: 'expense' },
  // July 2026
  { month: '2026-07', day: 28, time: '08:00', kind: 'income', amount: 3100, account: 'checking', category: `${NS}Nómina`, name: `${NS}Nómina julio`, pillar: 'income' },
  { month: '2026-07', day: 1, time: '09:05', kind: 'expense', amount: 950, account: 'checking', category: `${NS}Alquiler`, name: `${NS}Alquiler julio`, recurring: 'rent', pillar: 'expense' },
  { month: '2026-07', day: 5, time: '10:20', kind: 'expense', amount: 60, account: 'checking', category: `${NS}Comunidad`, name: `${NS}Comunidad julio`, pillar: 'expense' },
  superTx('2026-07', 4, 91.2, '18:24'),
  superTx('2026-07', 21, 55.6, '13:10'),
  { month: '2026-07', day: 9, time: '17:48', kind: 'expense', amount: 42.15, account: 'checking', category: `${NS}Salud`, store: `${NS}Farmacia Centro`, name: `${NS}Farmacia julio`, pillar: 'expense' },
  { month: '2026-07', day: 15, time: '13:30', kind: 'transfer', amount: 200, account: 'checking', toAccount: 'savings', name: `${NS}Traspaso ahorro` },
  // August 2026
  { month: '2026-08', day: 28, time: '08:00', kind: 'income', amount: 3100, account: 'checking', category: `${NS}Nómina`, name: `${NS}Nómina agosto`, pillar: 'income' },
  { month: '2026-08', day: 1, time: '09:05', kind: 'expense', amount: 950, account: 'checking', category: `${NS}Alquiler`, name: `${NS}Alquiler agosto`, recurring: 'rent', pillar: 'expense' },
  { month: '2026-08', day: 5, time: '10:20', kind: 'expense', amount: 60, account: 'checking', category: `${NS}Comunidad`, name: `${NS}Comunidad agosto`, pillar: 'expense' },
  superTx('2026-08', 5, 78.9, '18:24'),
  superTx('2026-08', 13, 36.45, '12:40'),
  superTx('2026-08', 22, 104.15, '20:05'),
  { month: '2026-08', day: 10, time: '11:05', kind: 'expense', amount: 23.75, account: 'checking', category: `${NS}Salud`, store: `${NS}Farmacia Centro`, name: `${NS}Farmacia agosto`, pillar: 'expense' },
]

function occurredAt(month: string, day: number, time: string): number {
  const [y, m] = month.split('-').map(Number)
  const [hh, mm] = time.split(':').map(Number)
  return Date.UTC(y, m - 1, day, hh, mm)
}

function dayKey(month: string, day: number): string {
  return `${month}-${String(day).padStart(2, '0')}`
}

// ── Fitness / health plans ──────────────────────────────────────────────────

const ROUTINE_NAME = `${NS}Fuerza casa`
const ROUTINE_EXERCISES = [
  { name: `${NS}Zancada`, sets: 3, reps: 10, trackSides: true },
  { name: `${NS}Flexiones`, sets: 3, reps: 12 },
  { name: `${NS}Sentadilla`, sets: 3, reps: 10 },
]
const ASSIGNMENT_DAYS = [
  '2026-08-03', '2026-08-05', '2026-08-10', '2026-08-12',
  '2026-08-17', '2026-08-19', '2026-08-24', '2026-08-26',
]
const LOG_DAYS = ['2026-08-03', '2026-08-10', '2026-08-17', '2026-08-24', '2026-08-26']

const WORKOUTS = [
  { key: 'yoga', name: 'Yoga', dayKey: '2026-08-03', day: 3, duration: 1800, baseHr: 95, seed: 11, meta: false },
  { key: 'pilates', name: 'Pilates', dayKey: '2026-08-10', day: 10, duration: 2400, baseHr: 105, seed: 22, meta: false },
  { key: 'fuerza', name: 'Entrenamiento de Fuerza Tradicional', dayKey: '2026-08-17', day: 17, duration: 3000, baseHr: 125, seed: 33, meta: true },
  { key: 'carrera', name: 'Carrera', dayKey: '2026-08-24', day: 24, duration: 2100, baseHr: 145, seed: 44, meta: false },
]
const HR_SAMPLES = 25
const ENERGY_SAMPLES = 25

const STEP_EVENTS: { dayKey: string; steps: number; source: string }[] = [
  { dayKey: '2026-06-02', steps: 8234, source: 'manual' },
  { dayKey: '2026-06-09', steps: 5120, source: 'manual' },
  { dayKey: '2026-06-16', steps: 10456, source: 'google_fit' },
  { dayKey: '2026-06-23', steps: 7890, source: 'google_fit' },
  { dayKey: '2026-07-01', steps: 6345, source: 'manual' },
  { dayKey: '2026-07-08', steps: 9120, source: 'google_fit' },
  { dayKey: '2026-07-15', steps: 4760, source: 'manual' },
  { dayKey: '2026-07-22', steps: 11230, source: 'google_fit' },
  { dayKey: '2026-08-03', steps: 8450, source: 'google_fit' },
  { dayKey: '2026-08-10', steps: 6980, source: 'manual' },
  { dayKey: '2026-08-17', steps: 9730, source: 'google_fit' },
  { dayKey: '2026-08-24', steps: 5890, source: 'manual' },
]
const WEIGHT_EVENTS = [
  { dayKey: '2026-06-05', weight: 95.2 },
  { dayKey: '2026-06-26', weight: 94.8 },
  { dayKey: '2026-07-17', weight: 94.1 },
  { dayKey: '2026-08-07', weight: 93.6 },
  { dayKey: '2026-08-24', weight: 93.0 },
]
const STEP_GOALS: { month: string; goal: number }[] = [
  { month: '2026-06', goal: 7000 },
  { month: '2026-07', goal: 8000 },
  { month: '2026-08', goal: 9000 },
]

// ── Seed ────────────────────────────────────────────────────────────────────

export interface DevSeedResult {
  created: { finance: boolean; fitness: boolean; health: boolean; workouts: boolean }
  checks: string[]
}

async function readBalances(): Promise<Map<string, number>> {
  const db = await getDb()
  const rows = await db.select().from(financeAccountBalances).all()
  return new Map(rows.map((r) => [r.accountId, r.movement]))
}

// Serialize concurrent invocations in this JS context: a remount / userId
// flicker can otherwise run two seeds whose find-by-name checks both pass
// before either inserts, piling up same-name rows (audit findings #3/#4).
let seedInFlight: Promise<DevSeedResult> | null = null

export async function seedDevAccount(userId: string): Promise<DevSeedResult> {
  if (!userId) throw new Error(`${TAG} requires an authenticated user`)
  if (seedInFlight) return seedInFlight
  seedInFlight = runSeedDevAccount(userId)
  try {
    return await seedInFlight
  } finally {
    seedInFlight = null
  }
}

async function runSeedDevAccount(userId: string): Promise<DevSeedResult> {
  const uid = userId as UserId
  const checks: string[] = []
  const created = { finance: false, fitness: false, health: false, workouts: false }

  // Converge with the server BEFORE any find-by-name check: a fresh profile
  // (or a stale local DB) otherwise misses server-side rows and inserts
  // same-name duplicates the server keeps forever (no by-name unique index;
  // unconditional insert in convex/sync/applyChanges.ts). Best-effort — the
  // seed remains valid on local state alone.
  try {
    await getSyncEngine()?.sync('manual')
  } catch (err) {
    console.warn(TAG, 'pre-seed sync failed (continuing with local state)', String(err))
  }

  // ── Finance: accounts / categories / stores / recurrings ───────────────
  const accounts = await accountRepository.list(userId)
  let checking = accounts.find((a) => a.name === `${NS}Nómina`)
  let savings = accounts.find((a) => a.name === `${NS}Ahorro`)
  if (!checking) {
    const res = await accountRepository.create({
      userId: uid, name: `${NS}Nómina`, type: 'checking', currency: 'EUR',
      timezone: 'Europe/Madrid', initialBalance: 0, currentBalance: 0,
    })
    checking = (await accountRepository.list(userId)).find((a) => a.name === `${NS}Nómina`) ?? undefined
    if (!checking) throw new Error(`${TAG} checking account missing after create: ${res.id}`)
    created.finance = true
  }
  if (!savings) {
    await accountRepository.create({
      userId: uid, name: `${NS}Ahorro`, type: 'savings', currency: 'EUR',
      timezone: 'Europe/Madrid', initialBalance: 0, currentBalance: 0,
    })
    savings = (await accountRepository.list(userId)).find((a) => a.name === `${NS}Ahorro`) ?? undefined
    if (!savings) throw new Error(`${TAG} savings account missing after create`)
    created.finance = true
  }
  const accountIds = { checking: checking.id, savings: savings.id }

  const existingCats = await categoryRepository.list(userId)
  const catIds = new Map<string, CategoryId>()
  for (const c of existingCats) catIds.set(c.name, c.id)
  async function ensureCategory(name: string, parent?: string, color?: string): Promise<CategoryId> {
    const hit = catIds.get(name)
    if (hit) return hit
    const res = await categoryRepository.create({
      userId: uid,
      name,
      ...(parent && catIds.get(parent) ? { parentIds: [catIds.get(parent)!] } : {}),
      ...(color ? { color } : {}),
    })
    catIds.set(name, res.data.id)
    created.finance = true
    return res.data.id
  }
  await ensureCategory(`${NS}Hogar`, undefined, '#4f9cf9')
  await ensureCategory(`${NS}Alquiler`, `${NS}Hogar`, '#4f9cf9')
  await ensureCategory(`${NS}Comunidad`, `${NS}Hogar`, '#7cc4ff')
  await ensureCategory(`${NS}Comida`, undefined, '#58c98a')
  await ensureCategory(`${NS}Supermercado`, `${NS}Comida`, '#58c98a')
  await ensureCategory(`${NS}Salud`, undefined, '#f2a35e')
  await ensureCategory(`${NS}Nómina`, undefined, '#b48cf2')

  // Heal-then-ensure for the DevSeed finance namespace (audit findings #3/#4:
  // recurrings ×7, stores ×4). Repeat, fresh-profile, or overlapping runs used
  // to pile up same-name rows that the server keeps forever; the finance list
  // queries are single-table SELECTs and render every physical row. Keep
  // exactly one row per name — prefer the one transactions reference so no tx
  // is orphaned — re-point the doomed rows' transactions onto the survivor,
  // and delete the rest through the repositories (deletes enqueue sync
  // tombstones, so the server converges too on the push at the end).
  const allTxRefs = await transactionRepository.list(userId, undefined, 1000)
  const storeRefs = allTxRefs.flatMap((t) =>
    t.storeId ? [{ txId: String(t.id), entityId: String(t.storeId) }] : [],
  )
  const recurringRefs = allTxRefs.flatMap((t) =>
    t.recurringId ? [{ txId: String(t.id), entityId: String(t.recurringId) }] : [],
  )

  const storeIds = new Map<string, StoreId>()
  {
    const existingStores = await storeRepository.list(userId)
    const plan = planHealDuplicateNamedEntities(
      existingStores.map((s) => ({ id: String(s.id), name: s.name, createdAt: s.createdAt })),
      [`${NS}Mercadona`, `${NS}Farmacia Centro`],
      storeRefs,
    )
    for (const [name, entry] of plan) {
      if (entry.action === 'missing') {
        const res = await storeRepository.create({ userId: uid, name })
        storeIds.set(name, res.data.id)
        created.finance = true
        continue
      }
      if (entry.action === 'heal') {
        for (const rp of entry.repoints) {
          await transactionRepository.update(rp.txId, { storeId: entry.keep.id as StoreId })
        }
        for (const doomed of entry.removeIds) {
          await storeRepository.deleteStore(doomed)
        }
        console.info(TAG, 'healed duplicate stores', {
          name, kept: entry.keep.id, removed: entry.removeIds.length, repointed: entry.repoints.length,
        })
      }
      storeIds.set(name, entry.keep.id as StoreId)
    }
  }

  async function ensureSeedRecurring(
    name: string,
    spec: {
      accountId: AccountId
      categoryId: CategoryId
      amount: number
      kind: 'income' | 'expense'
      frequency: 'monthly'
      dayOfMonth: number
      hour: number
    },
  ) {
    const existingRec = await recurringRepository.list(userId)
    const entry = planHealDuplicateNamedEntities(
      existingRec.map((r) => ({ id: String(r.id), name: r.name, createdAt: r.createdAt })),
      [name],
      recurringRefs,
    ).get(name)
    if (entry && entry.action !== 'missing') {
      if (entry.action === 'heal') {
        for (const rp of entry.repoints) {
          await transactionRepository.update(rp.txId, { recurringId: entry.keep.id as RecurringId })
        }
        for (const doomed of entry.removeIds) {
          await recurringRepository.deleteRecurring(doomed as RecurringId)
        }
        console.info(TAG, 'healed duplicate recurrings', {
          name, kept: entry.keep.id, removed: entry.removeIds.length, repointed: entry.repoints.length,
        })
      }
      const kept = (await recurringRepository.list(userId)).find((r) => r.name === name)
      if (!kept) throw new Error(`${TAG} recurring survivor missing after heal: ${name}`)
      return kept
    }
    await recurringRepository.create({
      userId: uid,
      accountId: spec.accountId,
      categoryId: spec.categoryId,
      name,
      amount: spec.amount, kind: spec.kind, frequency: spec.frequency,
      dayOfMonth: spec.dayOfMonth, hour: spec.hour, isActive: true,
    })
    created.finance = true
    const fresh = (await recurringRepository.list(userId)).find((r) => r.name === name)
    if (!fresh) throw new Error(`${TAG} recurring missing after create: ${name}`)
    return fresh
  }
  const rentRec = await ensureSeedRecurring(`${NS}Alquiler mensual`, {
    accountId: accountIds.checking as AccountId,
    categoryId: catIds.get(`${NS}Alquiler`)!,
    amount: 950, kind: 'expense', frequency: 'monthly',
    dayOfMonth: 1, hour: 9,
  })
  await ensureSeedRecurring(`${NS}Nómina mensual`, {
    accountId: accountIds.checking as AccountId,
    categoryId: catIds.get(`${NS}Nómina`)!,
    amount: 3100, kind: 'income', frequency: 'monthly',
    dayOfMonth: 28, hour: 8,
  })
  const rentRecurringId = rentRec.id as RecurringId

  // ── Finance: transactions (snapshot derived state around the writes) ───
  const beforeSummaries = new Map<string, { income: number; expense: number; netBalance: number }>()
  for (const m of MONTHS) {
    const s = await dashboardRepository.getMonthlySummary(userId, m)
    beforeSummaries.set(m, { income: s?.income ?? 0, expense: s?.expense ?? 0, netBalance: s?.netBalance ?? 0 })
  }
  const beforeBalances = await readBalances()

  const createdPlan: PlanTx[] = []
  // Heal duplicates from earlier partial runs: FK ids are remapped to Convex
  // _ids on the first push round-trip, so a later run's dupe check (keyed on
  // the current ids) can't see pre-remap rows. Match on the remap-stable key
  // (dayKey, amount, kind, name), keep the copy in the current FK namespace,
  // and delete the rest through the repository so triggers reverse cleanly.
  let deduped = 0
  for (const m of MONTHS) {
    const monthTxs = await transactionRepository.list(userId, { monthKey: m }, 500)
    for (const p of PLAN.filter((e) => e.month === m)) {
      const dk = dayKey(m, p.day)
      const matches = monthTxs.filter(
        (t) => t.dayKey === dk && t.amount === p.amount && t.kind === p.kind && t.name === p.name,
      )
      if (matches.length <= 1) continue
      const currentAcct = p.account === 'checking' ? accountIds.checking : accountIds.savings
      const ordered = [...matches].sort((a, b) => Number(b.accountId === currentAcct) - Number(a.accountId === currentAcct))
      for (const extra of ordered.slice(1)) {
        await transactionRepository.deleteTransaction(extra.id)
        deduped += 1
      }
    }
  }
  if (deduped > 0) console.info(TAG, 'deduped transactions from earlier runs', { deduped })

  for (const m of MONTHS) {
    const monthTxs = await transactionRepository.list(userId, { monthKey: m }, 500)
    for (const p of PLAN.filter((e) => e.month === m)) {
      const dk = dayKey(m, p.day)
      // NOTE: intentionally NOT matched on accountId — that id is remapped to
      // the Convex _id after the first push, so it differs across runs (see
      // dedupe above). Plan names are unique within a month.
      const dupe = monthTxs.find(
        (t) => t.dayKey === dk && t.amount === p.amount && t.kind === p.kind && t.name === p.name,
      )
      if (dupe) continue
      const acctId = p.account === 'checking' ? accountIds.checking : accountIds.savings
      await transactionRepository.create({
        userId: uid,
        accountId: acctId,
        ...(p.toAccount ? { toAccountId: (p.toAccount === 'checking' ? accountIds.checking : accountIds.savings) as AccountId } : {}),
        name: p.name,
        amount: p.amount,
        kind: p.kind,
        ...(p.category && catIds.get(p.category) ? { categoryId: catIds.get(p.category)! } : {}),
        ...(p.store && storeIds.get(p.store) ? { storeId: storeIds.get(p.store)! } : {}),
        ...(p.recurring === 'rent' ? { recurringId: rentRecurringId } : {}),
        ...(p.pillar ? { pillar: p.pillar } : {}),
        occurredAt: occurredAt(m, p.day, p.time),
        dayKey: dk,
        transactionTime: p.time,
        source: 'manual',
      })
      createdPlan.push(p)
      created.finance = true
    }
  }

  // ── Fitness: routine + assignments + logs + notes ──────────────────────
  const routines = await routineRepository.list(userId)
  let routine = routines.find((r) => r.name === ROUTINE_NAME) ?? null
  if (!routine) {
    const res = await routineRepository.create({
      userId: uid,
      name: ROUTINE_NAME,
      exercises: ROUTINE_EXERCISES.map((e, i) => ({
        exerciseId: generateId() as ExerciseId,
        name: e.name, sets: e.sets, reps: e.reps, order: i,
        ...(e.trackSides ? { trackSides: true } : {}),
      })),
    })
    routine = res.data
    created.fitness = true
  }
  const routineId = routine.id as RoutineId
  const refs = await routineRepository.listExercises(routineId)
  if (refs.length !== ROUTINE_EXERCISES.length) {
    fail('fitness routine exercises', { expected: ROUTINE_EXERCISES.length, got: refs.length })
  }
  for (const d of ASSIGNMENT_DAYS) {
    await workoutRepository.assignRoutine(userId, d, routineId)
  }
  for (const d of LOG_DAYS) {
    for (const ref of refs) {
      const base = ROUTINE_EXERCISES.find((e) => e.name === ref.name)
      const sets = base?.sets ?? 3
      for (let s = 1; s <= sets; s += 1) {
        const sides: ('left' | 'right' | undefined)[] = ref.trackSides ? ['left', 'right'] : [undefined]
        for (const side of sides) {
          const before = await workoutRepository.getLogsForDay(userId, d)
          const dupe = before.find(
            (l) => l.exerciseId === ref.exerciseId && l.setNumber === s && (l.side ?? undefined) === side,
          )
          if (dupe) continue
          await workoutRepository.logSet(userId, {
            exerciseId: ref.exerciseId,
            dayKey: d,
            setNumber: s,
            reps: ref.reps + (s === sets ? 2 : 0),
            weight: ref.name.includes('Zancada') ? 12 + s : 20 + s * 2,
            ...(side ? { side } : {}),
          })
          created.fitness = true
        }
      }
    }
  }
  const noteTargets = [
    { day: LOG_DAYS[0], text: `${NS}Buenas sensaciones en zancada` },
    { day: LOG_DAYS[2], text: `${NS}Subir peso en sentadilla la próxima` },
  ]
  for (const n of noteTargets) {
    await workoutRepository.upsertNote(userId, {
      exerciseId: refs[0].exerciseId,
      dayKey: n.day,
      notes: n.text,
    })
  }

  // ── Fitness: watch imports (healthKitData time series) ─────────────────
  for (const w of WORKOUTS) {
    const rnd = mulberry32(w.seed)
    const start = Date.UTC(2026, 7, w.day, 17, 0, 0)
    const heartRateData = Array.from({ length: HR_SAMPLES }, (_, i) => ({
      date: new Date(start + (i * w.duration * 1000) / HR_SAMPLES).toISOString(),
      avg: Math.round((w.baseHr + (rnd() - 0.5) * 24) * 10) / 10,
      source: 'Apple Watch',
      units: 'count/min',
    }))
    const activeEnergyData = Array.from({ length: ENERGY_SAMPLES }, (_, i) => ({
      date: new Date(start + (i * w.duration * 1000) / ENERGY_SAMPLES).toISOString(),
      qty: Math.round((w.baseHr - 60 + rnd() * 8) * 10) / 10,
      source: 'Apple Watch',
      units: 'kJ',
    }))
    const avgs = heartRateData.map((h) => h.avg)
    const res = await workoutRepository.importWorkout(userId, {
      externalId: `dev-seed-healthkit-${w.key}`,
      dayKey: w.dayKey,
      startedAt: start,
      endedAt: start + w.duration * 1000,
      durationSeconds: w.duration,
      name: w.name,
      healthKitData: {
        heartRateData,
        activeEnergyData,
        avgHeartRate: Math.round((avgs.reduce((a, b) => a + b, 0) / avgs.length) * 10) / 10,
        maxHeartRate: Math.max(...avgs),
        minHeartRate: Math.min(...avgs),
        activeEnergyBurnedKJ: Math.round(activeEnergyData.reduce((a, b) => a + b.qty, 0) * 10) / 10,
      },
      ...(w.meta ? { userMeta: { url: 'https://example.test/dev-seed/fuerza', lugar: 'Casa' } } : {}),
      source: 'healthkit',
    })
    if (res.queued) created.workouts = true
  }

  // ── Health: trackers (reuse same-type; readers take trackers[0]) ───────
  async function ensureTracker(type: TrackerType, name: string, sortOrder: number, config: Record<string, unknown>): Promise<string> {
    const existing = await trackerRepository.list(userId, { type })
    if (existing.length > 0) return existing[0].id
    const res = await trackerRepository.create({
      userId: uid, type, name, enabled: true, sortOrder, config,
    })
    created.health = true
    return res.data.id
  }
  const stepsTrackerId = await ensureTracker('steps', `${NS}Pasos`, 0, { unit: 'steps', defaultDailyGoalSteps: 8000 })
  const weightTrackerId = await ensureTracker('weight', `${NS}Peso`, 1, { desiredLossRate: 0.5, goalWeight: 80, unit: 'kg' })
  const caloriesTrackerId = await ensureTracker('calories', `${NS}Calorías`, 2, { goalDaily: 2400, goalDailyCalories: 2400, unit: 'cal' })
  const medicationTrackerId = await ensureTracker('medication', `${NS}Medicación`, 3, { intervalDays: 7, selectedMedication: 'none' })
  const measurementTrackerId = await ensureTracker('measurement', `${NS}Medidas`, 4, { fields: ['body_fat', 'arms', 'waist', 'calves', 'hips', 'chest', 'neck', 'thighs'] })

  // monthlyGoals history on the steps tracker (goal over time). Re-read the
  // tracker per month: saveStepsGoal merges into the passed config, so reusing
  // one stale snapshot would keep only the last month.
  for (const g of STEP_GOALS) {
    const t = (await trackerRepository.list(userId, { type: 'steps' }))[0] ?? null
    if (!t) fail('health steps tracker present', { month: g.month })
    await saveStepsGoal({ userId: uid, tracker: t, monthKey: g.month, goal: g.goal })
  }

  async function ensureEvent(
    trackerId: string,
    trackerType: TrackerType,
    day: string,
    data: HealthEvent['data'],
    opts?: { source?: string; parentEventId?: string; cycleDay?: number },
  ): Promise<void> {
    const occurred = Date.UTC(Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1, Number(day.slice(8, 10)), 9, 0, 0)
    const existing = await eventRepository.listByTracker(userId, trackerId, { limit: 500 })
    const dupe = existing.find(
      (e) => e.dayKey === day && JSON.stringify(e.data) === JSON.stringify({ ...data }),
    )
    if (dupe) return
    await eventRepository.create({
      userId: uid,
      trackerId,
      trackerType,
      occurredAt: occurred,
      dayKey: day,
      data,
      source: opts?.source ?? 'manual',
      ...(opts?.parentEventId ? { parentEventId: opts.parentEventId } : {}),
      ...(opts?.cycleDay !== undefined ? { cycleDay: opts.cycleDay } : {}),
    })
    created.health = true
  }

  for (const s of STEP_EVENTS) {
    await ensureEvent(stepsTrackerId, 'steps', s.dayKey, { entryType: 'steps', steps: s.steps }, { source: s.source })
  }
  for (const wgt of WEIGHT_EVENTS) {
    await ensureEvent(weightTrackerId, 'weight', wgt.dayKey, { entryType: 'weight', weight: wgt.weight })
  }
  await ensureEvent(caloriesTrackerId, 'calories', '2026-08-10', { entryType: 'calories', calories: 2350 })
  await ensureEvent(caloriesTrackerId, 'calories', '2026-08-17', { entryType: 'calories', calories: 2410 })
  await ensureEvent(measurementTrackerId, 'measurement', '2026-06-05', {
    entryType: 'measurements', waist: 92, hips: 104, body_fat: 24.5,
  })
  await ensureEvent(measurementTrackerId, 'measurement', '2026-08-07', {
    entryType: 'measurements', waist: 90, hips: 102, body_fat: 23.1,
  })
  // Medication injection + one cycle-day child.
  const medEvents = await eventRepository.listByTracker(userId, medicationTrackerId, { limit: 500 })
  let parent = medEvents.find((e) => e.dayKey === '2026-08-03' && e.trackerType === 'medication' && !e.parentEventId) ?? null
  if (!parent) {
    const res = await eventRepository.create({
      userId: uid,
      trackerId: medicationTrackerId,
      trackerType: 'medication',
      occurredAt: Date.UTC(2026, 7, 3, 9, 0, 0),
      dayKey: '2026-08-03',
      data: { entryType: 'health', subType: 'injection', payload: { medication: `${NS}TestMed`, doseMg: 0.5, site: 'stomach', cycleLength: 7 } },
      source: 'manual',
    })
    parent = res.data
    created.health = true
  }
  await ensureEvent(medicationTrackerId, 'medication', '2026-08-04', {
    entryType: 'health', subType: 'injection_day_effects', payload: { sideEffects: [{ effect: 'mild_nausea', severity: 1 }], notes: '' },
  }, { parentEventId: parent.id })

  // Best-effort push so the dev deployment converges (server triggers compute
  // the server-side summaries from the same rows).
  try {
    await getSyncEngine()?.push()
  } catch (err) {
    console.warn(TAG, 'push failed (local seed still valid)', String(err))
  }

  // ── Trigger-consistency verification ───────────────────────────────────
  await verifyFinance(userId, beforeSummaries, beforeBalances, createdPlan, checks)
  await verifyFitness(userId, routineId, checks)
  await verifyHealth(userId, stepsTrackerId, weightTrackerId, caloriesTrackerId, medicationTrackerId, measurementTrackerId, checks)

  console.info(TAG, 'seeded', { userId, created, checks: checks.length })
  for (const c of checks) console.info(TAG, 'check', c)
  return { created, checks }
}

// Expected seeded deltas, computed from the plan entries actually created this
// run (mirror of trigger semantics: income/expense from kind; transfer moves
// movements only). A partial re-run only asserts its own remainder.
function expectedMonthDelta(rows: PlanTx[], month: string): { income: number; expense: number; net: number } {
  const inMonth = rows.filter((p) => p.month === month)
  const income = inMonth.filter((p) => p.kind === 'income').reduce((a, p) => a + p.amount, 0)
  const expense = inMonth.filter((p) => p.kind === 'expense').reduce((a, p) => a + p.amount, 0)
  return { income, expense, net: income - expense }
}

function expectedMovementDelta(rows: PlanTx[], account: 'checking' | 'savings'): number {
  let m = 0
  for (const p of rows) {
    if (p.kind === 'income' && p.account === account) m += p.amount
    else if (p.kind === 'expense' && p.account === account) m -= p.amount
    else if (p.kind === 'transfer') {
      if (p.account === account) m -= p.amount
      if (p.toAccount === account) m += p.amount
    }
  }
  return m
}

async function verifyFinance(
  userId: string,
  beforeSummaries: Map<string, { income: number; expense: number; netBalance: number }>,
  beforeBalances: Map<string, number>,
  createdPlan: PlanTx[],
  checks: string[],
): Promise<void> {
  const accounts = await accountRepository.list(userId)
  const checking = accounts.find((a) => a.name === `${NS}Nómina`)
  const savings = accounts.find((a) => a.name === `${NS}Ahorro`)
  if (!checking || !savings) fail('finance seed accounts present', { checking: !!checking, savings: !!savings })

  for (const m of MONTHS) {
    const s = await dashboardRepository.getMonthlySummary(userId, m)
    if (!s) fail('finance summary row exists', { month: m })
    if (createdPlan.length > 0) {
      // Exact delta proof: the writes made this run moved the derived row by
      // exactly the planned amounts (robust to pre-existing dev data and to
      // partial re-runs — only this run's remainder is asserted).
      const before = beforeSummaries.get(m)
      if (!before) fail('finance summary baseline', { month: m })
      const exp = expectedMonthDelta(createdPlan, m)
      if (!close(s.income - before.income, exp.income)) {
        fail('finance summary income delta', { month: m, got: s.income - before.income, want: exp.income })
      }
      if (!close(s.expense - before.expense, exp.expense)) {
        fail('finance summary expense delta', { month: m, got: s.expense - before.expense, want: exp.expense })
      }
      if (!close(s.netBalance - before.netBalance, exp.net)) {
        fail('finance summary netBalance delta', { month: m, got: s.netBalance - before.netBalance, want: exp.net })
      }
      checks.push(`finance ${m}: income Δ=${(s.income - before.income).toFixed(2)} expense Δ=${(s.expense - before.expense).toFixed(2)} net Δ=${(s.netBalance - before.netBalance).toFixed(2)}`)
    }
    // Always (fresh or re-run): structural proof — the derived row matches a
    // fresh recompute over every transaction in the month, mirroring
    // accumulateDelta (excludeFromBudget rows don't count).
    const txs = await transactionRepository.list(userId, { monthKey: m }, 500)
    const counted = txs.filter((t) => !t.excludeFromBudget)
    const income = counted.filter((t) => t.kind === 'income').reduce((a, t) => a + t.amount, 0)
    const expense = counted.filter((t) => t.kind === 'expense').reduce((a, t) => a + t.amount, 0)
    if (!close(s.income, income) || !close(s.expense, expense) || !close(s.netBalance, income - expense)) {
      fail('finance summary matches ledger recompute', { month: m, summary: { income: s.income, expense: s.expense, netBalance: s.netBalance }, income, expense })
    }
    checks.push(`finance ${m}: summary matches ledger recompute (income=${s.income.toFixed(2)} expense=${s.expense.toFixed(2)})`)
  }

  // Category + movement dimensions are populated (not just the totals).
  // NOTE: nested shapes differ by writer — local triggers store RECORDS
  // ({id: amount}) while the server trigger stores ARRAYS (and always [] for
  // accountMovements). A sync pull can swap the row mid-verification, so the
  // checks below normalize both shapes instead of assuming one.
  const db = await getDb()
  for (const m of MONTHS) {
    const raw = await db
      .select()
      .from(financeMonthlySummaries)
      .where(and(eq(financeMonthlySummaries.userId, userId), eq(financeMonthlySummaries.monthKey, m)))
      .get()
    const row = raw ?? null
    if (!row) fail('finance summary row listed', { month: m })
    const catEntries = normalizeTotals(row.categoryTotals)
    if (catEntries.length < 4) fail('finance categoryTotals populated', { month: m, entries: catEntries.length })
    const rentCat = catEntries.find((e) => close(e.amount, 950))
    if (!rentCat) fail('finance categoryTotals tracks rent', { month: m, catEntries })
    const movEntries = normalizeTotals(row.accountMovements)
    if (movEntries.length === 0) {
      // Server-shaped row (arrays, movements always []): totals above already
      // prove the trigger ran; movements are a local-only dimension.
      checks.push(`finance ${m}: server-shaped row (arrays); ${catEntries.length} categories, rent=950`)
    } else {
      checks.push(`finance ${m}: ${catEntries.length} categories, ${movEntries.length} account(s), rent=950`)
    }
    const recArr = (row.recurringTransactions ?? []) as { recurringId: string; amount: number }[]
    const rent = Array.isArray(recArr) ? recArr.find((r) => close(r.amount, 950)) : undefined
    if (!rent) fail('finance recurringTransactions tracks rent', { month: m, recArr })
  }

  // Balance movements moved by exactly the seeded amounts.
  if (createdPlan.length > 0) {
    const after = await readBalances()
    const idFor = (prefix: 'checking' | 'savings'): string | undefined => {
      const id = prefix === 'checking' ? checking!.id : savings!.id
      if (after.has(id)) return id
      return undefined
    }
    for (const prefix of ['checking', 'savings'] as const) {
      const key = idFor(prefix)
      const got = (key ? after.get(key)! : 0) - (beforeBalances.get(key ?? '') ?? 0)
      const want = expectedMovementDelta(createdPlan, prefix)
      if (!close(got, want)) fail('finance account balance delta', { account: prefix, got, want })
      checks.push(`finance balance ${prefix}: Δ=${got.toFixed(2)}`)
    }
  }

  // Always: every balance row matches a recompute over the full ledger,
  // mirroring computeBalanceDeltas (insert semantics; no excludeFromBudget
  // guard on the balance path). Reads raw rows — the repository row type
  // omits some trigger-relevant columns (e.g. creditCardPaymentCreditAccountId).
  {
    const db = await getDb()
    const allRows = await db
      .select()
      .from(financeTransactions)
      .where(eq(financeTransactions.userId, userId))
      .all()
    const allAccounts = await accountRepository.list(userId)
    const typeById = new Map(allAccounts.map((a) => [a.id, a.type]))
    const want = new Map<string, number>()
    const add = (id: string, d: number): void => {
      want.set(id, (want.get(id) ?? 0) + d)
    }
    for (const t of allRows) {
      const acctType = typeById.get(t.accountId as AccountId)
      if (t.kind === 'initial_balance') {
        add(t.accountId, acctType === 'credit' ? -t.amount : t.amount)
      } else if (t.kind === 'income') {
        add(t.accountId, t.amount)
      } else if (t.kind === 'expense' || t.kind === 'transfer') {
        add(t.accountId, -t.amount)
        if (t.kind === 'transfer' && t.toAccountId) add(t.toAccountId, t.amount)
      }
      if (t.creditCardPaymentCreditAccountId) add(t.creditCardPaymentCreditAccountId, t.amount)
    }
    const got = await readBalances()
    for (const [id, w] of want) {
      if (!close(got.get(id) ?? 0, w)) fail('finance balance matches ledger recompute', { accountId: id, got: got.get(id) ?? 0, want: w })
    }
    checks.push(`finance balances: ${want.size} account(s) match ledger recompute`)
  }
}

async function verifyFitness(userId: string, routineId: RoutineId, checks: string[]): Promise<void> {
  const refs = await routineRepository.listExercises(routineId)
  if (refs.length !== ROUTINE_EXERCISES.length) fail('fitness exercises', { got: refs.length })

  const assignments = await workoutRepository.getAssignmentsForRange(userId, '2026-08-01', '2026-08-31')
  const seeded = assignments.filter((a) => ASSIGNMENT_DAYS.includes(a.dayKey))
  if (seeded.length !== ASSIGNMENT_DAYS.length) {
    fail('fitness assignments', { expected: ASSIGNMENT_DAYS.length, got: seeded.length })
  }

  let logs = 0
  for (const d of LOG_DAYS) {
    logs += (await workoutRepository.getLogsForDay(userId, d)).length
  }
  // 3 exercises; Zancada logs left+right per set: (2 sides × 3 sets) + 3 + 3 = 12/day.
  const perDay = ROUTINE_EXERCISES.reduce((a, e) => a + e.sets * (e.trackSides ? 2 : 1), 0)
  if (logs !== perDay * LOG_DAYS.length) fail('fitness logs', { expected: perDay * LOG_DAYS.length, got: logs })

  let notes = 0
  for (const d of LOG_DAYS) {
    notes += (await workoutRepository.getNotesForDay(userId, d)).length
  }
  if (notes < 2) fail('fitness notes', { got: notes })

  const workouts = await workoutRepository.listWorkouts(userId, { userId: userId as UserId, limit: 500 })
  const seededWorkouts = workouts.filter((w) => w.externalId.startsWith('dev-seed-healthkit-'))
  if (seededWorkouts.length !== WORKOUTS.length) {
    fail('fitness workouts', { expected: WORKOUTS.length, got: seededWorkouts.length })
  }
  for (const w of seededWorkouts) {
    const hk = (w.healthKitData ?? {}) as Record<string, unknown>
    const hr = hk['heartRateData']
    const en = hk['activeEnergyData']
    if (!Array.isArray(hr) || hr.length !== HR_SAMPLES || !Array.isArray(en) || en.length !== ENERGY_SAMPLES) {
      fail('fitness workout healthKitData samples', { workout: w.name, hr: Array.isArray(hr) ? hr.length : '?', en: Array.isArray(en) ? en.length : '?' })
    }
    if (typeof hk['avgHeartRate'] !== 'number') fail('fitness workout avgHeartRate', { workout: w.name })
  }
  checks.push(`fitness: routine(3 ex), ${seeded.length} assignments, ${logs} logs, ${notes} notes, ${seededWorkouts.length} workouts × ${HR_SAMPLES}HR/${ENERGY_SAMPLES}EN`)
}

async function verifyHealth(
  userId: string,
  stepsTrackerId: string,
  weightTrackerId: string,
  caloriesTrackerId: string,
  medicationTrackerId: string,
  measurementTrackerId: string,
  checks: string[],
): Promise<void> {
  const steps = await eventRepository.listByTracker(userId, stepsTrackerId, { limit: 500 })
  const weight = await eventRepository.listByTracker(userId, weightTrackerId, { limit: 500 })
  const calories = await eventRepository.listByTracker(userId, caloriesTrackerId, { limit: 500 })
  const medication = await eventRepository.listByTracker(userId, medicationTrackerId, { limit: 500 })
  const measurement = await eventRepository.listByTracker(userId, measurementTrackerId, { limit: 500 })

  const has = (list: typeof steps, dayKey: string): boolean => list.some((e) => e.dayKey === dayKey)
  for (const s of STEP_EVENTS) {
    if (!has(steps, s.dayKey)) fail('health steps event', { dayKey: s.dayKey })
  }
  for (const w of WEIGHT_EVENTS) {
    if (!has(weight, w.dayKey)) fail('health weight event', { dayKey: w.dayKey })
  }
  if (calories.length < 2) fail('health calories events', { got: calories.length })
  if (measurement.length < 2) fail('health measurement events', { got: measurement.length })
  if (medication.length < 2) fail('health medication events', { got: medication.length })
  const distinctSteps = new Set(steps.map((e) => JSON.stringify(e.data)))
  if (distinctSteps.size < STEP_EVENTS.length) fail('health steps values varied', { distinct: distinctSteps.size })

  const trackers = await trackerRepository.list(userId)
  const stepsTracker = trackers.find((t) => t.id === stepsTrackerId)
  const goals = (stepsTracker?.config?.['monthlyGoals'] ?? {}) as Record<string, { goal: number }>
  for (const g of STEP_GOALS) {
    if (goals[g.month]?.goal !== g.goal) fail('health steps monthlyGoals', { month: g.month, got: goals[g.month]?.goal, want: g.goal })
  }
  checks.push(`health: steps=${steps.length} weight=${weight.length} calories=${calories.length} measurement=${measurement.length} medication=${medication.length}, monthlyGoals=${STEP_GOALS.length} months`)
}

export const devSeedFixture = { tag: TAG, months: MONTHS }

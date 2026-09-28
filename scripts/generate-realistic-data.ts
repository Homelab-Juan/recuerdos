// Deterministic 120-day realistic data generator (`?seed=realistic`).
//
// WHY THIS EXISTS: the local dataset is stale for the recent period — the dev
// seed ends its ledger at 2026-09-05, its workouts at 2026-03 and its health
// events at 2026-04. Every question the assistant is most likely to be asked
// ("how much did I spend this week?", "show my workouts", "how has my weight
// changed") therefore lands on an empty window, and the product reads as broken
// on first run. This fills the trailing ~120 days with plausible,
// internally-consistent data so every intent in
// `lib/ai/v2/planner/{deterministic,intents}.ts` has rows to aggregate.
//
// WRITE PATH — same rule as `scripts/seed-dev-account-data.ts` (read its header
// before changing anything here): every row is created through the app-level
// repository the UI itself uses, so `applyTransactionTriggers()` populates the
// derived tables (`finance_monthly_summaries`, `finance_account_balances`)
// and the sync push is enqueued. A raw `db.insert()` would leave `/finance`
// rendering empty despite rows existing. The repository barrel is imported
// lazily inside the writer so the pure planner below stays importable from the
// edge-runtime test env, where `expo-sqlite` cannot load.
//
// DETERMINISM: every value comes from seeded `mulberry32` streams (one per
// domain, so adding a section cannot shift the others) keyed off an injectable
// `now`. `Math.random()` is never used — the same day must always produce the
// same ledger, or "re-run and compare" is meaningless.
//
// RECENCY: discretionary spending and training are weighted towards the present
// (weight 1.0 on the last day → 0.45 at the far edge) because real life is
// denser now, and it is what makes the trend / period-over-period views
// interesting rather than flat.
//
// IDEMPOTENCY: every entity is found by natural key first (account / category /
// store / recurring / goal name, routine name, `(tracker, dayKey, data)` for
// events, `(dayKey, kind, amount, name)` for transactions, `externalId` for
// workouts) and reused when present, so re-running never duplicates or
// double-counts. A user WILL press refresh.
//
// `?seed=clear` SCOPING: everything this generator creates is namespaced —
// `RealData · ` on every name, `realistic-` on workout external ids,
// `realistic-seed` on health event sources. `clearRealisticData()` deletes
// exactly the rows carrying those markers and nothing else, so it can never
// touch hand-entered or `?seed=dev-account` data. It is destructive and
// therefore refuses to run without an explicit `confirm: true`.
//
// Dev-only: refuses to run when `__DEV__` is false. Local SQLite only — it
// never reads or writes the Convex backend and never pushes (writes stay in
// the sync queue, where the app's own engine drains them to the dev deployment
// exactly like any other local write).

import type {
  AccountId,
  CategoryId,
  ExerciseId,
  GoalId,
  RecurringId,
  RoutineId,
  StoreId,
  UserId,
} from '@/lib/types/branded'
import type {
  AccountType,
  FinancePillar,
  RecurringFrequency,
  TransactionKind,
} from '@/lib/types/finance'
import type { HealthEventData, TrackerType } from '@/lib/types/health'

const TAG = '[generate-realistic-data]'

/** Namespace on every generated `name`. Also the `?seed=clear` delete marker. */
export const REALISTIC_NAMESPACE = 'RealData · '

/** `fitness_workouts.external_id` prefix. */
export const REALISTIC_WORKOUT_PREFIX = 'realistic-'

/** `health_events.source` written on every generated event. */
export const REALISTIC_EVENT_SOURCE = 'realistic-seed'

export const DEFAULT_WINDOW_DAYS = 120
const DEFAULT_SEED = 20260601

/** Days-ago band (inclusive, never touches an event) with no training at all. */
const TRAINING_GAP_FROM_DAYS_AGO = 69
const TRAINING_GAP_TO_DAYS_AGO = 56
/** Weight stops falling here, so a plateau detector has something real. */
const WEIGHT_PLATEAU_DAYS_AGO = 26
/** Month scan horizon for the scoped clear. */
const CLEAR_MONTH_SCAN = 24
/** Per-run ceiling on FK repairs, so a mirrored profile cannot dominate a run. */
const FK_REPAIR_LIMIT = 400

// ── 0 · Deterministic PRNG ────────────────────────────────────────────────────

type Rng = {
  next: () => number
  range: (min: number, max: number) => number
  int: (min: number, max: number) => number
  chance: (p: number) => boolean
  pick: <T>(items: readonly T[]) => T
  /** Knuth Poisson — natural counts for "0–3 coffees a day" style draws. */
  count: (lambda: number) => number
}

function makeRng(seed: number): Rng {
  let s = seed >>> 0
  const next = (): number => {
    s = (s + 0x6d2b79f5) >>> 0
    let t = Math.imul(s ^ (s >>> 15), 1 | s)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  return {
    next,
    range: (min, max) => min + next() * (max - min),
    int: (min, max) => min + Math.floor(next() * (max - min + 1)),
    chance: (p) => next() < p,
    pick: (items) => items[Math.floor(next() * items.length)],
    count: (lambda) => {
      const limit = Math.exp(-lambda)
      let k = 0
      let p = 1
      do {
        k += 1
        p *= next()
      } while (p > limit)
      return k - 1
    },
  }
}

function money(value: number): number {
  return Math.round(value * 100) / 100
}

function hashOf(text: string): number {
  let hash = 2166136261
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i)
    hash = Math.imul(hash, 16777619)
  }
  return hash >>> 0
}

// ── 0 · Date helpers (all UTC; the ledger is day-granular) ────────────────────

const MS_PER_DAY = 86_400_000

function dayKeyOf(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10)
}

function addDays(dayKey: string, delta: number): string {
  return dayKeyOf(Date.parse(`${dayKey}T00:00:00.000Z`) + delta * MS_PER_DAY)
}

function daysAgoKey(now: Date, daysAgo: number): string {
  return dayKeyOf(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()) - daysAgo * MS_PER_DAY,
  )
}

function weekdayOf(dayKey: string): number {
  return new Date(`${dayKey}T00:00:00.000Z`).getUTCDay()
}

function daysInMonthOf(dayKey: string): number {
  const [year, month] = dayKey.split('-').map(Number)
  return new Date(Date.UTC(year, month, 0)).getUTCDate()
}

function clampDay(dayKey: string, dayOfMonth: number): number {
  return Math.min(dayOfMonth, daysInMonthOf(dayKey))
}

function occurredAtOf(dayKey: string, time: string): number {
  const [hour, minute] = time.split(':').map(Number)
  return Date.parse(`${dayKey}T00:00:00.000Z`) + hour * 3_600_000 + minute * 60_000
}

function hhmm(hour: number, minute: number): string {
  return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`
}

function monthKeyOf(dayKey: string): string {
  return dayKey.slice(0, 7)
}

function isWeekend(dayKey: string): boolean {
  const day = weekdayOf(dayKey)
  return day === 0 || day === 6
}

function addMonths(dayKey: string, months: number): string {
  const [year, month] = dayKey.split('-').map(Number)
  const shifted = new Date(Date.UTC(year, month - 1 + months, 1))
  const lastDay = new Date(
    Date.UTC(shifted.getUTCFullYear(), shifted.getUTCMonth() + 1, 0),
  ).getUTCDate()
  return dayKeyOf(
    Date.UTC(shifted.getUTCFullYear(), shifted.getUTCMonth(), Math.min(Number(dayKey.slice(8, 10)), lastDay)),
  )
}

function monthSequence(monthKey: string, fromMonthKey: string): number {
  const [fy, fm] = fromMonthKey.split('-').map(Number)
  const [ty, tm] = monthKey.split('-').map(Number)
  return (ty - fy) * 12 + (tm - fm)
}

// ── 1 · Natural keys (the idempotency contract, exported for the tests) ───────

/**
 * `(dayKey, kind, amount, name)` — remap-stable on purpose: FK ids change
 * after the first sync push, so they cannot be part of the key. This is the
 * same key `scripts/seed-dev-account-data.ts` dedupes on.
 */
export function transactionNaturalKey(tx: {
  dayKey: string
  kind: string
  amount: number
  name?: string | null
}): string {
  return `${tx.dayKey}|${tx.kind}|${Number(tx.amount).toFixed(2)}|${tx.name ?? ''}`
}

export function eventNaturalKey(dayKey: string, data: HealthEventData): string {
  return `${dayKey}|${JSON.stringify(data)}`
}

// ── 2 · Static catalogues ─────────────────────────────────────────────────────

type CategorySpec = { key: string; parent?: string; color: string }

const CATEGORIES: CategorySpec[] = [
  { key: 'Hogar', color: '#4f9cf9' },
  { key: 'Alquiler', parent: 'Hogar', color: '#4f9cf9' },
  { key: 'Luz y gas', parent: 'Hogar', color: '#6fb4ff' },
  { key: 'Agua', parent: 'Hogar', color: '#8fc6ff' },
  { key: 'Fibra y móvil', parent: 'Hogar', color: '#6fb4ff' },
  { key: 'Comida', color: '#58c98a' },
  { key: 'Supermercado', parent: 'Comida', color: '#58c98a' },
  { key: 'Restaurantes', parent: 'Comida', color: '#79dba4' },
  { key: 'Cafés', parent: 'Comida', color: '#97e5bd' },
  { key: 'Transporte', color: '#f2a35e' },
  { key: 'Abono transporte', parent: 'Transporte', color: '#f2a35e' },
  { key: 'Combustible', parent: 'Transporte', color: '#f7bd8c' },
  { key: 'Transporte puntual', parent: 'Transporte', color: '#f7bd8c' },
  { key: 'Ocio', color: '#b48cf2' },
  { key: 'Suscripciones', parent: 'Ocio', color: '#b48cf2' },
  { key: 'Salidas', parent: 'Ocio', color: '#cbb0f6' },
  { key: 'Compras', color: '#ef7f9b' },
  { key: 'Salud', color: '#57c7c1' },
  { key: 'Gimnasio', parent: 'Salud', color: '#57c7c1' },
  { key: 'Farmacia', parent: 'Salud', color: '#8bded9' },
  { key: 'Seguros', color: '#8fa3bf' },
  { key: 'Ahorro', color: '#9ad46f' },
  { key: 'Nómina', color: '#e0c65a' },
  { key: 'Extras', color: '#c9b458' },
]

const STORES = [
  'Mercadona',
  'Lidl',
  'Carrefour Express',
  'Frutería La Huerta',
  'Panadería del Barrio',
  'Farmacia Central',
  'Cafetería Estrella',
  'Casa Bonay',
  'La Esquina',
  'Irish Pub',
  'Pizzería Napoli',
  'Repsol',
  'Cepsa',
  'Sala Rex',
  'Decathlon',
  'Ikea',
  'Zara',
] as const

/** Fixed monthly bills. `jitter` is the fraction the amount may drift month to month. */
type MonthlySpec = {
  key: string
  category: string
  amount: number
  day: number
  hour: number
  minute: number
  jitter?: number
  frequency?: RecurringFrequency
  name: string
}

const MONTHLY_BILLS: MonthlySpec[] = [
  { key: 'alquiler', category: 'Alquiler', amount: 1075, day: 1, hour: 9, minute: 5, name: 'Alquiler' },
  { key: 'transporte-abono', category: 'Abono transporte', amount: 54.6, day: 2, hour: 8, minute: 20, name: 'Abono transporte' },
  { key: 'gimnasio', category: 'Gimnasio', amount: 39.9, day: 5, hour: 19, minute: 0, name: 'Cuota del gimnasio' },
  { key: 'luz', category: 'Luz y gas', amount: 78.4, day: 8, hour: 10, minute: 15, jitter: 0.28, name: 'Factura luz y gas' },
  { key: 'agua', category: 'Agua', amount: 31.75, day: 12, hour: 10, minute: 30, jitter: 0.2, name: 'Factura de agua' },
  { key: 'fibra', category: 'Fibra y móvil', amount: 45.9, day: 15, hour: 9, minute: 45, name: 'Fibra y móvil' },
  { key: 'netflix', category: 'Suscripciones', amount: 12.99, day: 18, hour: 21, minute: 10, name: 'Netflix' },
  { key: 'spotify', category: 'Suscripciones', amount: 14.99, day: 20, hour: 21, minute: 5, name: 'Spotify Familiar' },
  { key: 'seguro', category: 'Seguros', amount: 385, day: 26, hour: 11, minute: 0, frequency: 'yearly', name: 'Seguro del coche' },
]

const SALARY = { key: 'nomina', category: 'Nómina', amount: 3580, day: 28, hour: 8, minute: 0, name: 'Nómina' }
const SIDE_INCOME = { key: 'extras', category: 'Extras', amount: 165, day: 15, hour: 17, minute: 30, name: 'Trabajo puntual' }
const SAVINGS_TRANSFER = { amount: 300, day: 2, hour: 9, minute: 30, name: 'Ahorro mensual' }

/** Monthly budget rules so `/finance` has something to be over or under. */
const BUDGET_RULES: { category: string; amount: number }[] = [
  { category: 'Supermercado', amount: 520 },
  { category: 'Restaurantes', amount: 260 },
  { category: 'Cafés', amount: 70 },
  { category: 'Combustible', amount: 80 },
  { category: 'Transporte puntual', amount: 45 },
  { category: 'Salidas', amount: 120 },
  { category: 'Compras', amount: 110 },
  { category: 'Farmacia', amount: 45 },
]

type GoalSpec = {
  key: string
  targetAmount: number
  months: number
  monthlyPace: number
  monthlyAllocation: number
  /** Allocations only for the first N months of the window. */
  monthsWithAllocation?: number
}

const GOALS: GoalSpec[] = [
  { key: 'Fondo de emergencia', targetAmount: 6000, months: 14, monthlyPace: 180, monthlyAllocation: 180 },
  { key: 'Viaje a Islandia', targetAmount: 1800, months: 8, monthlyPace: 130, monthlyAllocation: 130 },
  { key: 'Portátil nuevo', targetAmount: 900, months: 5, monthlyPace: 70, monthlyAllocation: 70, monthsWithAllocation: 2 },
]

const ROUTINE_STRENGTH = 'Fuerza 3 días'
const ROUTINE_CARDIO = 'Carrera larga'
const ROUTINE_MOBILITY = 'Movilidad'

type PlanExercise = {
  name: string
  sets: number
  reps: number
  baseWeight: number
  trackSides?: boolean
}

const EXERCISES: PlanExercise[] = [
  { name: 'Sentadilla', sets: 3, reps: 10, baseWeight: 42.5 },
  { name: 'Press de banca', sets: 3, reps: 8, baseWeight: 32.5 },
  { name: 'Remo con mancuerna', sets: 3, reps: 10, baseWeight: 24, trackSides: true },
  { name: 'Zancada', sets: 3, reps: 10, baseWeight: 14, trackSides: true },
]

const TRACKERS: { type: TrackerType; name: string; sortOrder: number; config: Record<string, unknown> }[] = [
  { type: 'steps', name: 'Pasos', sortOrder: 0, config: { unit: 'steps', defaultDailyGoalSteps: 7500 } },
  { type: 'weight', name: 'Peso', sortOrder: 1, config: { unit: 'kg', goalWeight: 84, desiredLossRate: 0.5 } },
  { type: 'calories', name: 'Calorías', sortOrder: 2, config: { unit: 'cal', goalDaily: 2400, goalDailyCalories: 2400 } },
  {
    type: 'measurement',
    name: 'Medidas',
    sortOrder: 3,
    config: { fields: ['body_fat', 'waist', 'hips', 'chest', 'arms', 'thighs', 'calves', 'neck'] },
  },
  { type: 'medication', name: 'Medicación', sortOrder: 4, config: { intervalDays: 7, selectedMedication: 'none' } },
]

const MEASUREMENT_CURVES: { field: string; from: number; to: number }[] = [
  { field: 'body_fat', from: 24.8, to: 21.6 },
  { field: 'waist', from: 92, to: 86.5 },
  { field: 'hips', from: 104, to: 98.5 },
  { field: 'chest', from: 104, to: 101.5 },
  { field: 'arms', from: 36.5, to: 35.4 },
  { field: 'thighs', from: 58, to: 55.5 },
  { field: 'calves', from: 39, to: 38.2 },
  { field: 'neck', from: 39.5, to: 38.4 },
]

const WEIGHT_START = 92.6
/** kg the user is lighter per day, going back before the plateau band. */
const WEIGHT_LOSS_PER_DAY = 0.052

// ── 3 · Plan shapes ───────────────────────────────────────────────────────────

export type AccountKey = 'checking' | 'savings'

export interface PlannedAccount {
  key: AccountKey
  name: string
  type: AccountType
}

export interface PlannedCategory {
  key: string
  name: string
  parentKey?: string
  color: string
}

export interface PlannedRecurring {
  key: string
  name: string
  accountKey: AccountKey
  categoryKey: string
  kind: 'income' | 'expense'
  amount: number
  frequency: RecurringFrequency
  dayOfMonth: number
  hour: number
}

export interface PlannedBudgetRule {
  categoryKey: string
  pillar: FinancePillar
  kind: 'fixed' | 'goal'
  amount: number
  frequency: RecurringFrequency
  goalKey?: string
}

export interface PlannedGoal {
  key: string
  name: string
  categoryKey: string
  targetAmount: number
  startDayKey: string
  estimatedGoalDayKey: string
  userMonthlyPace: number
}

export interface PlannedStore {
  key: string
  name: string
}

export interface PlannedTransaction {
  kind: TransactionKind
  accountKey: AccountKey
  toAccountKey?: AccountKey
  categoryKey?: string
  /** `PlannedStore.key`, not the name: the store map is keyed by key. */
  storeKey?: string
  recurringKey?: string
  goalContributions?: { goalKey: string; amount: number }[]
  name: string
  amount: number
  pillar?: FinancePillar
  dayKey: string
  time?: string
  occurredAt: number
}

export interface PlannedAssignment {
  dayKey: string
  routineKey: string
}

export interface PlannedWorkout {
  externalId: string
  dayKey: string
  name: string
  startedAt: number
  endedAt: number
  durationSeconds: number
  baseHeartRate: number
  heartRateSamples: number
  energySamples: number
  lugar?: string
}

export interface PlannedSetLog {
  dayKey: string
  exerciseName: string
  setNumber: number
  reps: number
  weight: number
  side?: 'left' | 'right'
}

export interface PlannedNote {
  dayKey: string
  exerciseName: string
  notes: string
}

export interface PlannedTracker {
  type: TrackerType
  name: string
  sortOrder: number
  config: Record<string, unknown>
}

export interface PlannedEvent {
  trackerType: TrackerType
  dayKey: string
  occurredAt: number
  data: HealthEventData
  /** Day key of the injection parent; resolved to a real id at write time. */
  parentDayKey?: string
  cycleDay?: number
}

export interface RealisticPlan {
  windowDays: number
  from: string
  to: string
  breachMonthKey: string
  accounts: PlannedAccount[]
  categories: PlannedCategory[]
  stores: PlannedStore[]
  recurrings: PlannedRecurring[]
  budgetRules: PlannedBudgetRule[]
  goals: PlannedGoal[]
  transactions: PlannedTransaction[]
  routines: { key: string; name: string; exercises: PlanExercise[] }[]
  assignments: PlannedAssignment[]
  workouts: PlannedWorkout[]
  setLogs: PlannedSetLog[]
  notes: PlannedNote[]
  trackers: PlannedTracker[]
  events: PlannedEvent[]
  stepGoals: { monthKey: string; goal: number }[]
}

export interface PlanOptions {
  /** Any instant; only its UTC calendar date matters. Defaults to now. */
  now?: Date
  windowDays?: number
  seed?: number
}

const ACCOUNT_SPECS: PlannedAccount[] = [
  { key: 'checking', name: `${REALISTIC_NAMESPACE}Corriente`, type: 'checking' },
  { key: 'savings', name: `${REALISTIC_NAMESPACE}Ahorro`, type: 'savings' },
]

/** Recency weight: 1.0 on the last day, 0.45 at the far edge of the window. */
function recencyWeight(daysAgo: number, windowDays: number): number {
  if (windowDays <= 1) return 1
  return 0.45 + 0.55 * (1 - daysAgo / (windowDays - 1))
}

/**
 * Seasonal drift: a gentle ramp (the older weeks were cheaper) plus an autumn
 * bump over the last month, so a period-over-period comparison has a reason to
 * differ instead of moving at random.
 */
function driftFactor(daysAgo: number, windowDays: number): number {
  const ramp = 0.88 + 0.24 * (1 - daysAgo / Math.max(1, windowDays - 1))
  return ramp * (daysAgo <= 30 ? 1.08 : 1)
}

// ── 4 · The pure planner ──────────────────────────────────────────────────────

/**
 * Builds the whole dataset as plain data: no DB access, no randomness outside
 * the seeded streams. This is what the regression test asserts on and what the
 * writer replays through the repositories.
 */
export function buildRealisticPlan(options: PlanOptions = {}): RealisticPlan {
  const now = options.now ?? new Date()
  const windowDays = options.windowDays ?? DEFAULT_WINDOW_DAYS
  const baseSeed = options.seed ?? DEFAULT_SEED

  const to = daysAgoKey(now, 0)
  const from = daysAgoKey(now, windowDays - 1)

  // One stream per domain so a new section cannot shift every other domain's
  // numbers — that is what makes the shape assertions stable.
  const rngFinance = makeRng(baseSeed)
  const rngFitness = makeRng(baseSeed + 1)
  const rngHealth = makeRng(baseSeed + 2)

  const monthKeys: string[] = []
  for (let daysAgo = windowDays - 1; daysAgo >= 0; daysAgo -= 1) {
    const key = monthKeyOf(daysAgoKey(now, daysAgo))
    if (monthKeys[monthKeys.length - 1] !== key) monthKeys.push(key)
  }
  const firstMonthKey = monthKeys[0]

  // The budget-breach month sits ~3/4 back: a complete past month, so
  // month-over-month and category-movement views have something to point at.
  const breachMonthKey = monthKeyOf(daysAgoKey(now, Math.round(windowDays * 0.62)))

  // ── Fitness ──
  const workouts: PlannedWorkout[] = []
  const workoutDays = new Set<string>()
  const assignments: PlannedAssignment[] = []
  const inTrainingGap = (daysAgo: number): boolean =>
    daysAgo >= TRAINING_GAP_TO_DAYS_AGO && daysAgo <= TRAINING_GAP_FROM_DAYS_AGO

  const pushWorkout = (
    dayKey: string,
    slug: string,
    name: string,
    hour: number,
    minute: number,
    durationSeconds: number,
    baseHeartRate: number,
    lugar: string,
  ): void => {
    const startedAt = occurredAtOf(dayKey, hhmm(hour, minute))
    workouts.push({
      externalId: `${REALISTIC_WORKOUT_PREFIX}${slug}-${dayKey}`,
      dayKey,
      name,
      startedAt,
      endedAt: startedAt + durationSeconds * 1000,
      durationSeconds,
      baseHeartRate,
      heartRateSamples: 30,
      energySamples: 32,
      lugar,
    })
    workoutDays.add(dayKey)
  }

  for (let daysAgo = windowDays - 1; daysAgo >= 0; daysAgo -= 1) {
    const dayKey = daysAgoKey(now, daysAgo)
    if (inTrainingGap(daysAgo)) continue
    const weekday = weekdayOf(dayKey)
    const weekIndex = Math.floor((windowDays - 1 - daysAgo) / 7)
    // Adherence climbs towards the present, so the recent half of the window
    // carries more sessions than the far edge.
    const adherence = 0.74 + 0.24 * recencyWeight(daysAgo, windowDays)

    if (weekday === 1 || weekday === 3 || weekday === 5) {
      assignments.push({ dayKey, routineKey: ROUTINE_STRENGTH })
      if (rngFitness.chance(adherence)) {
        pushWorkout(dayKey, 'fuerza', 'Entrenamiento de Fuerza', 18, rngFitness.int(0, 50), rngFitness.int(45, 62) * 60, 122, 'Gimnasio Municipal')
      }
    } else if (weekday === 6) {
      const longRun = weekIndex % 2 === 0
      assignments.push({ dayKey, routineKey: longRun ? ROUTINE_CARDIO : ROUTINE_STRENGTH })
      if (longRun) {
        if (rngFitness.chance(adherence + 0.08)) {
          pushWorkout(dayKey, 'carrera', 'Carrera', 9, rngFitness.int(0, 40), rngFitness.int(42, 78) * 60, 148, 'Parque del Retiro')
        }
      } else if (rngFitness.chance(adherence - 0.1)) {
        pushWorkout(dayKey, 'fuerza-finde', 'Entrenamiento de Fuerza', 10, rngFitness.int(0, 50), rngFitness.int(40, 55) * 60, 119, 'Gimnasio Municipal')
      }
    } else if (weekday === 0 && rngFitness.chance(0.45)) {
      assignments.push({ dayKey, routineKey: ROUTINE_MOBILITY })
      if (rngFitness.chance(0.8)) {
        pushWorkout(dayKey, 'movilidad', 'Movilidad y estiramientos', 11, 0, rngFitness.int(25, 38) * 60, 88, 'Casa')
      }
    } else if (weekday === 2 && rngFitness.chance(0.14 + 0.3 * recencyWeight(daysAgo, windowDays))) {
      // Unplanned extras, so adherence runs above 100% on some days.
      pushWorkout(dayKey, 'bicicleta', 'Bicicleta', 20, 0, rngFitness.int(38, 52) * 60, 132, 'Ruta del río')
    }
  }

  // Progression: the last four logged strength days, ~1.5 kg per fortnight, so
  // the log/volume views show a real curve instead of a flat block.
  const setLogs: PlannedSetLog[] = []
  const loggedDays = assignments
    .filter((a) => a.routineKey === ROUTINE_STRENGTH)
    .map((a) => a.dayKey)
    .sort()
    .slice(-4)
  loggedDays.forEach((dayKey, dayIndex) => {
    const week = Math.floor(dayIndex / 2)
    for (const exercise of EXERCISES) {
      for (let setNumber = 1; setNumber <= exercise.sets; setNumber += 1) {
        const sides: ('left' | 'right' | undefined)[] = exercise.trackSides
          ? ['left', 'right']
          : [undefined]
        for (const side of sides) {
          setLogs.push({
            dayKey,
            exerciseName: exercise.name,
            setNumber,
            reps: exercise.reps + (setNumber === exercise.sets ? 2 : 0),
            weight: money(exercise.baseWeight + week * 1.5 + (setNumber - 1)),
            ...(side ? { side } : {}),
          })
        }
      }
    }
  })

  const notes: PlannedNote[] = []
  const noteTargets: [number, string, string][] = [
    [1, EXERCISES[0].name, 'Buen ritmo en sentadilla, subir 2,5 kg la próxima'],
    [2, EXERCISES[2].name, 'Remo más estable con agarre neutro'],
    [3, EXERCISES[1].name, 'Press fatiga antes de la última serie'],
  ]
  for (const [index, exerciseName, text] of noteTargets) {
    const dayKey = loggedDays[index]
    if (dayKey) notes.push({ dayKey, exerciseName, notes: text })
  }

  // ── Health ──
  const events: PlannedEvent[] = []
  const eventAt = (dayKey: string, hour: number): number => occurredAtOf(dayKey, hhmm(hour, 0))

  for (let daysAgo = windowDays - 1; daysAgo >= 0; daysAgo -= 1) {
    const dayKey = daysAgoKey(now, daysAgo)
    const trend = 1 - daysAgo / Math.max(1, windowDays - 1)

    // Steps: weekday/weekend split, slow upward trend, extra on training days.
    const steps = Math.round(
      (isWeekend(dayKey) ? 9400 : 6700) +
        trend * 1250 * (workoutDays.has(dayKey) ? 1.22 : 1) * rngHealth.range(0.86, 1.14),
    )
    events.push({
      trackerType: 'steps',
      dayKey,
      occurredAt: eventAt(dayKey, 22),
      data: { entryType: 'steps', steps },
    })

    // Weight: every third day, falling until the plateau band starts.
    if (daysAgo % 3 === 0) {
      const lost = Math.max(0, daysAgo - WEIGHT_PLATEAU_DAYS_AGO) * WEIGHT_LOSS_PER_DAY
      const weight = money(WEIGHT_START + lost + rngHealth.range(-0.35, 0.35))
      events.push({
        trackerType: 'weight',
        dayKey,
        occurredAt: eventAt(dayKey, 7),
        data:
          daysAgo === 0
            ? { entryType: 'weight', weight, note: 'Peso en ayunas' }
            : { entryType: 'weight', weight },
      })
    }

    // Calories: logged on about half the training days.
    if (workoutDays.has(dayKey) && rngHealth.chance(0.55)) {
      events.push({
        trackerType: 'calories',
        dayKey,
        occurredAt: eventAt(dayKey, 21),
        data: { entryType: 'calories', calories: rngHealth.int(2050, 2750) },
      })
    }

    // Tape measurements every fortnight — the flat field the measurement-trend
    // intent reads at the root of `data`.
    if (daysAgo % 14 === 0) {
      const data: Record<string, number | string> = { entryType: 'measurements' }
      for (const curve of MEASUREMENT_CURVES) {
        data[curve.field] = Number((curve.from + (curve.to - curve.from) * trend).toFixed(1))
      }
      events.push({
        trackerType: 'measurement',
        dayKey,
        occurredAt: eventAt(dayKey, 8),
        data: data as unknown as HealthEventData,
      })
    }

    // Clinical values live under `payload.values`, mirroring the app's own
    // health-event shapes and the measurement-trend SQL paths.
    if (daysAgo % 10 === 0) {
      events.push({
        trackerType: 'measurement',
        dayKey,
        occurredAt: eventAt(dayKey, 8),
        data: {
          entryType: 'health',
          subType: 'blood_pressure',
          payload: {
            type: 'blood_pressure',
            unit: 'mmHg',
            values: {
              systolic: Math.round(126 - trend * 9 + rngHealth.range(-4, 4)),
              diastolic: Math.round(82 - trend * 6 + rngHealth.range(-3, 3)),
            },
          },
        },
      })
    }
    if (daysAgo % 14 === 7) {
      events.push({
        trackerType: 'measurement',
        dayKey,
        occurredAt: eventAt(dayKey, 8),
        data: {
          entryType: 'health',
          subType: 'blood_glucose',
          payload: {
            type: 'glucose',
            unit: 'mg/dL',
            values: { value: Math.round(96 - trend * 10 + rngHealth.range(-4, 4)) },
          },
        },
      })
    }

    // Weekly injection plus a next-day side-effect child.
    if (daysAgo % 7 === 0) {
      events.push({
        trackerType: 'medication',
        dayKey,
        occurredAt: eventAt(dayKey, 9),
        data: {
          entryType: 'health',
          subType: 'injection',
          payload: {
            medication: `${REALISTIC_NAMESPACE}Semaglutida`,
            doseMg: 1,
            site: daysAgo % 14 === 0 ? 'stomach' : 'thigh',
            cycleLength: 7,
          },
        },
      })
      if (daysAgo > 0) {
        const childDay = addDays(dayKey, 1)
        events.push({
          trackerType: 'medication',
          dayKey: childDay,
          occurredAt: eventAt(childDay, 9),
          parentDayKey: dayKey,
          cycleDay: 1,
          data: {
            entryType: 'health',
            subType: 'injection_day_effects',
            payload: {
              sideEffects: [{ effect: rngHealth.pick(['mild_nausea', 'mild_fatigue', 'headache']), severity: 1 }],
              notes: '',
            },
          },
        })
      }
    }
  }

  // ── Finance ──
  const transactions: PlannedTransaction[] = []

  for (const monthKey of monthKeys) {
    const monthIndex = monthSequence(monthKey, firstMonthKey)
    const monthAnchor = `${monthKey}-01`
    const inWindow = (dayKey: string): boolean => dayKey >= from && dayKey <= to
    const dateOf = (dayOfMonth: number): string =>
      `${monthKey}-${String(clampDay(monthAnchor, dayOfMonth)).padStart(2, '0')}`

    for (const bill of MONTHLY_BILLS) {
      if (bill.frequency === 'yearly' && monthIndex % 12 !== 0) continue
      const dayKey = dateOf(bill.day)
      if (!inWindow(dayKey)) continue
      const time = hhmm(bill.hour, bill.minute)
      const amount = money(bill.amount * (1 + rngFinance.range(-(bill.jitter ?? 0), bill.jitter ?? 0)))
      transactions.push({
        kind: 'expense',
        accountKey: 'checking',
        categoryKey: bill.category,
        recurringKey: bill.key,
        name: `${REALISTIC_NAMESPACE}${bill.name} ${monthKey}`,
        amount,
        pillar: 'expense',
        dayKey,
        time,
        occurredAt: occurredAtOf(dayKey, time),
      })
    }

    // Salary: exactly one per month, always the 28th.
    {
      const dayKey = dateOf(SALARY.day)
      if (inWindow(dayKey)) {
        const time = hhmm(SALARY.hour, SALARY.minute)
        transactions.push({
          kind: 'income',
          accountKey: 'checking',
          categoryKey: SALARY.category,
          recurringKey: SALARY.key,
          name: `${REALISTIC_NAMESPACE}${SALARY.name} ${monthKey}`,
          amount: SALARY.amount,
          pillar: 'income',
          dayKey,
          time,
          occurredAt: occurredAtOf(dayKey, time),
        })
      }
    }

    // Side income every other month.
    if (monthIndex % 2 === 1) {
      const dayKey = dateOf(SIDE_INCOME.day)
      if (inWindow(dayKey)) {
        const time = hhmm(SIDE_INCOME.hour, SIDE_INCOME.minute)
        transactions.push({
          kind: 'income',
          accountKey: 'checking',
          categoryKey: SIDE_INCOME.category,
          name: `${REALISTIC_NAMESPACE}${SIDE_INCOME.name} ${monthKey}`,
          amount: money(SIDE_INCOME.amount * rngFinance.range(0.85, 1.35)),
          pillar: 'income',
          dayKey,
          time,
          occurredAt: occurredAtOf(dayKey, time),
        })
      }
    }

    // Monthly savings transfer, carrying the goal allocation lines that give
    // `goalProgress` a real saved-vs-target figure.
    {
      const dayKey = dateOf(SAVINGS_TRANSFER.day)
      if (inWindow(dayKey)) {
        const time = hhmm(SAVINGS_TRANSFER.hour, SAVINGS_TRANSFER.minute)
        const goalContributions = GOALS.filter(
          (goal) => goal.monthsWithAllocation === undefined || monthIndex < goal.monthsWithAllocation,
        ).map((goal) => ({ goalKey: goal.key, amount: goal.monthlyAllocation }))
        transactions.push({
          kind: 'transfer',
          accountKey: 'checking',
          toAccountKey: 'savings',
          categoryKey: 'Ahorro',
          name: `${REALISTIC_NAMESPACE}${SAVINGS_TRANSFER.name} ${monthKey}`,
          amount: SAVINGS_TRANSFER.amount,
          pillar: 'savings',
          ...(goalContributions.length > 0 ? { goalContributions } : {}),
          dayKey,
          time,
          occurredAt: occurredAtOf(dayKey, time),
        })
      }
    }
  }

  // Discretionary layer, day by day, oldest first.
  for (let daysAgo = windowDays - 1; daysAgo >= 0; daysAgo -= 1) {
    const dayKey = daysAgoKey(now, daysAgo)
    const isBreachMonth = monthKeyOf(dayKey) === breachMonthKey
    const recency = recencyWeight(daysAgo, windowDays)
    const drift = driftFactor(daysAgo, windowDays)
    const weekend = isWeekend(dayKey)
    const weekday = weekdayOf(dayKey)
    const breach = isBreachMonth ? 1.7 : 1
    // Some expenses are imports with no time of day: spend-by-hour needs a
    // real untimed share, not 100% coverage.
    const withTime = (hour: number, minute: number): string | undefined =>
      rngFinance.chance(0.82) ? hhmm(hour, minute) : undefined
    const expense = (
      categoryKey: string,
      name: string,
      amount: number,
      time: string | undefined,
      storeKey?: string,
    ): void => {
      transactions.push({
        kind: 'expense',
        accountKey: 'checking',
        categoryKey,
        ...(storeKey ? { storeKey } : {}),
        name: `${REALISTIC_NAMESPACE}${name}`,
        amount,
        pillar: 'expense',
        dayKey,
        ...(time ? { time } : {}),
        occurredAt: occurredAtOf(dayKey, time ?? '12:00'),
      })
    }

    // Weekly big shop on Saturday, mid-week top-up on Wednesday.
    if (weekday === 6) {
      const store = rngFinance.pick(['Mercadona', 'Lidl', 'Carrefour Express'] as const)
      expense('Supermercado', `Compra semanal ${store}`, money(58 * drift * rngFinance.range(0.84, 1.24) * breach), withTime(11, rngFinance.int(0, 59)), store)
    }
    if (weekday === 3) {
      const store = rngFinance.pick(['Mercadona', 'Frutería La Huerta', 'Panadería del Barrio'] as const)
      expense('Supermercado', `Compra de mitad de semana ${store}`, money(27 * drift * rngFinance.range(0.75, 1.35) * breach), withTime(18, rngFinance.int(0, 59)), store)
    }
    if (rngFinance.chance(0.33 * recency)) {
      const store = rngFinance.pick(['Mercadona', 'Panadería del Barrio'] as const)
      expense('Supermercado', `Compra puntual ${store}`, money(rngFinance.range(7, 17) * drift), withTime(20, rngFinance.int(0, 59)), store)
    }

    // Restaurants: Friday/Saturday heavy, sparse on weekdays.
    const dayFactor = weekday === 6 ? 2.8 : weekday === 5 ? 2.2 : weekday === 0 ? 1.4 : 0.55
    const meals = rngFinance.count(0.55 * dayFactor * recency * breach)
    for (let i = 0; i < meals; i += 1) {
      const store = rngFinance.pick(['Casa Bonay', 'La Esquina', 'Irish Pub', 'Pizzería Napoli'] as const)
      const hour = rngFinance.chance(0.65) ? rngFinance.int(20, 22) : rngFinance.int(13, 15)
      expense('Restaurantes', `Comida en ${store}`, money(rngFinance.range(13, 32) * drift * breach), withTime(hour, rngFinance.int(0, 59)), store)
    }

    // Cafés: weekday mornings only.
    if (!weekend) {
      for (let i = 0, n = rngFinance.count(0.7 * recency); i < n; i += 1) {
        expense('Cafés', 'Café de la mañana', money(rngFinance.range(1.4, 4.2)), withTime(rngFinance.int(8, 10), rngFinance.int(0, 59)), 'Cafetería Estrella')
      }
    }

    // Point-to-point transport.
    if (rngFinance.chance(0.5 * recency)) {
      const label = rngFinance.pick(['Metro', 'Autobús EMT', 'Taxi', 'Bizi', 'Renfe AVE'] as const)
      const time = withTime(rngFinance.chance(0.6) ? rngFinance.int(8, 10) : rngFinance.int(17, 20), rngFinance.int(0, 59))
      expense('Transporte puntual', label, money(label === 'Renfe AVE' ? rngFinance.range(11, 34) : rngFinance.range(1.3, 14.5)), time)
    }

    // Fuel roughly fortnightly.
    if (rngFinance.chance(0.075)) {
      const store = rngFinance.pick(['Repsol', 'Cepsa'] as const)
      expense('Combustible', `Gasolina ${store}`, money(rngFinance.range(48, 74) * drift), withTime(19, rngFinance.int(0, 59)), store)
    }

    // Going out on Friday/Saturday nights.
    if ((weekday === 5 || weekday === 6) && rngFinance.chance(0.4 * recency * breach)) {
      const label = rngFinance.pick(['Sala Rex', 'Concierto', 'Copas', 'Museo', 'Karaoke'] as const)
      expense('Salidas', `Salida: ${label}`, money(rngFinance.range(10, 34) * drift * breach), withTime(rngFinance.int(21, 23), rngFinance.int(0, 59)), 'Sala Rex')
    }

    // Shopping.
    if (rngFinance.chance(0.1 * recency)) {
      const store = rngFinance.pick(['Ikea', 'Zara', 'Decathlon'] as const)
      expense('Compras', `Compras en ${store}`, money(rngFinance.range(15, 70) * drift * breach), withTime(rngFinance.int(11, 20), rngFinance.int(0, 59)), store)
    }

    // Pharmacy.
    if (rngFinance.chance(0.075 * recency)) {
      expense('Farmacia', 'Farmacia Central', money(rngFinance.range(7.5, 32) * drift), withTime(rngFinance.int(10, 19), rngFinance.int(0, 59)), 'Farmacia Central')
    }
  }

  // The breach month gets three one-off purchases, so "biggest expenses" and
  // the budget breach are not only made of small daily noise.
  const oneOffs: { day: number; name: string; category: string; storeKey?: string; amount: number; time: string }[] = [
    { day: 11, name: 'Escapada de fin de semana', category: 'Salidas', amount: 412.6, time: '10:20' },
    { day: 17, name: 'Auriculares inalámbricos', category: 'Compras', storeKey: 'Ikea', amount: 189.99, time: '20:05' },
    { day: 24, name: 'Revisión del coche', category: 'Compras', amount: 268.4, time: '09:40' },
  ]
  for (const oneOff of oneOffs) {
    const dayKey = `${breachMonthKey}-${String(clampDay(`${breachMonthKey}-01`, oneOff.day)).padStart(2, '0')}`
    if (dayKey < from || dayKey > to) continue
    transactions.push({
      kind: 'expense',
      accountKey: 'checking',
      categoryKey: oneOff.category,
      ...(oneOff.storeKey ? { storeKey: oneOff.storeKey } : {}),
      name: `${REALISTIC_NAMESPACE}${oneOff.name}`,
      amount: oneOff.amount,
      pillar: 'expense',
      dayKey,
      time: oneOff.time,
      occurredAt: occurredAtOf(dayKey, oneOff.time),
    })
  }

  return {
    windowDays,
    from,
    to,
    breachMonthKey,
    accounts: ACCOUNT_SPECS,
    categories: CATEGORIES.map((spec) => ({
      key: spec.key,
      name: REALISTIC_NAMESPACE + spec.key,
      ...(spec.parent ? { parentKey: spec.parent } : {}),
      color: spec.color,
    })),
    stores: STORES.map((name) => ({ key: name, name: REALISTIC_NAMESPACE + name })),
    recurrings: [
      ...MONTHLY_BILLS.map((bill) => ({
        key: bill.key,
        name: `${REALISTIC_NAMESPACE}${bill.name}`,
        accountKey: 'checking' as AccountKey,
        categoryKey: bill.category,
        kind: 'expense' as const,
        amount: bill.amount,
        frequency: bill.frequency ?? ('monthly' as RecurringFrequency),
        dayOfMonth: bill.day,
        hour: bill.hour,
      })),
      {
        key: SALARY.key,
        name: `${REALISTIC_NAMESPACE}Nómina mensual`,
        accountKey: 'checking' as AccountKey,
        categoryKey: SALARY.category,
        kind: 'income' as const,
        amount: SALARY.amount,
        frequency: 'monthly' as RecurringFrequency,
        dayOfMonth: SALARY.day,
        hour: SALARY.hour,
      },
    ],
    budgetRules: [
      ...BUDGET_RULES.map((rule) => ({
        categoryKey: rule.category,
        pillar: 'expense' as FinancePillar,
        kind: 'fixed' as const,
        amount: rule.amount,
        frequency: 'monthly' as RecurringFrequency,
      })),
      ...GOALS.map((goal) => ({
        categoryKey: 'Ahorro',
        pillar: 'savings' as FinancePillar,
        kind: 'goal' as const,
        amount: goal.monthlyPace,
        frequency: 'monthly' as RecurringFrequency,
        goalKey: goal.key,
      })),
    ],
    goals: GOALS.map((goal) => ({
      key: goal.key,
      name: REALISTIC_NAMESPACE + goal.key,
      categoryKey: 'Ahorro',
      targetAmount: goal.targetAmount,
      startDayKey: from,
      estimatedGoalDayKey: addMonths(from, goal.months),
      userMonthlyPace: goal.monthlyPace,
    })),
    transactions,
    routines: [
      { key: ROUTINE_STRENGTH, name: REALISTIC_NAMESPACE + ROUTINE_STRENGTH, exercises: EXERCISES },
      { key: ROUTINE_CARDIO, name: REALISTIC_NAMESPACE + ROUTINE_CARDIO, exercises: [] },
      { key: ROUTINE_MOBILITY, name: REALISTIC_NAMESPACE + ROUTINE_MOBILITY, exercises: [] },
    ],
    assignments,
    workouts,
    setLogs,
    notes,
    trackers: TRACKERS.map((tracker) => ({
      ...tracker,
      name: REALISTIC_NAMESPACE + tracker.name,
    })),
    events,
    stepGoals: monthKeys.map((monthKey, index) => ({ monthKey, goal: 6500 + index * 400 })),
  }
}

// ── 5 · Write path (repositories only) ───────────────────────────────────────

export type CounterKey =
  | 'accounts'
  | 'categories'
  | 'stores'
  | 'recurrings'
  | 'budgetRules'
  | 'goals'
  | 'transactions'
  | 'goalContributions'
  | 'fkRepairs'
  | 'routines'
  | 'assignments'
  | 'workouts'
  | 'setLogs'
  | 'notes'
  | 'trackers'
  | 'stepGoals'
  | 'events'

export interface GenerateRealisticResult {
  ok: true
  userId: string
  from: string
  to: string
  windowDays: number
  breachMonthKey: string
  created: Record<CounterKey, number>
  reused: number
  checks: string[]
  elapsedMs: number
}

export interface ClearRealisticResult {
  ok: true
  removed: Partial<Record<CounterKey, number>>
  /**
   * Rows that carry the generator's markers but could not be removed through
   * the repositories. Reported rather than swallowed so a partial clear is
   * never mistaken for a complete one — re-running `generateRealisticData`
   * stays idempotent over leftovers (`importWorkout` dedupes on `externalId`).
   */
  skipped: string[]
  elapsedMs: number
}

function emptyCounters(): Record<CounterKey, number> {
  return {
    accounts: 0,
    categories: 0,
    stores: 0,
    recurrings: 0,
    budgetRules: 0,
    goals: 0,
    transactions: 0,
    goalContributions: 0,
    fkRepairs: 0,
    routines: 0,
    assignments: 0,
    workouts: 0,
    setLogs: 0,
    notes: 0,
    trackers: 0,
    stepGoals: 0,
    events: 0,
  }
}

function assertDevOnly(): void {
  if (!__DEV__) {
    throw new Error(
      'The realistic data generator is dev-only and refuses to run in a production build.',
    )
  }
}

let inFlight: Promise<GenerateRealisticResult> | null = null

/**
 * Fills the trailing window with realistic data. Idempotent, so it is safe on
 * every refresh and on a profile that is already fully populated.
 */
export async function generateRealisticData(
  userId: string,
  options: PlanOptions = {},
): Promise<GenerateRealisticResult> {
  assertDevOnly()
  if (!userId) throw new Error(`${TAG} requires an authenticated user`)
  if (inFlight) return inFlight
  inFlight = runGenerate(userId, options)
  try {
    return await inFlight
  } finally {
    inFlight = null
  }
}

type WealthRepository = Awaited<typeof import('@/lib/repositories')>['wealthRepository']

async function runGenerate(
  userId: string,
  options: PlanOptions,
): Promise<GenerateRealisticResult> {
  const startedAt = Date.now()
  const uid = userId as UserId
  const plan = buildRealisticPlan(options)
  const checks: string[] = []
  const created = emptyCounters()
  let reused = 0

  const {
    accountRepository,
    budgetRuleRepository,
    categoryRepository,
    eventRepository,
    goalRepository,
    recurringRepository,
    routineRepository,
    storeRepository,
    trackerRepository,
    transactionRepository,
    wealthRepository,
    workoutRepository,
  } = await import('@/lib/repositories')
  const { saveStepsGoal } = await import('@/lib/repositories/health/stepsGoal')
  const { generateId } = await import('@/lib/sync/idGenerator')

  // ── Accounts ──
  const accountIds = new Map<AccountKey, AccountId>()
  for (const spec of plan.accounts) {
    const existing = (await accountRepository.list(userId)).find((a) => a.name === spec.name)
    if (existing) {
      accountIds.set(spec.key, existing.id)
      reused += 1
      continue
    }
    const res = await accountRepository.create({
      userId: uid,
      name: spec.name,
      type: spec.type,
      currency: 'EUR',
      timezone: 'Europe/Madrid',
      initialBalance: 0,
      currentBalance: 0,
    })
    accountIds.set(spec.key, res.id as AccountId)
    created.accounts += 1
  }

  // ── Categories (plan order puts parents before children) ──
  const categoryIds = new Map<string, CategoryId>()
  {
    let existing = await categoryRepository.list(userId)
    for (const spec of plan.categories) {
      const hit = existing.find((c) => c.name === spec.name)
      if (hit) {
        categoryIds.set(spec.key, hit.id)
        reused += 1
        continue
      }
      const parentId = spec.parentKey ? categoryIds.get(spec.parentKey) : undefined
      const res = await categoryRepository.create({
        userId: uid,
        name: spec.name,
        ...(parentId ? { parentIds: [parentId] } : {}),
        color: spec.color,
      })
      categoryIds.set(spec.key, res.data.id)
      created.categories += 1
      existing = [...existing, res.data]
    }
  }

  // ── Stores ──
  const storeIds = new Map<string, StoreId>()
  {
    const existing = await storeRepository.list(userId)
    for (const spec of plan.stores) {
      const hit = existing.find((s) => s.name === spec.name)
      if (hit) {
        storeIds.set(spec.key, hit.id)
        reused += 1
        continue
      }
      const res = await storeRepository.create({ userId: uid, name: spec.name })
      storeIds.set(spec.key, res.data.id)
      created.stores += 1
    }
  }

  // ── Recurrings ──
  const recurringIds = new Map<string, RecurringId>()
  {
    const existing = await recurringRepository.list(userId)
    for (const spec of plan.recurrings) {
      const hit = existing.find((r) => r.name === spec.name)
      if (hit) {
        recurringIds.set(spec.key, hit.id as RecurringId)
        reused += 1
        continue
      }
      const res = await recurringRepository.create(
        {
          userId: uid,
          accountId: accountIds.get(spec.accountKey)!,
          categoryId: categoryIds.get(spec.categoryKey)!,
          name: spec.name,
          amount: spec.amount,
          kind: spec.kind,
          frequency: spec.frequency,
          dayOfMonth: spec.dayOfMonth,
          hour: spec.hour,
          isActive: true,
        },
        { deferPush: true },
      )
      recurringIds.set(spec.key, res.id as RecurringId)
      created.recurrings += 1
    }
  }

  // ── Goals ──
  const goalIds = new Map<string, GoalId>()
  {
    const existing = await goalRepository.list(userId)
    for (const spec of plan.goals) {
      const hit = existing.find((g) => g.name === spec.name)
      if (hit) {
        goalIds.set(spec.key, hit.id as GoalId)
        reused += 1
        continue
      }
      const res = await goalRepository.create({
        userId: uid,
        name: spec.name,
        pillar: 'savings',
        categoryId: categoryIds.get(spec.categoryKey)!,
        targetAmount: spec.targetAmount,
        startDayKey: spec.startDayKey,
        estimatedGoalDayKey: spec.estimatedGoalDayKey,
        userMonthlyPace: spec.userMonthlyPace,
        isActive: true,
      })
      goalIds.set(spec.key, res.data.id as GoalId)
      created.goals += 1
    }
  }

  // ── Budget rules ──
  //
  // Comparing FK ids directly is not idempotent: the first push rewrites a
  // parent's `convex_id` to the real Convex id, so a rule written before that
  // push still holds the client UUID and a later run — whose `list()` hands
  // back the Convex id — sees no match and creates a duplicate. Normalising
  // both sides through `resolveFkField` (the app's own local→Convex map, which
  // is a no-op on an already-mapped value) makes the match remap-stable.
  {
    const { resolveFkField } = await import('@/lib/sync/syncIdMap')
    const normalize = async (table: string, id: string | undefined): Promise<string | undefined> =>
      id ? ((await resolveFkField(table, id)) as string) : undefined

    const existing = await budgetRuleRepository.listByUser(userId)
    const normalizedExisting = await Promise.all(
      existing.map(async (rule) => ({
        rule,
        categoryId: await normalize('finance_categories', rule.categoryId),
        goalId: await normalize('finance_goals', rule.goalId),
      })),
    )
    const consumed = new Set<string>()

    for (const spec of plan.budgetRules) {
      const categoryId = categoryIds.get(spec.categoryKey)
      if (!categoryId) continue
      const goalId = spec.goalKey ? goalIds.get(spec.goalKey) : undefined
      const wantedCategory = await normalize('finance_categories', categoryId)
      const wantedGoal = await normalize('finance_goals', goalId)
      const hit = normalizedExisting.find(
        (candidate) =>
          !consumed.has(candidate.rule.id) &&
          candidate.categoryId === wantedCategory &&
          candidate.rule.pillar === spec.pillar &&
          candidate.rule.kind === spec.kind &&
          candidate.goalId === wantedGoal,
      )
      if (hit) {
        consumed.add(hit.rule.id)
        reused += 1
        continue
      }
      await budgetRuleRepository.create(
        {
          userId: uid,
          categoryId,
          pillar: spec.pillar,
          kind: spec.kind,
          amount: spec.amount,
          frequency: spec.frequency,
          ...(goalId ? { goalId } : {}),
          isActive: true,
        },
        { deferPush: true },
      )
      created.budgetRules += 1
    }
  }

  // ── Transactions, one month at a time (the repository's only range filter) ─
  {
    const plannedByMonth = new Map<string, PlannedTransaction[]>()
    const plannedByKey = new Map<string, PlannedTransaction>()
    for (const tx of plan.transactions) {
      const monthKey = tx.dayKey.slice(0, 7)
      const bucket = plannedByMonth.get(monthKey)
      if (bucket) bucket.push(tx)
      else plannedByMonth.set(monthKey, [tx])
      plannedByKey.set(transactionNaturalKey(tx), tx)
    }

    for (const [monthKey, planned] of plannedByMonth) {
      const existing = await transactionRepository.list(userId, { monthKey }, 900)
      const existingKeys = new Map<string, string>()
      for (const row of existing) {
        existingKeys.set(transactionNaturalKey(row), String(row.id))
      }

      for (const tx of planned) {
        const key = transactionNaturalKey(tx)
        const alreadyThere = existingKeys.get(key)
        if (alreadyThere !== undefined) {
          reused += 1
          // Re-running must not double-count, but the allocation lines of a
          // pre-existing transfer still have to exist for `goalProgress`.
          await applyGoalContributions(uid, alreadyThere, tx, goalIds, wealthRepository, created)
          continue
        }
        const accountId = accountIds.get(tx.accountKey)
        if (!accountId) continue
        const categoryId = tx.categoryKey ? categoryIds.get(tx.categoryKey) : undefined
        const storeId = tx.storeKey ? storeIds.get(tx.storeKey) : undefined
        const recurringId = tx.recurringKey ? recurringIds.get(tx.recurringKey) : undefined
        const toAccountId = tx.toAccountKey ? accountIds.get(tx.toAccountKey) : undefined
        const res = await transactionRepository.create(
          {
            userId: uid,
            accountId,
            ...(toAccountId ? { toAccountId } : {}),
            name: tx.name,
            amount: tx.amount,
            kind: tx.kind,
            ...(categoryId ? { categoryId } : {}),
            ...(storeId ? { storeId } : {}),
            ...(recurringId ? { recurringId } : {}),
            ...(tx.pillar ? { pillar: tx.pillar } : {}),
            occurredAt: tx.occurredAt,
            dayKey: tx.dayKey,
            ...(tx.time ? { transactionTime: tx.time } : {}),
            source: tx.recurringKey ? 'auto' : 'manual',
          },
          { deferPush: true },
        )
        existingKeys.set(key, res.id)
        created.transactions += 1
        await applyGoalContributions(uid, res.id, tx, goalIds, wealthRepository, created)
      }

      // FK repair, folded into this loop so it costs no extra read: a parent
      // that syncs gets its `convex_id` rewritten to the real Convex id, but the
      // referencing columns are not rewritten with it — so a transaction written
      // before that push keeps the client uuid and silently drops out of every
      // join keyed on the id (`spendByStore` reads `finance_stores`,
      // `spendByCategory` reads `finance_categories`). The planner SQL cannot be
      // fixed from here, so re-point this generator's own rows at the current ids
      // on every pass: one refresh after the first generate resolves them all.
      // Bounded, because a profile whose rows the sync layer has mirrored can
      // hold thousands of copies of one natural key and each update fires the
      // whole trigger chain.
      for (const row of existing) {
        if (created.fkRepairs >= FK_REPAIR_LIMIT) break
        const plannedTx = plannedByKey.get(transactionNaturalKey(row))
        if (!plannedTx) continue
        const storeId = plannedTx.storeKey ? storeIds.get(plannedTx.storeKey) : undefined
        const categoryId = plannedTx.categoryKey
          ? categoryIds.get(plannedTx.categoryKey)
          : undefined
        const recurringId = plannedTx.recurringKey
          ? recurringIds.get(plannedTx.recurringKey)
          : undefined
        const patch: Record<string, string> = {}
        if (storeId && String(row.storeId ?? '') !== String(storeId)) patch.storeId = String(storeId)
        if (categoryId && String(row.categoryId ?? '') !== String(categoryId)) {
          patch.categoryId = String(categoryId)
        }
        if (recurringId && String(row.recurringId ?? '') !== String(recurringId)) {
          patch.recurringId = String(recurringId)
        }
        if (Object.keys(patch).length === 0) continue
        await transactionRepository.update(String(row.id), patch as never, { deferPush: true })
        created.fkRepairs += 1
      }
    }
  }

  // ── Fitness: routines, assignments, workouts, logs, notes ──
  const routineIds = new Map<string, RoutineId>()
  {
    const existing = await routineRepository.list(userId)
    for (const spec of plan.routines) {
      const hit = existing.find((r) => r.name === spec.name)
      if (hit) {
        routineIds.set(spec.key, hit.id as RoutineId)
        reused += 1
        continue
      }
      const res = await routineRepository.create({
        userId: uid,
        name: spec.name,
        ...(spec.exercises.length > 0
          ? {
              exercises: spec.exercises.map((exercise, index) => ({
                // The repository mints the real exercise ids; this placeholder
                // only fills the routine's embedded exercise list.
                exerciseId: generateId() as ExerciseId,
                name: exercise.name,
                sets: exercise.sets,
                reps: exercise.reps,
                order: index,
                ...(exercise.trackSides ? { trackSides: true } : {}),
              })),
            }
          : {}),
      })
      routineIds.set(spec.key, res.data.id as RoutineId)
      created.routines += 1
    }
  }

  for (const assignment of plan.assignments) {
    const routineId = routineIds.get(assignment.routineKey)
    if (!routineId) continue
    if (await workoutRepository.getAssignmentForDay(userId, assignment.dayKey)) {
      reused += 1
      continue
    }
    await workoutRepository.assignRoutine(userId, assignment.dayKey, routineId)
    created.assignments += 1
  }

  for (const workout of plan.workouts) {
    const rng = makeRng(hashOf(workout.externalId))
    const heartRateData = Array.from({ length: workout.heartRateSamples }, (_, i) => ({
      date: new Date(
        workout.startedAt + (i * workout.durationSeconds * 1000) / workout.heartRateSamples,
      ).toISOString(),
      avg: Math.round((workout.baseHeartRate + (rng.next() - 0.5) * 26) * 10) / 10,
      source: 'Apple Watch',
      units: 'count/min',
    }))
    const activeEnergyData = Array.from({ length: workout.energySamples }, (_, i) => ({
      date: new Date(
        workout.startedAt + (i * workout.durationSeconds * 1000) / workout.energySamples,
      ).toISOString(),
      qty: Math.round((workout.baseHeartRate - 62 + rng.next() * 12) * 10) / 10,
      source: 'Apple Watch',
      units: 'kJ',
    }))
    const averages = heartRateData.map((sample) => sample.avg)
    const res = await workoutRepository.importWorkout(userId, {
      externalId: workout.externalId,
      dayKey: workout.dayKey,
      startedAt: workout.startedAt,
      endedAt: workout.endedAt,
      durationSeconds: workout.durationSeconds,
      name: workout.name,
      healthKitData: {
        heartRateData,
        activeEnergyData,
        avgHeartRate:
          Math.round((averages.reduce((a, b) => a + b, 0) / averages.length) * 10) / 10,
        maxHeartRate: Math.max(...averages),
        minHeartRate: Math.min(...averages),
        activeEnergyBurnedKJ:
          Math.round(activeEnergyData.reduce((a, b) => a + b.qty, 0) * 10) / 10,
      },
      ...(workout.lugar
        ? {
            userMeta: {
              url: `https://example.test/realistic/${workout.externalId}`,
              lugar: workout.lugar,
            },
          }
        : {}),
      source: 'healthkit',
    })
    if (res.queued) created.workouts += 1
    else reused += 1
  }

  {
    const exerciseIds = new Map<string, ExerciseId>()
    for (const spec of plan.routines) {
      const routineId = routineIds.get(spec.key)
      if (!routineId) continue
      for (const ref of await routineRepository.listExercises(routineId)) {
        exerciseIds.set(`${spec.key}|${ref.name}`, ref.exerciseId)
      }
    }
    for (const log of plan.setLogs) {
      const exerciseId = exerciseIds.get(`${ROUTINE_STRENGTH}|${log.exerciseName}`)
      if (!exerciseId) continue
      const dupe = (await workoutRepository.getLogsForDay(userId, log.dayKey)).find(
        (l) =>
          l.exerciseId === exerciseId &&
          l.setNumber === log.setNumber &&
          (l.side ?? undefined) === log.side,
      )
      if (dupe) {
        reused += 1
        continue
      }
      await workoutRepository.logSet(userId, {
        exerciseId,
        dayKey: log.dayKey,
        setNumber: log.setNumber,
        reps: log.reps,
        weight: log.weight,
        ...(log.side ? { side: log.side } : {}),
      })
      created.setLogs += 1
    }
    for (const note of plan.notes) {
      const exerciseId = exerciseIds.get(`${ROUTINE_STRENGTH}|${note.exerciseName}`)
      if (!exerciseId) continue
      const dupe = (await workoutRepository.getNotesForDay(userId, note.dayKey)).find(
        (n) => n.exerciseId === exerciseId && n.notes === note.notes,
      )
      if (dupe) {
        reused += 1
        continue
      }
      await workoutRepository.upsertNote(userId, { exerciseId, dayKey: note.dayKey, notes: note.notes })
      created.notes += 1
    }
  }

  // ── Health: trackers, steps-goal history, events ──
  const trackerIds = new Map<TrackerType, string>()
  for (const spec of plan.trackers) {
    const existing = await trackerRepository.list(userId, { type: spec.type })
    if (existing.length > 0) {
      trackerIds.set(spec.type, existing[0].id)
      reused += 1
      continue
    }
    const res = await trackerRepository.create({
      userId: uid,
      type: spec.type,
      name: spec.name,
      enabled: true,
      sortOrder: spec.sortOrder,
      config: spec.config,
    })
    trackerIds.set(spec.type, res.data.id)
    created.trackers += 1
  }

  for (const goal of plan.stepGoals) {
    // Re-read per month: `saveStepsGoal` merges into the passed config, so a
    // stale snapshot would keep only the last month.
    const tracker = (await trackerRepository.list(userId, { type: 'steps' }))[0] ?? null
    if (!tracker) continue
    const config = tracker.config as { monthlyGoals?: Record<string, { goal: number }> } | undefined
    if (config?.monthlyGoals?.[goal.monthKey]?.goal === goal.goal) {
      reused += 1
      continue
    }
    await saveStepsGoal({ userId: uid, tracker, monthKey: goal.monthKey, goal: goal.goal })
    created.stepGoals += 1
  }

  {
    const existingKeys = new Map<TrackerType, Set<string>>()
    for (const [type, trackerId] of trackerIds) {
      const events = await eventRepository.listByTracker(userId, trackerId, { limit: 900 })
      existingKeys.set(
        type,
        new Set(events.map((event) => eventNaturalKey(event.dayKey, event.data))),
      )
    }
    const createdEventIds = new Map<string, string>()
    for (const event of plan.events) {
      const trackerId = trackerIds.get(event.trackerType)
      if (!trackerId) continue
      const key = eventNaturalKey(event.dayKey, event.data)
      if (existingKeys.get(event.trackerType)?.has(key)) {
        reused += 1
        continue
      }
      const parentId = event.parentDayKey
        ? createdEventIds.get(`${event.trackerType}|${event.parentDayKey}`)
        : undefined
      const res = await eventRepository.create({
        userId: uid,
        trackerId,
        trackerType: event.trackerType,
        occurredAt: event.occurredAt,
        dayKey: event.dayKey,
        data: event.data,
        source: REALISTIC_EVENT_SOURCE,
        ...(parentId ? { parentEventId: parentId } : {}),
        ...(event.cycleDay !== undefined ? { cycleDay: event.cycleDay } : {}),
      })
      createdEventIds.set(`${event.trackerType}|${event.dayKey}`, res.data.id)
      existingKeys.get(event.trackerType)?.add(key)
      created.events += 1
    }
  }

  checks.push(...(await verify(uid, plan, trackerIds)))

  const result: GenerateRealisticResult = {
    ok: true,
    userId,
    from: plan.from,
    to: plan.to,
    windowDays: plan.windowDays,
    breachMonthKey: plan.breachMonthKey,
    created,
    reused,
    checks,
    elapsedMs: Date.now() - startedAt,
  }
  console.info(TAG, 'generated', {
    window: `${plan.from}..${plan.to}`,
    created,
    reused,
    elapsedMs: result.elapsedMs,
  })
  for (const check of checks) console.info(TAG, 'check', check)
  return result
}

async function applyGoalContributions(
  uid: UserId,
  transactionId: string,
  tx: PlannedTransaction,
  goalIds: Map<string, GoalId>,
  wealthRepository: WealthRepository,
  created: Record<CounterKey, number>,
): Promise<void> {
  if (!tx.goalContributions || tx.goalContributions.length === 0) return
  const lines = tx.goalContributions.flatMap((line, order) => {
    const goalId = goalIds.get(line.goalKey)
    return goalId
      ? [{ pillar: 'savings' as const, purpose: 'goal' as const, amount: line.amount, goalId, order }]
      : []
  })
  if (lines.length === 0) return
  await wealthRepository.replaceAllocations(uid, transactionId, lines)
  created.goalContributions += lines.length
}

/**
 * Trigger-aware read-back: replays the projections the planner intents use, so
 * a green run proves the views are non-empty for the same reason the app's own
 * views will be.
 */
async function verify(
  uid: UserId,
  plan: RealisticPlan,
  trackerIds: Map<TrackerType, string>,
): Promise<string[]> {
  const { eventRepository, transactionRepository, workoutRepository } = await import(
    '@/lib/repositories'
  )
  const checks: string[] = []

  const monthKeys = [...new Set(plan.transactions.map((tx) => tx.dayKey.slice(0, 7)))]
  let expenseRows = 0
  let expenseTotal = 0
  let activeDays = 0
  for (const monthKey of monthKeys) {
    const rows = await transactionRepository.list(uid, { monthKey }, 900)
    const expenses = rows.filter((row) => row.kind === 'expense')
    expenseRows += expenses.length
    expenseTotal += expenses.reduce((sum, row) => sum + Number(row.amount), 0)
    activeDays = Math.max(activeDays, new Set(expenses.map((row) => row.dayKey)).size)
  }
  checks.push(
    `spendTrend: ${expenseRows} expense rows over ${monthKeys.length} months, ${expenseTotal.toFixed(2)} EUR, busiest day-count ${activeDays}`,
  )

  const plannedExpenses = plan.transactions.filter((tx) => tx.kind === 'expense')
  const timed = plannedExpenses.filter((tx) => tx.time)
  checks.push(
    `spendByHour: ${timed.length}/${plannedExpenses.length} planned expenses carry a time of day`,
  )
  let storeRows = 0
  for (const monthKey of monthKeys) {
    storeRows += (await transactionRepository.list(uid, { monthKey }, 900)).filter(
      (row) => row.kind === 'expense' && row.storeId,
    ).length
  }
  checks.push(
    `spendByStore: ${new Set(plannedExpenses.map((tx) => tx.storeKey).filter(Boolean)).size} distinct stores referenced; ${storeRows} persisted expense rows carry a store id`,
  )
  checks.push(
    `spendByCategory: ${new Set(plannedExpenses.map((tx) => tx.categoryKey).filter(Boolean)).size} distinct categories referenced`,
  )

  const workouts = await workoutRepository.listWorkouts(uid, { userId: uid, limit: 900 })
  const inWindow = workouts.filter((w) => w.dayKey >= plan.from && w.dayKey <= plan.to)
  checks.push(
    `workoutFrequency: ${inWindow.length} sessions in window (${plan.assignments.length} planned), longest ${Math.max(0, ...inWindow.map((w) => w.durationSeconds))}s`,
  )

  for (const type of ['steps', 'weight', 'calories', 'measurement', 'medication'] as TrackerType[]) {
    const trackerId = trackerIds.get(type)
    if (!trackerId) continue
    const events = await eventRepository.listByTracker(uid, trackerId, { limit: 900 })
    const windowed = events.filter((event) => event.dayKey >= plan.from && event.dayKey <= plan.to)
    checks.push(`health ${type}: ${windowed.length} events in window`)
  }
  return checks
}

// ── 6 · Scoped clear ──────────────────────────────────────────────────────────

/**
 * Deletes ONLY the rows this generator created, identified by the namespace
 * markers it writes (`RealData · ` on names, `realistic-` on workout external
 * ids, `realistic-seed` on health event sources). Anything a user typed or the
 * `?seed=dev-account` seed created is untouched.
 *
 * Destructive: `confirm: true` must be passed explicitly.
 */
export async function clearRealisticData(
  userId: string,
  opts: { confirm?: boolean } = {},
): Promise<ClearRealisticResult> {
  assertDevOnly()
  if (opts.confirm !== true) {
    throw new Error(
      `${TAG} clear is destructive and requires { confirm: true }. It deletes only rows tagged with the "${REALISTIC_NAMESPACE}" namespace.`,
    )
  }
  if (!userId) throw new Error(`${TAG} requires an authenticated user`)

  const startedAt = Date.now()
  const removed: Partial<Record<CounterKey, number>> = {}
  const skipped: string[] = []
  const bump = (key: CounterKey): void => {
    removed[key] = (removed[key] ?? 0) + 1
  }
  const isMine = (name: string | undefined | null): boolean =>
    typeof name === 'string' && name.startsWith(REALISTIC_NAMESPACE)
  // A destructive pass must not stop halfway on the first unremovable row:
  // collect the problem and keep going, so the report is the whole truth.
  const attempt = async <T>(entity: string, work: () => Promise<T>): Promise<T | null> => {
    try {
      return await work()
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error)
      if (skipped.length < 25) skipped.push(`${entity}: ${reason}`)
      return null
    }
  }

  const {
    accountRepository,
    budgetRuleRepository,
    categoryRepository,
    eventRepository,
    goalRepository,
    recurringRepository,
    routineRepository,
    storeRepository,
    trackerRepository,
    transactionRepository,
    workoutRepository,
  } = await import('@/lib/repositories')

  // Transactions first, so the derived tables unwind through the same triggers
  // that built them (wealth allocations cascade with them).
  const monthKeys: string[] = []
  for (let i = 0; i < CLEAR_MONTH_SCAN; i += 1) {
    const cursor = new Date()
    cursor.setUTCMonth(cursor.getUTCMonth() - i)
    const key = cursor.toISOString().slice(0, 7)
    if (!monthKeys.includes(key)) monthKeys.push(key)
  }
  for (const monthKey of monthKeys) {
    for (const row of await transactionRepository.list(userId, { monthKey }, 900)) {
      if (!isMine(row.name)) continue
      const done = await attempt('transaction', () =>
        transactionRepository.deleteTransaction(String(row.id)),
      )
      if (done) bump('transactions')
    }
  }

  for (const workout of await workoutRepository.listWorkouts(userId, {
    userId: userId as UserId,
    limit: 900,
  })) {
    if (!workout.externalId.startsWith(REALISTIC_WORKOUT_PREFIX)) continue
    // `Workout.id` is `convex_id ?? id` while `deleteWorkout` matches the local
    // primary key, so a workout whose push rewrote `convex_id` cannot be
    // deleted through the repository. Leftovers are harmless (importWorkout
    // dedupes on `externalId`) but must be reported, not hidden.
    const done = await attempt('workout', () => workoutRepository.deleteWorkout(userId, workout.id))
    if (done) bump('workouts')
  }

  for (const tracker of await trackerRepository.list(userId)) {
    for (const event of await eventRepository.listByTracker(userId, tracker.id, { limit: 900 })) {
      if (event.source !== REALISTIC_EVENT_SOURCE) continue
      const done = await attempt('health event', () => eventRepository.delete(event.id))
      if (done) bump('events')
    }
  }

  // Deleting a routine cascades its assignments, exercises, logs and notes.
  for (const routine of await routineRepository.list(userId)) {
    if (!isMine(routine.name)) continue
    const done = await attempt('routine', () => routineRepository.delete(routine.id as RoutineId))
    if (done) bump('routines')
  }

  for (const recurring of await recurringRepository.list(userId)) {
    if (!isMine(recurring.name)) continue
    const done = await attempt('recurring', () =>
      recurringRepository.deleteRecurring(recurring.id as RecurringId),
    )
    if (done) bump('recurrings')
  }

  {
    const myGoalIds = new Set(
      (await goalRepository.list(userId))
        .filter((goal) => isMine(goal.name))
        .map((goal) => String(goal.id)),
    )
    for (const rule of await budgetRuleRepository.listByUser(userId)) {
      if (!rule.goalId || !myGoalIds.has(String(rule.goalId))) continue
      const done = await attempt('budget rule', () =>
        budgetRuleRepository.deleteBudgetRule(String(rule.id)),
      )
      if (done) bump('budgetRules')
    }
    for (const goalId of myGoalIds) {
      const done = await attempt('goal', () => goalRepository.deleteGoal(goalId as GoalId))
      if (done) bump('goals')
    }
  }

  for (const store of await storeRepository.list(userId)) {
    if (!isMine(store.name)) continue
    const done = await attempt('store', () => storeRepository.deleteStore(store.id))
    if (done) bump('stores')
  }

  {
    const mine = (await categoryRepository.list(userId)).filter((c) => isMine(c.name))
    const mineIds = new Set(mine.map((c) => String(c.id)))
    // Children before parents: a parent row still points at its children.
    const ordered = [...mine].sort(
      (a, b) =>
        Number((b.parentIds ?? []).some((p) => mineIds.has(String(p)))) -
        Number((a.parentIds ?? []).some((p) => mineIds.has(String(p)))),
    )
    for (const category of ordered) {
      const done = await attempt('category', () =>
        categoryRepository.deleteCategory(category.id),
      )
      if (done) bump('categories')
    }
  }

  for (const tracker of await trackerRepository.list(userId)) {
    if (!isMine(tracker.name)) continue
    // Archived rather than deleted: `health_trackers` carries a unique index on
    // (user, type), so a hard delete is not available through the repository and
    // archiving keeps the profile consistent for a re-run.
    const done = await attempt('tracker', () => trackerRepository.archive(tracker.id))
    if (done) bump('trackers')
  }

  for (const account of await accountRepository.list(userId)) {
    if (!isMine(account.name)) continue
    const done = await attempt('account', () => accountRepository.deleteAccount(account.id))
    if (done) bump('accounts')
  }

  const result: ClearRealisticResult = {
    ok: true,
    removed,
    skipped,
    elapsedMs: Date.now() - startedAt,
  }
  console.info(TAG, 'cleared', { removed, skipped: skipped.length, elapsedMs: result.elapsedMs })
  return result
}

// ── 7 · Standalone entry point ────────────────────────────────────────────────

/**
 * Standalone runner: `npx tsx scripts/generate-realistic-data.ts --user <id>`
 * (`--clear --confirm` removes what it created). The in-app path — the
 * `/dev-seed` route and `?seed=realistic` — calls the same functions.
 */
export async function main(argv?: string[]): Promise<void> {
  const args = argv ?? (typeof process !== 'undefined' ? process.argv.slice(2) : [])
  const read = (flag: string): string | undefined => {
    const index = args.indexOf(flag)
    return index >= 0 ? args[index + 1] : undefined
  }
  const userId = read('--user')
  if (!userId) {
    throw new Error(`${TAG} usage: --user <userId> [--days 120] [--clear --confirm]`)
  }
  const days = read('--days')
  if (args.includes('--clear')) {
    const result = await clearRealisticData(userId, { confirm: args.includes('--confirm') })
    console.info(TAG, 'clear result', result.removed)
    return
  }
  const result = await generateRealisticData(userId, days ? { windowDays: Number(days) } : {})
  console.info(TAG, 'generate result', { created: result.created, reused: result.reused })
}

const invokedDirectly =
  typeof process !== 'undefined' &&
  Array.isArray(process.argv) &&
  typeof process.argv[1] === 'string' &&
  process.argv[1].includes('generate-realistic-data')

if (invokedDirectly) {
  main().catch((error) => {
    console.error(TAG, 'standalone run failed', error)
    process.exitCode = 1
  })
}

export const realisticDataFixture = {
  tag: TAG,
  namespace: REALISTIC_NAMESPACE,
  windowDays: DEFAULT_WINDOW_DAYS,
  routines: [ROUTINE_STRENGTH, ROUTINE_CARDIO, ROUTINE_MOBILITY],
  trainingGapDaysAgo: [TRAINING_GAP_TO_DAYS_AGO, TRAINING_GAP_FROM_DAYS_AGO] as const,
  weightPlateauDaysAgo: WEIGHT_PLATEAU_DAYS_AGO,
}

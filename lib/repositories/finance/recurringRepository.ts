import { eq, and, desc, gte, lte } from 'drizzle-orm'
import { getDb } from '@/lib/db/driver'
import { financeRecurring } from '@/lib/db/schema'
import type { Recurring } from '@/lib/types/finance'
import type { RecurringId } from '@/lib/types/branded'
import type { WriteResult } from '@/lib/repositories/types'
import { generateId } from '@/lib/sync/idGenerator'
import { enqueueWrite } from '@/lib/sync/queue'
import { expectedOccurrencesInMonth, enumerateMonths } from './budgetEngine'

function drizzleRowToRecurring(row: typeof financeRecurring.$inferSelect): Recurring {
  return {
    userId: row.userId as Recurring['userId'],
    accountId: row.accountId as Recurring['accountId'],
    categoryId: row.categoryId as Recurring['categoryId'],
    name: row.name,
    amount: row.amount,
    kind: row.kind as Recurring['kind'],
    frequency: row.frequency as Recurring['frequency'],
    dayOfMonth: row.dayOfMonth,
    dayOfWeek: row.dayOfWeek ?? undefined,
    daysOfMonth: (row.daysOfMonth ?? undefined) as number[] | undefined,
    interval: row.interval ?? undefined,
    monthOfYear: row.monthOfYear ?? undefined,
    hour: row.hour,
    activateFromDayKey: row.activateFromDayKey ?? undefined,
    isActive: row.isActive,
    isDeleted: row.isDeleted,
    cycleStatus: row.cycleStatus as Recurring['cycleStatus'],
    cycleStartDayKey: row.cycleStartDayKey ?? undefined,
    cycleEndDayKey: row.cycleEndDayKey ?? undefined,
    closingTime: row.closingTime ?? undefined,
    timezone: row.timezone ?? undefined,
    cycleLocale: row.cycleLocale as Recurring['cycleLocale'],
    creditAccountId: row.creditAccountId as Recurring['creditAccountId'],
    loanId: row.loanId as Recurring['loanId'],
    budgetRuleId: row.budgetRuleId as Recurring['budgetRuleId'],
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  }
}

async function list(userId: string): Promise<Recurring[]> {
  const db = await getDb()
  const rows = await db
    .select()
    .from(financeRecurring)
    .where(and(
      eq(financeRecurring.userId, userId),
      eq(financeRecurring.isDeleted, false),
    ))
    .orderBy(desc(financeRecurring.createdAt))

  return rows.map(drizzleRowToRecurring)
}

async function getById(id: RecurringId): Promise<Recurring | null> {
  const db = await getDb()
  const row = await db
    .select()
    .from(financeRecurring)
    .where(eq(financeRecurring.convexId, id))
    .get()

  return row ? drizzleRowToRecurring(row) : null
}

async function create(data: Omit<Recurring, 'createdAt' | 'updatedAt'>): Promise<WriteResult<Recurring>> {
  const db = await getDb()
  const now = Date.now()
  const recordId = generateId()

  await db.insert(financeRecurring).values({
    userId: data.userId,
    accountId: data.accountId,
    categoryId: data.categoryId,
    name: data.name,
    amount: data.amount,
    kind: data.kind,
    frequency: data.frequency,
    dayOfMonth: data.dayOfMonth,
    dayOfWeek: data.dayOfWeek ?? null,
    daysOfMonth: data.daysOfMonth ?? null,
    interval: data.interval ?? null,
    monthOfYear: data.monthOfYear ?? null,
    hour: data.hour,
    activateFromDayKey: data.activateFromDayKey ?? null,
    isActive: data.isActive,
    isDeleted: data.isDeleted,
    cycleStatus: data.cycleStatus ?? null,
    cycleStartDayKey: data.cycleStartDayKey ?? null,
    cycleEndDayKey: data.cycleEndDayKey ?? null,
    closingTime: data.closingTime ?? null,
    timezone: data.timezone ?? null,
    cycleLocale: data.cycleLocale ?? null,
    creditAccountId: data.creditAccountId ?? null,
    loanId: data.loanId ?? null,
    budgetRuleId: data.budgetRuleId ?? null,
    convexId: recordId,
    createdAt: now,
    updatedAt: now,
  })

  const recurring: Recurring = {
    ...data,
    createdAt: now,
    updatedAt: now,
  }

  await enqueueWrite({
    operation: 'insert',
    tableName: 'finance_recurring',
    recordId,
    payload: recurring as unknown as Record<string, unknown>,
  })

  return { data: recurring, queued: true }
}

async function update(
  id: RecurringId,
  patch: Partial<Omit<Recurring, 'createdAt' | 'updatedAt'>>,
): Promise<WriteResult<Recurring>> {
  const db = await getDb()
  const now = Date.now()

  const existing = await db
    .select()
    .from(financeRecurring)
    .where(eq(financeRecurring.convexId, id))
    .get()

  if (!existing) {
    throw new Error(`Recurring not found: ${id}`)
  }

  const previous = drizzleRowToRecurring(existing)

  await db
    .update(financeRecurring)
    .set({
      ...patch,
      userId: patch.userId ?? existing.userId,
      accountId: patch.accountId ?? existing.accountId,
      categoryId: patch.categoryId ?? existing.categoryId,
      name: patch.name ?? existing.name,
      amount: patch.amount ?? existing.amount,
      kind: patch.kind ?? existing.kind,
      frequency: patch.frequency ?? existing.frequency,
      dayOfMonth: patch.dayOfMonth ?? existing.dayOfMonth,
      dayOfWeek: patch.dayOfWeek ?? existing.dayOfWeek,
      daysOfMonth: patch.daysOfMonth ?? existing.daysOfMonth,
      interval: patch.interval ?? existing.interval,
      monthOfYear: patch.monthOfYear ?? existing.monthOfYear,
      hour: patch.hour ?? existing.hour,
      activateFromDayKey: patch.activateFromDayKey ?? existing.activateFromDayKey,
      isActive: patch.isActive ?? existing.isActive,
      isDeleted: patch.isDeleted ?? existing.isDeleted,
      cycleStatus: patch.cycleStatus ?? existing.cycleStatus,
      cycleStartDayKey: patch.cycleStartDayKey ?? existing.cycleStartDayKey,
      cycleEndDayKey: patch.cycleEndDayKey ?? existing.cycleEndDayKey,
      closingTime: patch.closingTime ?? existing.closingTime,
      timezone: patch.timezone ?? existing.timezone,
      cycleLocale: patch.cycleLocale ?? existing.cycleLocale,
      creditAccountId: patch.creditAccountId ?? existing.creditAccountId,
      loanId: patch.loanId ?? existing.loanId,
      budgetRuleId: patch.budgetRuleId ?? existing.budgetRuleId,
      updatedAt: now,
    })
    .where(eq(financeRecurring.convexId, id))

  const updated: Recurring = { ...previous, ...patch, updatedAt: now }

  await enqueueWrite({
    operation: 'update',
    tableName: 'finance_recurring',
    recordId: existing.convexId ?? String(existing.id),
    payload: updated as unknown as Record<string, unknown>,
  })

  return { data: updated, queued: true }
}

async function softDelete(id: RecurringId): Promise<WriteResult<Recurring>> {
  const db = await getDb()
  const now = Date.now()

  const existing = await db
    .select()
    .from(financeRecurring)
    .where(eq(financeRecurring.convexId, id))
    .get()

  if (!existing) {
    throw new Error(`Recurring not found: ${id}`)
  }

  const previous = drizzleRowToRecurring(existing)

  await db
    .update(financeRecurring)
    .set({ isDeleted: true, updatedAt: now })
    .where(eq(financeRecurring.convexId, id))

  await enqueueWrite({
    operation: 'delete',
    tableName: 'finance_recurring',
    recordId: existing.convexId ?? String(existing.id),
    payload: { id: existing.convexId ?? String(existing.id), deletedAt: now },
  })

  return { data: previous, queued: true }
}

async function listUpcoming(
  userId: string,
  fromDayKey: string,
  toDayKey: string,
): Promise<Recurring[]> {
  const db = await getDb()
  const rows = await db
    .select()
    .from(financeRecurring)
    .where(and(
      eq(financeRecurring.userId, userId),
      eq(financeRecurring.isActive, true),
      eq(financeRecurring.isDeleted, false),
      gte(financeRecurring.cycleStartDayKey ?? '', fromDayKey),
      lte(financeRecurring.cycleEndDayKey ?? '', toDayKey),
    ))
    .orderBy(desc(financeRecurring.createdAt))

  return rows.map(drizzleRowToRecurring)
}

async function getYearProjection(
  userId: string,
  year: number,
): Promise<{
  byCategoryMonth: Record<string, Record<string, number>>
  yearTotalByCategory: Record<string, number>
}> {
  const all = await list(userId)
  const today = new Date()
  const months = enumerateMonths(`${year}-01`, `${year + 1}-01`)

  const byCategoryMonth: Record<string, Record<string, number>> = {}
  const yearTotalByCategory: Record<string, number> = {}

  for (const r of all) {
    if (r.isDeleted || !r.isActive) continue
    if (r.loanId) continue
    for (const monthKey of months) {
      const occurrences = expectedOccurrencesInMonth(r, monthKey, today)
      if (occurrences === 0) continue
      const amount = r.amount * occurrences
      if (!byCategoryMonth[r.categoryId]) {
        byCategoryMonth[r.categoryId] = {}
      }
      byCategoryMonth[r.categoryId][monthKey] =
        (byCategoryMonth[r.categoryId][monthKey] ?? 0) + amount
      yearTotalByCategory[r.categoryId] =
        (yearTotalByCategory[r.categoryId] ?? 0) + amount
    }
  }

  return { byCategoryMonth, yearTotalByCategory }
}

export const recurringRepository = { list, getById, create, update, softDelete, listUpcoming, getYearProjection }

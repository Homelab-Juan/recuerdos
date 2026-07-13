import { eq, and, desc } from 'drizzle-orm'
import { getDb } from '@/lib/db/driver'
import { financeLoans, financeLoanRatePeriods, financeLoanAmortizationEvents } from '@/lib/db/schema'
import type { Loan, LoanRatePeriod, LoanAmortizationEvent } from '@/lib/types/finance'
import type { LoanId, LoanRatePeriodId, LoanAmortizationEventId } from '@/lib/types/branded'
import type { WriteResult } from '@/lib/repositories/types'
import { generateId } from '@/lib/sync/idGenerator'
import { enqueueWrite } from '@/lib/sync/queue'
import {
  resolveFirstInstallment,
  ceilToCents,
  nextPaymentDayKeyAfter,
} from './loanMath'

// ── Helpers ──────────────────────────────────────────────────────────────

function addMonthsToDayKey(dayKey: string, months: number): string {
  const [year, month, day] = dayKey.split("-").map((p) => Number.parseInt(p, 10));
  const target = new Date(Date.UTC(year, month - 1 + months, day));
  const lastDay = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  const finalDay = Math.min(day, lastDay);
  return `${target.getUTCFullYear()}-${String(target.getUTCMonth() + 1).padStart(2, "0")}-${String(finalDay).padStart(2, "0")}`;
}

function drizzleRowToLoan(row: typeof financeLoans.$inferSelect): Loan {
  return {
    userId: row.userId as Loan['userId'],
    name: row.name,
    startDate: row.startDate,
    termMonths: row.termMonths,
    paymentDay: row.paymentDay,
    rateType: row.rateType as Loan['rateType'],
    initialRate: row.initialRate,
    currentInstallment: row.currentInstallment,
    firstInstallment: row.firstInstallment,
    firstInstallmentDayKey: row.firstInstallmentDayKey,
    remainingPrincipal: row.remainingPrincipal,
    isDeleted: row.isDeleted,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    ...(row.accountId ? { accountId: row.accountId as Loan['accountId'] } : {}),
    ...(row.originalPrincipal != null ? { originalPrincipal: row.originalPrincipal } : {}),
    ...(row.completedAt != null ? { completedAt: row.completedAt } : {}),
    ...(row.totalPaid != null ? { totalPaid: row.totalPaid } : {}),
    ...(row.isImport != null ? { isImport: row.isImport } : {}),
    ...(row.importedAsOfDayKey ? { importedAsOfDayKey: row.importedAsOfDayKey } : {}),
    ...(row.installmentsAlreadyPaid != null ? { installmentsAlreadyPaid: row.installmentsAlreadyPaid } : {}),
    ...(row.firstInstallmentOverride != null ? { firstInstallmentOverride: row.firstInstallmentOverride } : {}),
    ...(row.hasProrating != null ? { hasProrating: row.hasProrating } : {}),
    ...(row.recurringId ? { recurringId: row.recurringId as Loan['recurringId'] } : {}),
    ...(row.counterpartyId ? { counterpartyId: row.counterpartyId as Loan['counterpartyId'] } : {}),
    ...(row.mixedFixedMonths != null ? { mixedFixedMonths: row.mixedFixedMonths } : {}),
    ...(row.nextReviewDate ? { nextReviewDate: row.nextReviewDate } : {}),
    ...(row.lastReviewedAt ? { lastReviewedAt: row.lastReviewedAt } : {}),
  }
}

function drizzleRowToRatePeriod(row: typeof financeLoanRatePeriods.$inferSelect): LoanRatePeriod {
  return {
    userId: row.userId as LoanRatePeriod['userId'],
    loanId: row.loanId as LoanRatePeriod['loanId'],
    startDate: row.startDate,
    rate: row.rate,
    origin: row.origin as LoanRatePeriod['origin'],
    createdAt: row.createdAt,
  }
}

function drizzleRowToAmortizationEvent(row: typeof financeLoanAmortizationEvents.$inferSelect): LoanAmortizationEvent {
  return {
    userId: row.userId as LoanAmortizationEvent['userId'],
    loanId: row.loanId as LoanAmortizationEvent['loanId'],
    dayKey: row.dayKey,
    amount: row.amount,
    type: row.type as LoanAmortizationEvent['type'],
    strategy: row.strategy as LoanAmortizationEvent['strategy'],
    fee: row.fee as LoanAmortizationEvent['fee'],
    createdAt: row.createdAt,
    ...(row.principalTransactionId ? { principalTransactionId: row.principalTransactionId } : {}),
    ...(row.feeTransactionId ? { feeTransactionId: row.feeTransactionId } : {}),
  }
}

// ── Public API ───────────────────────────────────────────────────────────

export type CreateLoanData = {
  userId: string
  name: string
  accountId: string
  principal: number
  startDate: string
  termMonths: number
  paymentDay: number
  rateType: "fixed" | "variable" | "mixed"
  initialRate: number
  mixedFixedMonths?: number
  nextReviewDate?: string
  firstInstallmentOverride?: number
  hasProrating?: boolean
  isImport?: boolean
  remainingPrincipalImport?: number
  installmentsAlreadyPaid?: number
}

async function list(userId: string): Promise<Loan[]> {
  const db = await getDb()
  const rows = await db
    .select()
    .from(financeLoans)
    .where(
      and(
        eq(financeLoans.userId, userId),
        eq(financeLoans.isDeleted, false),
      ),
    )
    .orderBy(desc(financeLoans.createdAt))

  return rows.map(drizzleRowToLoan)
}

async function getById(id: string): Promise<Loan | null> {
  const db = await getDb()
  const row = await db
    .select()
    .from(financeLoans)
    .where(eq(financeLoans.convexId, id))
    .get()

  return row ? drizzleRowToLoan(row) : null
}

async function create(data: CreateLoanData): Promise<WriteResult<Loan>> {
  const db = await getDb()
  const now = Date.now()
  const recordId = generateId()

  const { amount: rawFirstInstallment, firstInstallmentDayKey, regularInstallment: rawRegularInstallment } =
    resolveFirstInstallment({
      principal: data.principal,
      annualRate: data.initialRate,
      termMonths: data.termMonths,
      startDate: data.startDate,
      paymentDay: data.paymentDay,
      ...(data.firstInstallmentOverride !== undefined
        ? { override: data.firstInstallmentOverride }
        : {}),
      forceProrating: data.hasProrating === true,
    });

    const regularInstallment = ceilToCents(rawRegularInstallment);
    const firstInstallment =
      data.firstInstallmentOverride !== undefined
        ? rawFirstInstallment
        : ceilToCents(rawFirstInstallment);

  let nextReviewDate: string | undefined;
  if (data.rateType === "mixed" && data.mixedFixedMonths !== undefined) {
    nextReviewDate = addMonthsToDayKey(firstInstallmentDayKey, data.mixedFixedMonths);
  } else if (data.nextReviewDate !== undefined) {
    nextReviewDate = data.nextReviewDate;
  }

  await db.insert(financeLoans).values({
    convexId: recordId,
    userId: data.userId,
    name: data.name,
    startDate: data.startDate,
    termMonths: Math.round(data.termMonths),
    paymentDay: data.paymentDay,
    rateType: data.rateType,
    ...(data.mixedFixedMonths !== undefined
      ? { mixedFixedMonths: Math.round(data.mixedFixedMonths) }
      : {}),
    initialRate: data.initialRate,
    ...(nextReviewDate ? { nextReviewDate } : {}),
    currentInstallment: regularInstallment,
    firstInstallment,
    firstInstallmentDayKey,
    remainingPrincipal: data.isImport ? data.remainingPrincipalImport! : data.principal,
    originalPrincipal: data.principal,
    ...(data.firstInstallmentOverride !== undefined
      ? { firstInstallmentOverride: data.firstInstallmentOverride }
      : {}),
    ...(data.hasProrating !== undefined
      ? { hasProrating: data.hasProrating }
      : {}),
    accountId: data.accountId,
    isDeleted: false,
    createdAt: now,
    updatedAt: now,
    ...(data.isImport
      ? {
          isImport: true,
          importedAsOfDayKey: new Date(now).toISOString().slice(0, 10),
          installmentsAlreadyPaid: data.installmentsAlreadyPaid ?? undefined,
        }
      : {}),
  })

  await db.insert(financeLoanRatePeriods).values({
    id: generateId(),
    userId: data.userId,
    loanId: recordId,
    startDate: data.startDate,
    rate: data.initialRate,
    origin: "agreed",
    createdAt: now,
  })

  const loan: Loan = {
    userId: data.userId as Loan['userId'],
    accountId: data.accountId as Loan['accountId'],
    name: data.name,
    startDate: data.startDate,
    termMonths: data.termMonths,
    paymentDay: data.paymentDay,
    rateType: data.rateType,
    initialRate: data.initialRate,
    currentInstallment: regularInstallment,
    firstInstallment,
    firstInstallmentDayKey,
    remainingPrincipal: data.isImport ? data.remainingPrincipalImport! : data.principal,
    originalPrincipal: data.principal,
    isDeleted: false,
    createdAt: now,
    updatedAt: now,
    ...(data.mixedFixedMonths !== undefined ? { mixedFixedMonths: data.mixedFixedMonths } : {}),
    ...(nextReviewDate ? { nextReviewDate } : {}),
    ...(data.firstInstallmentOverride !== undefined ? { firstInstallmentOverride: data.firstInstallmentOverride } : {}),
    ...(data.hasProrating !== undefined ? { hasProrating: data.hasProrating } : {}),
    ...(data.isImport
      ? {
          isImport: true,
          importedAsOfDayKey: new Date(now).toISOString().slice(0, 10),
          installmentsAlreadyPaid: data.installmentsAlreadyPaid,
        }
      : {}),
  }

  await enqueueWrite({
    operation: 'insert',
    tableName: 'finance_loans',
    recordId,
    payload: loan as unknown as Record<string, unknown>,
  })

  return { data: loan, queued: true }
}

async function update(
  id: string,
  data: Partial<Omit<Loan, 'createdAt' | 'updatedAt'>>,
): Promise<WriteResult<Loan>> {
  const db = await getDb()
  const now = Date.now()

  const existing = await db
    .select()
    .from(financeLoans)
    .where(eq(financeLoans.convexId, id))
    .get()

  if (!existing) {
    throw new Error(`Loan not found: ${id}`)
  }

  const previous = drizzleRowToLoan(existing)

  await db
    .update(financeLoans)
    .set({ ...data, updatedAt: now } as unknown as typeof financeLoans.$inferInsert)
    .where(eq(financeLoans.convexId, id))

  const updated: Loan = { ...previous, ...data, updatedAt: now }

  await enqueueWrite({
    operation: 'update',
    tableName: 'finance_loans',
    recordId: existing.convexId ?? String(existing.id),
    payload: updated as unknown as Record<string, unknown>,
  })

  return { data: updated, queued: true }
}

async function softDelete(id: string): Promise<WriteResult<Loan>> {
  const db = await getDb()
  const now = Date.now()

  const existing = await db
    .select()
    .from(financeLoans)
    .where(eq(financeLoans.convexId, id))
    .get()

  if (!existing) {
    throw new Error(`Loan not found: ${id}`)
  }

  const previous = drizzleRowToLoan(existing)

  await db
    .update(financeLoans)
    .set({ isDeleted: true, updatedAt: now })
    .where(eq(financeLoans.convexId, id))

  await enqueueWrite({
    operation: 'delete',
    tableName: 'finance_loans',
    recordId: existing.convexId ?? String(existing.id),
    payload: { id: existing.convexId ?? String(existing.id), deletedAt: now },
  })

  return { data: previous, queued: true }
}

// ── Rate Periods ─────────────────────────────────────────────────────────

async function listRatePeriods(loanId: string): Promise<LoanRatePeriod[]> {
  const db = await getDb()
  const rows = await db
    .select()
    .from(financeLoanRatePeriods)
    .where(eq(financeLoanRatePeriods.loanId, loanId))
    .orderBy(desc(financeLoanRatePeriods.createdAt))

  return rows.map(drizzleRowToRatePeriod)
}

async function addRatePeriod(
  loanId: string,
  data: { userId: string; startDate: string; rate: number; origin: "agreed" | "review" },
): Promise<WriteResult<LoanRatePeriod>> {
  const db = await getDb()
  const now = Date.now()
  const recordId = generateId()

  await db.insert(financeLoanRatePeriods).values({
    id: recordId,
    userId: data.userId,
    loanId,
    startDate: data.startDate,
    rate: data.rate,
    origin: data.origin,
    createdAt: now,
  })

  const ratePeriod: LoanRatePeriod = {
    userId: data.userId as LoanRatePeriod['userId'],
    loanId: loanId as LoanRatePeriod['loanId'],
    startDate: data.startDate,
    rate: data.rate,
    origin: data.origin,
    createdAt: now,
  }

  await enqueueWrite({
    operation: 'insert',
    tableName: 'finance_loan_rate_periods',
    recordId,
    payload: ratePeriod as unknown as Record<string, unknown>,
  })

  return { data: ratePeriod, queued: true }
}

// ── Amortization Events ──────────────────────────────────────────────────

async function listAmortizationEvents(loanId: string): Promise<LoanAmortizationEvent[]> {
  const db = await getDb()
  const rows = await db
    .select()
    .from(financeLoanAmortizationEvents)
    .where(eq(financeLoanAmortizationEvents.loanId, loanId))
    .orderBy(desc(financeLoanAmortizationEvents.createdAt))

  return rows.map(drizzleRowToAmortizationEvent)
}

async function createAmortizationEvent(
  data: Omit<LoanAmortizationEvent, 'createdAt'>,
): Promise<WriteResult<LoanAmortizationEvent>> {
  const db = await getDb()
  const now = Date.now()
  const recordId = generateId()

  await db.insert(financeLoanAmortizationEvents).values({
    id: recordId,
    userId: data.userId,
    loanId: data.loanId,
    dayKey: data.dayKey,
    amount: data.amount,
    type: data.type,
    strategy: data.strategy,
    fee: data.fee,
    ...(data.principalTransactionId ? { principalTransactionId: data.principalTransactionId } : {}),
    ...(data.feeTransactionId ? { feeTransactionId: data.feeTransactionId } : {}),
    createdAt: now,
  })

  const event: LoanAmortizationEvent = {
    ...data,
    createdAt: now,
  }

  await enqueueWrite({
    operation: 'insert',
    tableName: 'finance_loan_amortization_events',
    recordId,
    payload: event as unknown as Record<string, unknown>,
  })

  return { data: event, queued: true }
}

export const loanRepository = {
  list,
  getById,
  create,
  update,
  softDelete,
  listRatePeriods,
  addRatePeriod,
  listAmortizationEvents,
  createAmortizationEvent,
}

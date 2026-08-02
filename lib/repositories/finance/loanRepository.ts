import { eq, and, desc, inArray, or } from 'drizzle-orm'
import { getDb } from '@/lib/db/driver'
import {
  financeLoans,
  financeLoanRatePeriods,
  financeLoanAmortizationEvents,
  financeNotifications,
  financeRecurring,
} from '@/lib/db/schema'
import { getVisibleAccountIds } from './grantRepository'
import type { Loan, LoanRatePeriod, LoanAmortizationEvent, LoanNotification } from '@/lib/types/finance'
import type { LoanId, LoanRatePeriodId, LoanAmortizationEventId } from '@/lib/types/branded'
import type { WriteResult } from '@/lib/repositories/types'
import { generateId } from '@/lib/sync/idGenerator'
import { enqueueWrite } from '@/lib/sync/queue'
import { resolveFkField } from '@/lib/sync/syncIdMap'
import {
  resolveFirstInstallment,
  ceilToCents,
  nextPaymentDayKeyAfter,
  frenchInstallment,
  findActiveTranche,
  expectedPaymentsUpToNow,
  computeInterestBreakdown,
  nthInstallmentDayKey,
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
  const sharedIds = await getVisibleAccountIds(userId)

  const condition = sharedIds.length > 0
    ? or(eq(financeLoans.userId, userId), inArray(financeLoans.accountId, sharedIds))
    : eq(financeLoans.userId, userId)

  const rows = await db
    .select()
    .from(financeLoans)
    .where(condition)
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

  // Strategy 16-A: resolve the parent account FK through sync_id_map so a loan
  // created after its account already round-tripped links to the real Convex
  // `_id` (the local row + payload agree on the same value).
  const accountId = (await resolveFkField('finance_accounts', data.accountId)) as string;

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
    accountId,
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

  const ratePeriodId = generateId()
  await db.insert(financeLoanRatePeriods).values({
    id: ratePeriodId,
    convexId: ratePeriodId,
    userId: data.userId,
    loanId: recordId,
    startDate: data.startDate,
    rate: data.initialRate,
    origin: "agreed",
    createdAt: now,
  })

  const loan: Loan = {
    userId: data.userId as Loan['userId'],
    accountId: accountId as Loan['accountId'],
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

async function deleteLoan(id: string): Promise<WriteResult<Loan>> {
  const db = await getDb()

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
    .delete(financeLoans)
    .where(eq(financeLoans.convexId, id))

  await enqueueWrite({
    operation: 'delete',
    tableName: 'finance_loans',
    recordId: existing.convexId ?? String(existing.id),
    payload: { id: existing.convexId ?? String(existing.id) },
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

  // Strategy 16-A: resolve the parent loan FK so a rate period added after the
  // loan round-tripped links to the real Convex `_id` in both the local row
  // and the payload.
  const resolvedLoanId = (await resolveFkField('finance_loans', loanId)) as string;

  await db.insert(financeLoanRatePeriods).values({
    id: recordId,
    convexId: recordId,
    userId: data.userId,
    loanId: resolvedLoanId,
    startDate: data.startDate,
    rate: data.rate,
    origin: data.origin,
    createdAt: now,
  })

  const ratePeriod: LoanRatePeriod = {
    userId: data.userId as LoanRatePeriod['userId'],
    loanId: resolvedLoanId as LoanRatePeriod['loanId'],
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

  // Strategy 16-A: resolve the parent loan + transaction FKs so amortization
  // events created after their parents round-tripped link to real Convex ids.
  const [loanId, principalTransactionId, feeTransactionId] = await Promise.all([
    resolveFkField('finance_loans', data.loanId),
    resolveFkField('finance_transactions', data.principalTransactionId),
    resolveFkField('finance_transactions', data.feeTransactionId),
  ])

  await db.insert(financeLoanAmortizationEvents).values({
    id: recordId,
    convexId: recordId,
    userId: data.userId,
    loanId: loanId as string,
    dayKey: data.dayKey,
    amount: data.amount,
    type: data.type,
    strategy: data.strategy,
    fee: data.fee,
    ...(principalTransactionId ? { principalTransactionId } : {}),
    ...(feeTransactionId ? { feeTransactionId } : {}),
    createdAt: now,
  })

  const event: LoanAmortizationEvent = {
    ...data,
    loanId: loanId as LoanAmortizationEvent['loanId'],
    ...(principalTransactionId ? { principalTransactionId } : {}),
    ...(feeTransactionId ? { feeTransactionId } : {}),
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

// ── Month Helpers ─────────────────────────────────────────────────────────

function monthKeyFromDate(date: string | Date): string {
  const d = typeof date === "string" ? new Date(date) : date;
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

function shiftMonth(monthKey: string, delta: number): string {
  const [y, m] = monthKey.split("-").map(Number);
  const totalMonths = (y * 12 + (m - 1)) + delta;
  const resultYear = Math.floor(totalMonths / 12);
  const resultMonth = totalMonths % 12 + 1;
  return `${resultYear}-${String(resultMonth).padStart(2, "0")}`;
}

function monthsInYear(year: number): string[] {
  const months: string[] = [];
  for (let m = 1; m <= 12; m++) {
    months.push(`${year}-${String(m).padStart(2, "0")}`);
  }
  return months;
}

// ── Detail ────────────────────────────────────────────────────────────────

type LoanDetailResult = {
  loan: Loan | null;
  categoryId: string | undefined;
  tranches: { startDate: string; rate: number }[];
  amortizationEvents: LoanAmortizationEvent[];
  interestBreakdown: ReturnType<typeof computeInterestBreakdown> | null;
  currentTranche: { startDate: string; rate: number } | null;
  feeTotal: number;
  totalPaid: number;
  originalPrincipal: number;
  effectiveRemainingPrincipal: number;
  installmentsRemaining: number;
  reconciliationWarnings: { dayKey: string; expected: number; actual: number }[];
  notifications: LoanNotification[];
};

async function getDetail(loanId: string): Promise<LoanDetailResult> {
  const db = await getDb()

  const loanRow = await db
    .select()
    .from(financeLoans)
    .where(eq(financeLoans.convexId, loanId))
    .get()

  if (!loanRow) {
    return {
      loan: null,
      categoryId: undefined,
      tranches: [],
      amortizationEvents: [],
      interestBreakdown: null,
      currentTranche: null,
      feeTotal: 0,
      totalPaid: 0,
      originalPrincipal: 0,
      effectiveRemainingPrincipal: 0,
      installmentsRemaining: 0,
      reconciliationWarnings: [],
      notifications: [],
    }
  }

  const loan = drizzleRowToLoan(loanRow)

  const [trancheRows, amortRows, notifRows] = await Promise.all([
    db
      .select()
      .from(financeLoanRatePeriods)
      .where(eq(financeLoanRatePeriods.loanId, loanId))
      .all(),
    db
      .select()
      .from(financeLoanAmortizationEvents)
      .where(eq(financeLoanAmortizationEvents.loanId, loanId))
      .all(),
    db
      .select()
      .from(financeNotifications)
      .where(
        and(
          eq(financeNotifications.loanId, loanId),
          eq(financeNotifications.userId, loan.userId),
        ),
      )
      .all(),
  ])

  const tranches = trancheRows
    .map((t) => ({ startDate: t.startDate, rate: t.rate }))
    .sort((a, b) => a.startDate.localeCompare(b.startDate))

  const amortizationEvents = amortRows
    .map((a) => ({
      userId: a.userId as LoanAmortizationEvent['userId'],
      loanId: a.loanId as LoanAmortizationEvent['loanId'],
      dayKey: a.dayKey,
      amount: a.amount,
      type: a.type as LoanAmortizationEvent['type'],
      strategy: a.strategy as LoanAmortizationEvent['strategy'],
      fee: a.fee as LoanAmortizationEvent['fee'],
      createdAt: a.createdAt,
    }))
    .sort((a, b) => a.dayKey.localeCompare(b.dayKey))

  const today = new Date().toISOString().slice(0, 10)

  const originalPrincipal =
    loan.originalPrincipal !== undefined
      ? loan.originalPrincipal
      : Math.max(loan.remainingPrincipal, 0)

  const expectedPayments = expectedPaymentsUpToNow({
    firstInstallmentDayKey: loan.firstInstallmentDayKey,
    startDate: loan.startDate,
    paymentDay: loan.paymentDay,
    termMonths: loan.termMonths,
    firstInstallment: loan.firstInstallment,
    currentInstallment: loan.currentInstallment,
    today,
  })

  const filteredExpected = loan.isImport && loan.importedAsOfDayKey
    ? expectedPayments.filter((p) => p.dayKey > loan.importedAsOfDayKey!)
    : expectedPayments

  const walkerStartingPrincipal = loan.isImport
    ? loan.remainingPrincipal
    : originalPrincipal

  const interestBreakdown = computeInterestBreakdown({
    loan: {
      id: loanId,
      principal: walkerStartingPrincipal,
      startDate: loan.startDate,
      paymentDay: loan.paymentDay,
      termMonths: loan.termMonths,
      firstInstallmentDayKey: loan.firstInstallmentDayKey,
    },
    tranches,
    amortizationEvents: amortizationEvents.map((a) => ({
      dayKey: a.dayKey,
      amount: a.amount,
      type: a.type,
    })),
    executedPayments: filteredExpected,
  })

  const feeTotal = amortizationEvents.reduce((sum, a) => {
    if (a.fee && typeof a.fee === 'object' && 'value' in a.fee) {
      return sum + (typeof a.fee.value === 'number' ? a.fee.value : 0)
    }
    return sum
  }, 0)

  const totalPaid = filteredExpected.reduce((sum, p) => sum + p.amount, 0)

  const progress =
    loan.isImport && originalPrincipal > 0
      ? Math.min(1, Math.max(0, 1 - loan.remainingPrincipal / originalPrincipal))
      : originalPrincipal > 0
        ? Math.min(1, totalPaid / originalPrincipal)
        : 0

  const hasProrated =
    loan.firstInstallmentDayKey !== loan.startDate || loan.hasProrating === true
  const totalInstallments = loan.termMonths + (hasProrated ? 1 : 0)
  const paidCount = loan.isImport ? (loan.installmentsAlreadyPaid ?? 0) : 0
  const installmentsRemaining = Math.max(
    0,
    totalInstallments - filteredExpected.length - paidCount,
  )

  const currentTranche = findActiveTranche(tranches, today)

  return {
    loan,
    categoryId: undefined,
    tranches,
    amortizationEvents,
    interestBreakdown: {
      byYear: interestBreakdown.byYear,
      totalInterest: interestBreakdown.totalInterest,
      totalPrincipal: interestBreakdown.totalPrincipal,
      remainingPrincipal: interestBreakdown.remainingPrincipal,
    },
    currentTranche: currentTranche ?? null,
    feeTotal,
    totalPaid,
    originalPrincipal,
    effectiveRemainingPrincipal: interestBreakdown.remainingPrincipal,
    installmentsRemaining,
    reconciliationWarnings: [],
    notifications: notifRows.map((r) => ({
      id: r.id as LoanNotification['id'],
      userId: r.userId as LoanNotification['userId'],
      kind: r.kind as LoanNotification['kind'],
      loanId: r.loanId as LoanNotification['loanId'],
      dayKey: r.dayKey,
      createdAt: r.createdAt,
      ...(r.readAt != null ? { readAt: r.readAt } : {}),
      ...(r.dismissedAt != null ? { dismissedAt: r.dismissedAt } : {}),
    })),
  }
}

// ── Status List ──────────────────────────────────────────────────────────

export type LoanStatusRow = {
  loanId: string;
  userId: string;
  accountId: string;
  recurringId: string | undefined;
  name: string;
  rateType: 'fixed' | 'variable' | 'mixed';
  initialRate: number;
  termMonths: number;
  startDate: string;
  paymentDay: number;
  firstInstallment: number;
  firstInstallmentDayKey: string;
  currentInstallment: number;
  remainingPrincipal: number;
  totalPaid: number;
  progress: number;
  originalPrincipal: number;
  categoryId: string | undefined;
  firstInstallmentOverride: number | undefined;
  nextReviewDate: string | undefined;
  lastReviewedAt: string | undefined;
  completedAt: number | undefined;
}

async function getStatusList(userId: string): Promise<LoanStatusRow[]> {
  const db = await getDb()
  const sharedIds = await getVisibleAccountIds(userId)
  const [rows, recurringRows] = await Promise.all([
    db
      .select()
      .from(financeLoans)
      .where(
        sharedIds.length > 0
          ? or(eq(financeLoans.userId, userId), inArray(financeLoans.accountId, sharedIds))
          : eq(financeLoans.userId, userId),
      )
      .orderBy(desc(financeLoans.createdAt)),
    db
      .select()
      .from(financeRecurring)
      .where(
        sharedIds.length > 0
          ? or(eq(financeRecurring.userId, userId), inArray(financeRecurring.accountId, sharedIds))
          : eq(financeRecurring.userId, userId),
      ),
  ])

  const recurringById = new Map(recurringRows.map((r) => [r.convexId ?? String(r.id), r]))
  const results: LoanStatusRow[] = []

  for (const row of rows) {
    const loan = drizzleRowToLoan(row)
    const today = new Date().toISOString().slice(0, 10)

    const originalPrincipal =
      loan.originalPrincipal !== undefined
        ? loan.originalPrincipal
        : Math.max(loan.remainingPrincipal, 0)

    const expectedPayments = expectedPaymentsUpToNow({
      firstInstallmentDayKey: loan.firstInstallmentDayKey,
      startDate: loan.startDate,
      paymentDay: loan.paymentDay,
      termMonths: loan.termMonths,
      firstInstallment: loan.firstInstallment,
      currentInstallment: loan.currentInstallment,
      today,
    })

    const filteredExpected = loan.isImport && loan.importedAsOfDayKey
      ? expectedPayments.filter((p) => p.dayKey > loan.importedAsOfDayKey!)
      : expectedPayments

    const totalPaid = filteredExpected.reduce((sum, p) => sum + p.amount, 0)

    const progress =
      loan.isImport && originalPrincipal > 0
        ? Math.min(1, Math.max(0, 1 - loan.remainingPrincipal / originalPrincipal))
        : originalPrincipal > 0
          ? Math.min(1, totalPaid / originalPrincipal)
          : 0

    const recurringRow = loan.recurringId ? recurringById.get(loan.recurringId) : undefined
    const categoryId = recurringRow?.categoryId ?? undefined

    results.push({
      loanId: row.convexId ?? String(row.id),
      userId: row.userId,
      accountId: row.accountId ?? '',
      recurringId: loan.recurringId,
      name: row.name,
      rateType: row.rateType as Loan['rateType'],
      initialRate: row.initialRate,
      termMonths: row.termMonths,
      startDate: row.startDate,
      paymentDay: row.paymentDay,
      firstInstallment: row.firstInstallment,
      firstInstallmentDayKey: row.firstInstallmentDayKey,
      currentInstallment: row.currentInstallment,
      remainingPrincipal: loan.remainingPrincipal,
      totalPaid,
      progress,
      originalPrincipal,
      categoryId,
      firstInstallmentOverride: row.firstInstallmentOverride ?? undefined,
      nextReviewDate: row.nextReviewDate ?? undefined,
      lastReviewedAt: row.lastReviewedAt ?? undefined,
      completedAt: row.completedAt ?? undefined,
    })
  }

  return results
}

// ── Year Projection ──────────────────────────────────────────────────────

type YearProjectionResult = {
  byMonth: Record<string, number>;
  yearTotal: number;
};

async function getYearProjection(userId: string, year: number): Promise<YearProjectionResult> {
  const db = await getDb()
  const sharedIds = await getVisibleAccountIds(userId)
  const rows = await db
    .select()
    .from(financeLoans)
    .where(
      sharedIds.length > 0
        ? or(eq(financeLoans.userId, userId), inArray(financeLoans.accountId, sharedIds))
        : eq(financeLoans.userId, userId),
    )
    .all()

  const months = monthsInYear(year)
  const byMonth: Record<string, number> = Object.fromEntries(months.map((m) => [m, 0]))
  let yearTotal = 0

  for (const row of rows) {
    const loan = drizzleRowToLoan(row)
    if (!Number.isFinite(loan.termMonths) || loan.termMonths <= 0) continue

    const trancheRows = await db
      .select()
      .from(financeLoanRatePeriods)
      .where(eq(financeLoanRatePeriods.loanId, row.convexId ?? String(row.id)))
      .all()

    const sortedTranches = trancheRows
      .map((t) => ({ startDate: t.startDate, rate: t.rate }))
      .sort((a, b) => a.startDate.localeCompare(b.startDate))

    const startMonth = monthKeyFromDate(loan.startDate)
    const effectiveStartMonth =
      loan.isImport && loan.importedAsOfDayKey
        ? monthKeyFromDate(loan.importedAsOfDayKey)
        : startMonth
    const endMonthExclusive = shiftMonth(startMonth, loan.termMonths)

    for (const monthKey of months) {
      if (monthKey < effectiveStartMonth || monthKey >= endMonthExclusive) continue

      const [yStr, mStr] = monthKey.split("-")
      const y = Number(yStr)
      const m = Number(mStr)
      const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate()
      const paymentDayResolved =
        loan.paymentDay === 0
          ? lastDay
          : Math.min(loan.paymentDay, lastDay)
      const paymentDayKey = `${monthKey}-${String(paymentDayResolved).padStart(2, "0")}`

      const effectiveDayKey =
        paymentDayKey < loan.startDate ? loan.startDate : paymentDayKey
      const tranche = findActiveTranche(sortedTranches, effectiveDayKey)
      if (!tranche) continue

      const installment = ceilToCents(
        frenchInstallment(loan.remainingPrincipal, tranche.rate, loan.termMonths),
      )
      if (!Number.isFinite(installment) || installment <= 0) continue

      byMonth[monthKey] = (byMonth[monthKey] ?? 0) + installment
      yearTotal += installment
    }
  }

  return { byMonth, yearTotal }
}

export const loanRepository = {
  list,
  getById,
  create,
  update,
  deleteLoan,
  listRatePeriods,
  addRatePeriod,
  listAmortizationEvents,
  createAmortizationEvent,
  getDetail,
  getStatusList,
  getYearProjection,
}

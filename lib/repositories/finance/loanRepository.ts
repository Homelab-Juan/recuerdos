import { eq, and, desc, inArray, or } from 'drizzle-orm'
import { getDb } from '@/lib/db/driver'
import {
  financeLoans,
  financeLoanRatePeriods,
  financeLoanAmortizationEvents,
  financeLoanBalanceAdjustments,
  financeNotifications,
  financeRecurring,
} from '@/lib/db/schema'
import { getVisibleAccountIds } from './grantRepository'
import type { Loan, LoanRatePeriod, LoanAmortizationEvent, LoanNotification, LoanBalanceAdjustment } from '@/lib/types/finance'
import type { LoanId } from '@/lib/types/branded'
import type { WriteResult } from '@/lib/repositories/types'
import { generateId } from '@/lib/sync/idGenerator'
import { enqueueWrite } from '@/lib/sync/queue'
import { getSyncEngine } from '@/lib/sync/SyncEngine'
import { resolveFkField } from '@/lib/sync/syncIdMap'
import { recurringRepository } from '@/lib/repositories/finance/recurringRepository'
import { loanNotificationRepository } from '@/lib/repositories/finance/loanNotificationRepository'
import { loanBalanceAdjustmentRepository } from '@/lib/repositories/finance/loanBalanceAdjustmentRepository'
import {
  ceilToCents,
  nextPaymentDayKeyAfter,
  frenchInstallment,
  findActiveTranche,
  expectedPaymentsUpToNow,
  computeInterestBreakdown,
  applyAmortization,
} from './loanMath'
import {
  list,
  getById,
  create,
  update,
  deleteLoan,
  addMonthsToDayKey,
  drizzleRowToLoan,
} from './loanCrud'

export type { CreateLoanData } from './loanCrud'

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

// ── Rate Review ─────────────────────────────────────────────────────────

// Full lifecycle port of the deleted legacy `applyRateReview`
// (git 9586728~1:1473-1556): inserts the `origin: "review"` rate period,
// recomputes the installment via the same `frenchInstallment` engine
// function, patches the loan's `currentInstallment` / `lastReviewedAt` /
// `nextReviewDate`, patches the linked recurring's `amount` so future cron
// payments use the new installment, and dismisses open `loan_rate_review`
// notifications. Everything lands in one deferred push batch.
async function applyRateReview(
  loanId: string,
  data: {
    userId: string
    reviewDayKey: string
    newRate: number
    newNextReviewDate?: string
  },
): Promise<WriteResult<LoanRatePeriod>> {
  const db = await getDb()
  const now = Date.now()

  const loanRow = await db
    .select()
    .from(financeLoans)
    .where(eq(financeLoans.convexId, loanId))
    .get()

  if (!loanRow) {
    throw new Error(`Loan not found: ${loanId}`)
  }

  const loan = drizzleRowToLoan(loanRow)

  // Legacy validations.
  if (data.reviewDayKey < loan.startDate) {
    throw new Error("La fecha de revisión no puede ser anterior al inicio del préstamo")
  }
  if (!Number.isFinite(data.newRate) || data.newRate < 0) {
    throw new Error("Tipo de interés inválido")
  }
  if (loan.rateType === 'mixed') {
    if (loan.mixedFixedMonths === undefined) {
      throw new Error("Préstamo mixto sin mixedFixedMonths configurado")
    }
    const switchDayKey = addMonthsToDayKey(loan.firstInstallmentDayKey, loan.mixedFixedMonths)
    if (data.reviewDayKey < switchDayKey) {
      throw new Error("Las revisiones solo se aplican a la fase variable del préstamo mixto")
    }
  }

  const newInstallment = ceilToCents(
    frenchInstallment(loan.remainingPrincipal, data.newRate, loan.termMonths),
  )

  // Strategy 16-A: resolve the parent loan FK so the rate period links to the
  // real Convex `_id` in both the local row and the payload.
  const resolvedLoanId = ((await resolveFkField('finance_loans', loanId)) ?? loanId) as string
  const ratePeriodId = generateId()

  await db.insert(financeLoanRatePeriods).values({
    id: ratePeriodId,
    convexId: ratePeriodId,
    userId: data.userId,
    loanId: resolvedLoanId,
    startDate: data.reviewDayKey,
    rate: data.newRate,
    origin: 'review',
    createdAt: now,
  })

  const ratePeriod: LoanRatePeriod = {
    userId: data.userId as LoanRatePeriod['userId'],
    loanId: resolvedLoanId as LoanRatePeriod['loanId'],
    startDate: data.reviewDayKey,
    rate: data.newRate,
    origin: 'review',
    createdAt: now,
  }

  await enqueueWrite({
    operation: 'insert',
    tableName: 'finance_loan_rate_periods',
    recordId: ratePeriodId,
    payload: ratePeriod as unknown as Record<string, unknown>,
    deferPush: true,
  })

  // Patch the loan's installment + review bookkeeping.
  const updatedLoan: Loan = {
    ...loan,
    currentInstallment: newInstallment,
    lastReviewedAt: data.reviewDayKey,
    ...(data.newNextReviewDate !== undefined
      ? { nextReviewDate: data.newNextReviewDate }
      : {}),
    updatedAt: now,
  }
  await db
    .update(financeLoans)
    .set({
      currentInstallment: newInstallment,
      lastReviewedAt: data.reviewDayKey,
      ...(data.newNextReviewDate !== undefined
        ? { nextReviewDate: data.newNextReviewDate }
        : {}),
      updatedAt: now,
    } as unknown as typeof financeLoans.$inferInsert)
    .where(eq(financeLoans.convexId, resolvedLoanId))

  await enqueueWrite({
    operation: 'update',
    tableName: 'finance_loans',
    recordId: resolvedLoanId,
    payload: updatedLoan as unknown as Record<string, unknown>,
    deferPush: true,
  })

  // Patch the linked recurring's amount so future cron ticks use the new
  // installment. Graceful skip for loans without a linked recurring
  // (pre-Fix-25 rows) — the loan + rate period still update.
  if (loan.recurringId) {
    await recurringRepository.update(
      loan.recurringId,
      { amount: newInstallment },
      { deferPush: true },
    )
  }

  // Dismiss open `loan_rate_review` notifications for this loan.
  const openNotifications = await db
    .select()
    .from(financeNotifications)
    .where(and(
      eq(financeNotifications.loanId, resolvedLoanId),
      eq(financeNotifications.userId, data.userId),
    ))
    .all()
  for (const n of openNotifications) {
    if (n.kind === 'loan_rate_review' && !n.dismissedAt) {
      await loanNotificationRepository.dismiss(
        n.convexId ?? n.id,
        { deferPush: true },
      )
    }
  }

  // Flush the whole review in one deferred push batch.
  await getSyncEngine()?.push()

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
  balanceAdjustments: import('@/lib/types/finance').LoanBalanceAdjustment[];
};

// Number of installments a loan still owes, computed from the amortization
// schedule with amortization events applied in date order. REDUCIR PLAZO
// events shrink the effective term (via `applyAmortization`); a full payoff
// zeroes it. REDUCIR CUOTA events leave the term alone (the installment gets
// smaller, the count stays). The prorated first cuota is position 1 of
// `termMonths` in the schedule generator, so no +1 is added here.
function computeInstallmentsRemaining(args: {
  loan: Loan;
  tranches: readonly { startDate: string; rate: number }[];
  amortizationEvents: readonly LoanAmortizationEvent[];
  walkerStartingPrincipal: number;
  filteredExpectedLength: number;
}): number {
  const { loan, tranches, amortizationEvents, walkerStartingPrincipal, filteredExpectedLength } =
    args;

  let effPrincipal = walkerStartingPrincipal;
  let effTerm = loan.termMonths;
  const sorted = [...amortizationEvents].sort((a, b) => a.dayKey.localeCompare(b.dayKey));
  for (const ev of sorted) {
    if (ev.type === 'full') {
      effTerm = 0;
      break;
    }
    const rate = findActiveTranche(tranches, ev.dayKey)?.rate ?? loan.initialRate;
    if (ev.strategy === 'reduce_term') {
      const r = applyAmortization({
        principal: effPrincipal,
        annualRate: rate,
        termMonths: Math.max(1, Math.ceil(effTerm)),
        amortizationAmount: ev.amount,
        strategy: 'reduce_term',
      });
      effPrincipal = r.newPrincipal;
      effTerm = r.newTermMonths;
    } else {
      effPrincipal = Math.max(0, effPrincipal - ev.amount);
    }
  }

  const paidCount = loan.isImport ? (loan.installmentsAlreadyPaid ?? 0) : 0;
  return Math.ceil(effTerm - filteredExpectedLength - paidCount);
}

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
      balanceAdjustments: [],
    }
  }

  const loan = drizzleRowToLoan(loanRow)

  const [trancheRows, amortRows, notifRows, recurringRow, balanceAdjustments] = await Promise.all([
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
    loan.recurringId
      ? db
          .select()
          .from(financeRecurring)
          .where(
            or(
              eq(financeRecurring.convexId, loan.recurringId),
              eq(financeRecurring.loanId, loanId),
            ),
          )
          .get()
      : db
          .select()
          .from(financeRecurring)
          .where(eq(financeRecurring.loanId, loanId))
          .get(),
    loanBalanceAdjustmentRepository.listForLoan(loanId as LoanId),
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
    weekendRule: loan.weekendRule,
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

  const latestBalanceAdjustment = balanceAdjustments[0]
  const adjustedInterestBreakdown = latestBalanceAdjustment
    ? computeInterestBreakdown({
        loan: {
          id: loanId,
          principal: latestBalanceAdjustment.bankBalance,
          startDate: latestBalanceAdjustment.dayKey,
          paymentDay: loan.paymentDay,
          termMonths: loan.termMonths,
          // Treat the adjustment as the new opening balance. This prevents
          // the first payment after reconciliation from being treated as a
          // second prorated installment.
          firstInstallmentDayKey: latestBalanceAdjustment.dayKey,
        },
        startingPrincipal: latestBalanceAdjustment.bankBalance,
        tranches,
        amortizationEvents: [],
        executedPayments: filteredExpected.filter(
          (payment) => payment.dayKey > latestBalanceAdjustment.dayKey,
        ),
      })
    : null

  const feeTotal = amortizationEvents.reduce((sum, a) => {
    if (a.fee && typeof a.fee === 'object' && 'value' in a.fee) {
      return sum + (typeof a.fee.value === 'number' ? a.fee.value : 0)
    }
    return sum
  }, 0)

  const totalPaid =
    interestBreakdown.totalPrincipal + interestBreakdown.totalInterest + feeTotal

  const progress =
    loan.isImport && originalPrincipal > 0
      ? Math.min(1, Math.max(0, 1 - loan.remainingPrincipal / originalPrincipal))
      : originalPrincipal > 0
        ? Math.min(1, totalPaid / originalPrincipal)
        : 0

  const installmentsRemaining = Math.max(
    0,
    computeInstallmentsRemaining({
      loan,
      tranches,
      amortizationEvents,
      walkerStartingPrincipal,
      filteredExpectedLength: filteredExpected.length,
    }),
  )

  const currentTranche = findActiveTranche(tranches, today)

  return {
    loan,
    // Categories are owned by the linked recurring row on the server. Keep
    // the local loan field as a fallback for rows created before that link
    // existed, but prefer the recurring relationship on reload.
    categoryId: recurringRow?.categoryId ?? loan.categoryId,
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
     effectiveRemainingPrincipal:
       adjustedInterestBreakdown?.remainingPrincipal ?? interestBreakdown.remainingPrincipal,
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
    balanceAdjustments,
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

  // Batch-load amortization events so "total paid" can fold in principal-only
  // amortizations + fees, mirroring the loan detail view (otherwise a
  // REDUCIR PLAZO payment would be invisible in the list's "Pagado" column).
  const loanIds = rows.map((r) => r.convexId ?? String(r.id))
  const amortEvents = loanIds.length > 0
    ? await db
        .select()
        .from(financeLoanAmortizationEvents)
        .where(inArray(financeLoanAmortizationEvents.loanId, loanIds))
        .all()
    : []
  const amortByLoan = new Map<string, NonNullable<typeof amortEvents>>()
  for (const ev of amortEvents) {
    const list = amortByLoan.get(ev.loanId) ?? []
    list.push(ev)
    amortByLoan.set(ev.loanId, list)
  }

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
    weekendRule: loan.weekendRule,
    today,
  })

    const filteredExpected = loan.isImport && loan.importedAsOfDayKey
      ? expectedPayments.filter((p) => p.dayKey > loan.importedAsOfDayKey!)
      : expectedPayments

    // "Total pagado" = scheduled cuotas paid + principal-only amortizations +
    // fees (same semantics as the loan detail view). For a 0% TAE loan this
    // equals the amortized capital; with interest it adds the interest paid.
    const loanAmortEvents = amortByLoan.get(row.convexId ?? String(row.id)) ?? []
    const amortPrincipal = loanAmortEvents.reduce((s, a) => s + a.amount, 0)
    const feeTotal = loanAmortEvents.reduce((s, a) => {
      if (a.fee && typeof a.fee === 'object' && 'value' in a.fee) {
        return s + (typeof a.fee.value === 'number' ? a.fee.value : 0)
      }
      return s
    }, 0)
    const totalPaid =
      filteredExpected.reduce((s, p) => s + p.amount, 0) + amortPrincipal + feeTotal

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

// ── Effective balances (walker-derived, for portfolio / debt views) ──────
// The stored `finance_loans.remaining_principal` is a seeding anchor that is
// NOT decremented by recurring installments, so long-running loans display a
// frozen "full principal" debt. These helpers derive the true outstanding
// balance through the same amortization walker the detail view uses, so the
// dashboard debt total and per-loan cards agree with `LoanDetail`.

export type LoanEffectiveBalance = {
  loanId: string
  originalPrincipal: number
  totalPaid: number
  remainingPrincipal: number
  percentPaid: number
}

function computeLoanEffectiveBalance(args: {
  loan: Loan
  loanId: string
  tranches: readonly { startDate: string; rate: number }[]
  amortizationEvents: readonly LoanAmortizationEvent[]
  balanceAdjustments: readonly LoanBalanceAdjustment[]
}): Omit<LoanEffectiveBalance, 'loanId'> {
  const { loan, loanId, tranches, amortizationEvents, balanceAdjustments } = args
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
    weekendRule: loan.weekendRule,
    today,
  })

  const filteredExpected =
    loan.isImport && loan.importedAsOfDayKey
      ? expectedPayments.filter((p) => p.dayKey > loan.importedAsOfDayKey!)
      : expectedPayments

  const walkerStartingPrincipal = loan.isImport ? loan.remainingPrincipal : originalPrincipal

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
      type: a.type as 'partial' | 'full',
    })),
    executedPayments: filteredExpected,
  })

  const latestBalanceAdjustment = balanceAdjustments[0]
  const adjustedInterestBreakdown = latestBalanceAdjustment
    ? computeInterestBreakdown({
        loan: {
          id: loanId,
          principal: latestBalanceAdjustment.bankBalance,
          startDate: latestBalanceAdjustment.dayKey,
          paymentDay: loan.paymentDay,
          termMonths: loan.termMonths,
          firstInstallmentDayKey: latestBalanceAdjustment.dayKey,
        },
        startingPrincipal: latestBalanceAdjustment.bankBalance,
        tranches,
        amortizationEvents: [],
        executedPayments: filteredExpected.filter(
          (payment) => payment.dayKey > latestBalanceAdjustment.dayKey,
        ),
      })
    : null

  const feeTotal = amortizationEvents.reduce((sum, a) => {
    if (a.fee && typeof a.fee === 'object' && 'value' in a.fee) {
      return sum + (typeof a.fee.value === 'number' ? a.fee.value : 0)
    }
    return sum
  }, 0)

  const totalPaid =
    interestBreakdown.totalPrincipal + interestBreakdown.totalInterest + feeTotal

  const remainingPrincipal =
    adjustedInterestBreakdown?.remainingPrincipal ?? interestBreakdown.remainingPrincipal

  const percentPaid =
    loan.isImport && originalPrincipal > 0
      ? Math.min(1, Math.max(0, 1 - loan.remainingPrincipal / originalPrincipal))
      : originalPrincipal > 0
        ? Math.min(1, totalPaid / originalPrincipal)
        : 0

  return { originalPrincipal, totalPaid, remainingPrincipal, percentPaid }
}

async function getListEffectiveBalances(
  userId: string,
): Promise<Map<string, LoanEffectiveBalance>> {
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

  const result = new Map<string, LoanEffectiveBalance>()
  const loanIds = rows.map((r) => r.convexId ?? String(r.id))
  if (loanIds.length === 0) return result

  const [trancheRows, amortRows, adjRows] = await Promise.all([
    db
      .select()
      .from(financeLoanRatePeriods)
      .where(inArray(financeLoanRatePeriods.loanId, loanIds))
      .all(),
    db
      .select()
      .from(financeLoanAmortizationEvents)
      .where(inArray(financeLoanAmortizationEvents.loanId, loanIds))
      .all(),
    db
      .select()
      .from(financeLoanBalanceAdjustments)
      .where(inArray(financeLoanBalanceAdjustments.loanId, loanIds))
      .orderBy(desc(financeLoanBalanceAdjustments.dayKey), desc(financeLoanBalanceAdjustments.createdAt))
      .all(),
  ])

  const groupByLoanId = <T>(items: T[], key: (item: T) => string): Map<string, T[]> => {
    const map = new Map<string, T[]>()
    for (const item of items) {
      const list = map.get(key(item)) ?? []
      list.push(item)
      map.set(key(item), list)
    }
    return map
  }

  const tranchesByLoan = groupByLoanId(trancheRows, (t) => t.loanId)
  const amortByLoan = groupByLoanId(amortRows, (a) => a.loanId)
  const adjByLoan = groupByLoanId(adjRows, (a) => a.loanId)

  for (const row of rows) {
    const loan = drizzleRowToLoan(row)
    const loanId = row.convexId ?? String(row.id)
    const tranches = (tranchesByLoan.get(loanId) ?? [])
      .map((t) => ({ startDate: t.startDate, rate: t.rate }))
      .sort((a, b) => a.startDate.localeCompare(b.startDate))
    const amortizationEvents = (amortByLoan.get(loanId) ?? []).map(drizzleRowToAmortizationEvent)
    const balanceAdjustments: LoanBalanceAdjustment[] = (adjByLoan.get(loanId) ?? []).map((a) => ({
      id: a.id as LoanBalanceAdjustment['id'],
      userId: a.userId as LoanBalanceAdjustment['userId'],
      loanId: a.loanId as LoanBalanceAdjustment['loanId'],
      dayKey: a.dayKey,
      bankBalance: a.bankBalance,
      ...(a.reason ? { reason: a.reason } : {}),
      createdAt: a.createdAt,
      updatedAt: a.updatedAt,
    }))

    const balance = computeLoanEffectiveBalance({
      loan,
      loanId,
      tranches,
      amortizationEvents,
      balanceAdjustments,
    })
    result.set(loanId, { loanId, ...balance })
  }

  return result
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
  applyRateReview,
  listAmortizationEvents,
  createAmortizationEvent,
  getDetail,
  getStatusList,
  getYearProjection,
  listEffectiveBalances: getListEffectiveBalances,
}

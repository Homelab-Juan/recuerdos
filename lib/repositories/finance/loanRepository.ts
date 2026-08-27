import { eq, and, desc } from 'drizzle-orm'
import { getDb } from '@/lib/db/driver'
import {
  financeLoans,
  financeLoanRatePeriods,
  financeNotifications,
} from '@/lib/db/schema'
import type { Loan, LoanRatePeriod } from '@/lib/types/finance'
import type { WriteResult } from '@/lib/repositories/types'
import { generateId } from '@/lib/sync/idGenerator'
import { enqueueWrite } from '@/lib/sync/queue'
import { getSyncEngine } from '@/lib/sync/SyncEngine'
import { resolveFkField } from '@/lib/sync/syncIdMap'
import { recurringRepository } from '@/lib/repositories/finance/recurringRepository'
import { loanNotificationRepository } from '@/lib/repositories/finance/loanNotificationRepository'
import {
  ceilToCents,
  frenchInstallment,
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
import {
  listAmortizationEvents,
  createAmortizationEvent,
  getDetail,
  getStatusList,
  getYearProjection,
  getListEffectiveBalances,
} from './loanAmortization'

export {
  listAmortizationEvents,
  createAmortizationEvent,
  getDetail,
  getStatusList,
  getYearProjection,
  getListEffectiveBalances,
} from './loanAmortization'
export type { LoanEffectiveBalance, LoanStatusRow } from './loanAmortization'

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
  getListEffectiveBalances,
  listEffectiveBalances: getListEffectiveBalances,
}

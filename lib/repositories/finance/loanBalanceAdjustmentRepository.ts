import { and, desc, eq, lte } from 'drizzle-orm'

import { financeLoanBalanceAdjustments } from '@/lib/db/schema'
import { getDb } from '@/lib/db/driver'
import { generateId } from '@/lib/sync/idGenerator'
import { enqueueWrite } from '@/lib/sync/queue'
import { resolveFkField } from '@/lib/sync/syncIdMap'
import type { LoanBalanceAdjustment } from '@/lib/types/finance'
import type { LoanBalanceAdjustmentId, LoanId, UserId } from '@/lib/types/branded'
import type { WriteResult } from '@/lib/repositories/types'

export type CreateLoanBalanceAdjustment = {
  userId: UserId
  loanId: LoanId
  dayKey: string
  bankBalance: number
  reason?: string
}

function toAdjustment(row: typeof financeLoanBalanceAdjustments.$inferSelect): LoanBalanceAdjustment {
  return {
    id: (row.convexId ?? row.id) as LoanBalanceAdjustmentId,
    userId: row.userId as UserId,
    loanId: row.loanId as LoanId,
    dayKey: row.dayKey,
    bankBalance: row.bankBalance,
    ...(row.reason ? { reason: row.reason } : {}),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  }
}

async function listForLoan(loanId: LoanId): Promise<LoanBalanceAdjustment[]> {
  const db = await getDb()
  const rows = await db
    .select()
    .from(financeLoanBalanceAdjustments)
    .where(eq(financeLoanBalanceAdjustments.loanId, loanId))
    .orderBy(desc(financeLoanBalanceAdjustments.dayKey), desc(financeLoanBalanceAdjustments.createdAt))
    .all()
  return rows.map(toAdjustment)
}

async function create(data: CreateLoanBalanceAdjustment): Promise<WriteResult<LoanBalanceAdjustment>> {
  if (!Number.isFinite(data.bankBalance) || data.bankBalance < 0) {
    throw new Error('El saldo bancario no es válido')
  }

  const db = await getDb()
  const now = Date.now()
  const id = generateId()
  const loanId = (await resolveFkField('finance_loans', data.loanId)) ?? data.loanId

  await db.insert(financeLoanBalanceAdjustments).values({
    id,
    convexId: id,
    userId: data.userId,
    loanId,
    dayKey: data.dayKey,
    bankBalance: data.bankBalance,
    ...(data.reason?.trim() ? { reason: data.reason.trim() } : {}),
    createdAt: now,
    updatedAt: now,
  })

  const adjustment: LoanBalanceAdjustment = {
    id: id as LoanBalanceAdjustmentId,
    userId: data.userId,
    loanId: loanId as LoanId,
    dayKey: data.dayKey,
    bankBalance: data.bankBalance,
    ...(data.reason?.trim() ? { reason: data.reason.trim() } : {}),
    createdAt: now,
    updatedAt: now,
  }

  await enqueueWrite({
    operation: 'insert',
    tableName: 'finance_loan_balance_adjustments',
    recordId: id,
    payload: adjustment as unknown as Record<string, unknown>,
  })

  return { data: adjustment, queued: true }
}

async function latestForLoan(loanId: LoanId, dayKey?: string): Promise<LoanBalanceAdjustment | null> {
  const db = await getDb()
  const conditions = [eq(financeLoanBalanceAdjustments.loanId, loanId)]
  if (dayKey) conditions.push(lte(financeLoanBalanceAdjustments.dayKey, dayKey))
  const row = await db
    .select()
    .from(financeLoanBalanceAdjustments)
    .where(and(...conditions))
    .orderBy(desc(financeLoanBalanceAdjustments.dayKey), desc(financeLoanBalanceAdjustments.createdAt))
    .get()
  return row ? toAdjustment(row) : null
}

export const loanBalanceAdjustmentRepository = {
  listForLoan,
  create,
  latestForLoan,
}

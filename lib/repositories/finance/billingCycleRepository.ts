import { eq, and, or } from 'drizzle-orm'
import { getDb } from '@/lib/db/driver'
import { financeRecurring, financeAccounts } from '@/lib/db/schema'

export type OpenBillingCycleRow = {
  id: string
  creditAccountId: string
  accountName: string
  currency: string
  amount: number
  cycleStartDayKey: string
  cycleEndDayKey: string
  timezone: string | undefined
  closingTime: string | undefined
}

export type CycleBoundaryRow = {
  cycleId: string
  creditAccountId: string
  accountName: string
  cycleStartDayKey: string
  cycleEndDayKey: string
  cycleStatus: string
}

/** Returns open billing cycles for the user's credit accounts. */
async function listOpen(userId: string): Promise<OpenBillingCycleRow[]> {
  const db = await getDb()

  const rows = await db
    .select({
      id: financeRecurring.convexId,
      creditAccountId: financeRecurring.creditAccountId,
      amount: financeRecurring.amount,
      cycleStartDayKey: financeRecurring.cycleStartDayKey,
      cycleEndDayKey: financeRecurring.cycleEndDayKey,
      name: financeAccounts.name,
      currency: financeAccounts.currency,
      timezone: financeAccounts.timezone,
      closingTime: financeAccounts.closingTime,
    })
    .from(financeRecurring)
    .innerJoin(
      financeAccounts,
      eq(financeRecurring.creditAccountId, financeAccounts.convexId),
    )
    .where(
      and(
        eq(financeRecurring.userId, userId),
        eq(financeRecurring.kind, 'billing_cycle'),
        eq(financeRecurring.cycleStatus, 'open'),
        eq(financeAccounts.type, 'credit'),
      ),
    )

  return rows.map((row) => ({
    id: row.id ?? '',
    creditAccountId: row.creditAccountId ?? '',
    accountName: row.name,
    currency: row.currency,
    amount: row.amount,
    cycleStartDayKey: row.cycleStartDayKey ?? '',
    cycleEndDayKey: row.cycleEndDayKey ?? '',
    timezone: row.timezone ?? undefined,
    closingTime: row.closingTime ?? undefined,
  }))
}

/** Returns all billing cycles (any status) for the user's credit accounts. */
async function listBoundaries(userId: string): Promise<CycleBoundaryRow[]> {
  const db = await getDb()

  const rows = await db
    .select({
      cycleId: financeRecurring.convexId,
      creditAccountId: financeRecurring.creditAccountId,
      accountName: financeAccounts.name,
      cycleStartDayKey: financeRecurring.cycleStartDayKey,
      cycleEndDayKey: financeRecurring.cycleEndDayKey,
      cycleStatus: financeRecurring.cycleStatus,
    })
    .from(financeRecurring)
    .innerJoin(
      financeAccounts,
      eq(financeRecurring.creditAccountId, financeAccounts.convexId),
    )
    .where(
      and(
        eq(financeRecurring.userId, userId),
        eq(financeRecurring.kind, 'billing_cycle'),
        or(
          eq(financeRecurring.cycleStatus, 'open'),
          eq(financeRecurring.cycleStatus, 'pending_payment'),
          eq(financeRecurring.cycleStatus, 'closed'),
        ),
        eq(financeAccounts.type, 'credit'),
      ),
    )

  return rows
    .filter((r) => r.cycleId && r.cycleStartDayKey && r.cycleEndDayKey)
    .map((row) => ({
      cycleId: row.cycleId!,
      creditAccountId: row.creditAccountId ?? '',
      accountName: row.accountName,
      cycleStartDayKey: row.cycleStartDayKey!,
      cycleEndDayKey: row.cycleEndDayKey!,
      cycleStatus: row.cycleStatus ?? 'unknown',
    }))
}

export const billingCycleRepository = { listOpen, listBoundaries }

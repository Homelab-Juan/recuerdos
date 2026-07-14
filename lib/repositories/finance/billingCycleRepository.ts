import { eq, and } from 'drizzle-orm'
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
        eq(financeRecurring.isDeleted, false),
        eq(financeRecurring.kind, 'billing_cycle'),
        eq(financeRecurring.cycleStatus, 'open'),
        eq(financeAccounts.type, 'credit'),
        eq(financeAccounts.isDeleted, false),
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

export const billingCycleRepository = { listOpen }

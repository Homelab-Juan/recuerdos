import { eq, and, or, ne } from 'drizzle-orm'
import { getDb } from '@/lib/db/driver'
import { financeRecurring, financeAccounts, financeTransactions } from '@/lib/db/schema'
import { enqueueWrite } from '@/lib/sync/queue'

function addDays(dayKey: string, days: number): string {
  const [year, month, day] = dayKey.split('-').map(Number)
  const date = new Date(Date.UTC(year, month - 1, day))
  date.setUTCDate(date.getUTCDate() + days)
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}-${String(date.getUTCDate()).padStart(2, '0')}`
}

function isExpenseOrBalance(kind: string): boolean {
  return kind === 'expense' || kind === 'initial_balance'
}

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

  return (rows as unknown as Array<{
    id: string | null
    creditAccountId: string | null
    name: string
    currency: string
    amount: number
    cycleStartDayKey: string | null
    cycleEndDayKey: string | null
    timezone: string | null
    closingTime: string | null
  }>).map((row) => ({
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

  return (rows as unknown as Array<{
    cycleId: string | null
    creditAccountId: string | null
    accountName: string
    cycleStartDayKey: string | null
    cycleEndDayKey: string | null
    cycleStatus: string | null
  }>)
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

/**
 * Port of `convex/finance/cycleBoundaryShift.ts` `shiftCycleEndDay`. Owner-only
 * (no sharing fan-out). Validates the cycle locally (billing_cycle, open,
 * owned, required fields), shifts `cycleEndDayKey` by ±1 day, moves the
 * contiguous next open cycle's `cycleStartDayKey` to match, re-derives the
 * cycle `amount` from the boundary-day credit-card expense/initial-balance
 * transactions — the same `cycle.amount + sign * Σ tx.amount` arithmetic as
 * Phase 2b's `computeCycleAccumulationOps` branch (a) — and sets/clears
 * `cycleAttributionStatus` on the affected transactions.
 *
 * Each local table write is its own `enqueueWrite`: the cycle's own
 * end-day+amount patch, the next cycle's start-day patch, and a per-transaction
 * flag patch. The recurring update branch of sync `applyChanges` persists
 * whatever payload is sent raw (it does not recompute the amount), so the local
 * amount must be correct *before* enqueue.
 */
async function shiftCycleEndDay(
  userId: string,
  cycleId: string,
  deltaDays: 1 | -1,
): Promise<{ ok: true; newEndDayKey: string }> {
  const db = await getDb()

  const cycle = await db
    .select()
    .from(financeRecurring)
    .where(eq(financeRecurring.convexId, cycleId))
    .get()

  if (!cycle) throw new Error('Cycle not found')
  if (cycle.kind !== 'billing_cycle') throw new Error('Not a billing cycle')
  if (cycle.cycleStatus !== 'open') throw new Error('Only open cycles can be shifted')
  if (!cycle.cycleEndDayKey || !cycle.cycleStartDayKey || !cycle.timezone)
    throw new Error('Cycle missing required fields')
  if (cycle.userId !== userId) throw new Error('Not authorized')

  const oldEndDayKey = cycle.cycleEndDayKey
  const newEndDayKey = addDays(oldEndDayKey, deltaDays)
  const isForward = deltaDays === 1

  if (newEndDayKey <= cycle.cycleStartDayKey) {
    throw new Error('Shift would invert cycle range')
  }

  const now = Date.now()

  // Adjust the contiguous next open cycle's start if it begins at our old end.
  if (cycle.creditAccountId) {
    const nextCycle = await db
      .select()
      .from(financeRecurring)
      .where(
        and(
          eq(financeRecurring.creditAccountId, cycle.creditAccountId),
          eq(financeRecurring.cycleStatus, 'open'),
          ne(financeRecurring.convexId, cycleId),
          eq(financeRecurring.cycleStartDayKey, oldEndDayKey),
        ),
      )
      .get()

    if (nextCycle && nextCycle.convexId) {
      await db
        .update(financeRecurring)
        .set({ cycleStartDayKey: newEndDayKey, updatedAt: now })
        .where(eq(financeRecurring.convexId, nextCycle.convexId))
      await enqueueWrite({
        operation: 'update',
        tableName: 'finance_recurring',
        recordId: nextCycle.convexId,
        payload: { cycleStartDayKey: newEndDayKey },
      })
    }
  }

  // Find credit-card expense/initial-balance transactions on the affected day.
  const shiftDayKey = isForward ? oldEndDayKey : addDays(oldEndDayKey, -1)

  const affectedTxs = cycle.creditAccountId
    ? await db
        .select()
        .from(financeTransactions)
        .where(
          and(
            eq(financeTransactions.accountId, cycle.creditAccountId),
            eq(financeTransactions.dayKey, shiftDayKey),
          ),
        )
        .all()
    : []

  const cycleAmountDelta = affectedTxs
    .filter((tx) => isExpenseOrBalance(tx.kind))
    .reduce((sum, tx) => sum + tx.amount, 0)

  const newAmount = cycle.amount + (isForward ? cycleAmountDelta : -cycleAmountDelta)

  await db
    .update(financeRecurring)
    .set({ cycleEndDayKey: newEndDayKey, amount: newAmount, updatedAt: now })
    .where(eq(financeRecurring.convexId, cycleId))

  await enqueueWrite({
    operation: 'update',
    tableName: 'finance_recurring',
    recordId: cycle.convexId ?? cycleId,
    payload: { cycleEndDayKey: newEndDayKey, amount: newAmount },
  })

  // Clear unattributed flags on transactions entering the cycle (forward)
  // or set them on transactions leaving the cycle (backward).
  for (const tx of affectedTxs) {
    if (!isExpenseOrBalance(tx.kind)) continue
    const txId = tx.convexId ?? String(tx.id)
    const shouldClear = isForward && tx.cycleAttributionStatus === 'unattributed'
    const shouldSet = !isForward && !tx.cycleAttributionStatus
    if (!shouldClear && !shouldSet) continue
    const flagValue = shouldSet ? 'unattributed' : null
    await db
      .update(financeTransactions)
      .set({ cycleAttributionStatus: flagValue, updatedAt: now })
      .where(eq(financeTransactions.convexId, txId))
    await enqueueWrite({
      operation: 'update',
      tableName: 'finance_transactions',
      recordId: txId,
      payload: { cycleAttributionStatus: flagValue },
    })
  }

  return { ok: true as const, newEndDayKey }
}

export const billingCycleRepository = { listOpen, listBoundaries, shiftCycleEndDay }

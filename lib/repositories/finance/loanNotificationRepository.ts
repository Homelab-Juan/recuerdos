import { eq, and, desc } from 'drizzle-orm'
import { getDb } from '@/lib/db/driver'
import { financeNotifications } from '@/lib/db/schema'
import type { LoanNotification } from '@/lib/types/finance'
import type { WriteResult } from '@/lib/repositories/types'
import { enqueueWrite } from '@/lib/sync/queue'

function drizzleRowToNotification(row: typeof financeNotifications.$inferSelect): LoanNotification {
  return {
    id: row.id as LoanNotification['id'],
    userId: row.userId as LoanNotification['userId'],
    kind: row.kind as LoanNotification['kind'],
    loanId: row.loanId as LoanNotification['loanId'],
    dayKey: row.dayKey,
    createdAt: row.createdAt,
    ...(row.readAt != null ? { readAt: row.readAt } : {}),
    ...(row.dismissedAt != null ? { dismissedAt: row.dismissedAt } : {}),
  }
}

async function listNotifications(userId: string, includeDismissed?: boolean): Promise<LoanNotification[]> {
  const db = await getDb()
  const rows = await db
    .select()
    .from(financeNotifications)
    .where(eq(financeNotifications.userId, userId))
    .orderBy(desc(financeNotifications.createdAt))

  const filtered = includeDismissed ? rows : rows.filter((r) => !r.dismissedAt)
  return filtered.map(drizzleRowToNotification)
}

async function listByLoan(loanId: string, userId: string): Promise<LoanNotification[]> {
  const db = await getDb()
  const rows = await db
    .select()
    .from(financeNotifications)
    .where(
      and(
        eq(financeNotifications.loanId, loanId),
        eq(financeNotifications.userId, userId),
      ),
    )
    .orderBy(desc(financeNotifications.createdAt))

  return rows.map(drizzleRowToNotification)
}

async function dismiss(
  notificationId: string,
  opts?: { deferPush?: boolean },
): Promise<WriteResult<LoanNotification>> {
  const db = await getDb()
  const now = Date.now()

  const existing = await db
    .select()
    .from(financeNotifications)
    .where(eq(financeNotifications.convexId, notificationId))
    .get()

  if (!existing) {
    throw new Error(`Notification not found: ${notificationId}`)
  }

  await db
    .update(financeNotifications)
    .set({ dismissedAt: now })
    .where(eq(financeNotifications.convexId, notificationId))

  await enqueueWrite({
    operation: 'update',
    tableName: 'finance_notifications',
    recordId: existing.convexId ?? existing.id,
    payload: { dismissedAt: now },
    ...(opts?.deferPush ? { deferPush: true } : {}),
  })

  return {
    data: drizzleRowToNotification({ ...existing, dismissedAt: now }),
    queued: true,
  }
}

async function deleteNotification(
  notificationId: string,
  opts?: { deferPush?: boolean },
): Promise<WriteResult<LoanNotification>> {
  const db = await getDb()

  const existing = await db
    .select()
    .from(financeNotifications)
    .where(eq(financeNotifications.convexId, notificationId))
    .get()

  if (!existing) {
    throw new Error(`Notification not found: ${notificationId}`)
  }

  const previous = drizzleRowToNotification(existing)

  await db
    .delete(financeNotifications)
    .where(eq(financeNotifications.convexId, notificationId))

  await enqueueWrite({
    operation: 'delete',
    tableName: 'finance_notifications',
    recordId: existing.convexId ?? existing.id,
    payload: { id: existing.convexId ?? existing.id },
    ...(opts?.deferPush ? { deferPush: true } : {}),
  })

  return { data: previous, queued: true }
}

export const loanNotificationRepository = {
  listNotifications,
  listByLoan,
  dismiss,
  delete: deleteNotification,
}

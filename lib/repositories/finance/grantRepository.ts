import { eq, and } from 'drizzle-orm'
import { getDb } from '@/lib/db/driver'
import { shareGrants } from '@/lib/db/schema'

export type FinanceGrantListItem = {
  grantId: string
  ownerId: string
  granteeId: string
  resourceType: string
  resourceId: string
  createdAt: number
}

function toGrantListItem(row: typeof shareGrants.$inferSelect): FinanceGrantListItem {
  return {
    grantId: row.convexId ?? String(row.id),
    ownerId: row.ownerId,
    granteeId: row.granteeId,
    resourceType: row.resourceType,
    resourceId: row.resourceId,
    createdAt: row.createdAt,
  }
}

/** Grants on a specific resource (who it's shared with). */
async function listGrantsForEntity(
  resourceType: string,
  resourceId: string,
): Promise<FinanceGrantListItem[]> {
  const db = await getDb()
  const rows = await db
    .select()
    .from(shareGrants)
    .where(
      and(
        eq(shareGrants.resourceType, resourceType),
        eq(shareGrants.resourceId, resourceId),
      ),
    )

  return rows.map(toGrantListItem)
}

/** All grants issued by the given user (any domain). */
async function listMyGrants(userId: string): Promise<FinanceGrantListItem[]> {
  const db = await getDb()
  const rows = await db
    .select()
    .from(shareGrants)
    .where(eq(shareGrants.ownerId, userId))

  return rows.map(toGrantListItem)
}

/** All grants where the given user is the grantee (receives access). */
async function listByGrantee(
  userId: string,
  domain?: string,
): Promise<FinanceGrantListItem[]> {
  const db = await getDb()
  const conditions = [eq(shareGrants.granteeId, userId)]
  if (domain) {
    conditions.push(eq(shareGrants.domain, domain))
  }
  const rows = await db
    .select()
    .from(shareGrants)
    .where(and(...conditions))

  return rows.map(toGrantListItem)
}

export const grantRepository = { listGrantsForEntity, listMyGrants, listByGrantee }

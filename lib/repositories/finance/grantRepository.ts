import { eq, and } from 'drizzle-orm'
import { getDb } from '@/lib/db/driver'
import { shareGrants } from '@/lib/db/schema'
import type { WriteResult } from '@/lib/repositories/types'
import { generateId } from '@/lib/sync/idGenerator'
import { enqueueWrite } from '@/lib/sync/queue'

export type FinanceGrantListItem = {
  grantId: string
  ownerId: string
  granteeId: string
  domain: string
  resourceType: string
  resourceId: string
  createdAt: number
}

function toGrantListItem(row: typeof shareGrants.$inferSelect): FinanceGrantListItem {
  return {
    grantId: row.convexId ?? String(row.id),
    ownerId: row.ownerId,
    granteeId: row.granteeId,
    domain: row.domain,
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

async function createGrant(params: {
  ownerId: string
  granteeId: string
  domain: string
  resourceType: string
  resourceId: string
}): Promise<WriteResult<FinanceGrantListItem>> {
  const db = await getDb()
  const now = Date.now()
  const recordId = generateId()

  await db.insert(shareGrants).values({
    convexId: recordId,
    ownerId: params.ownerId,
    granteeId: params.granteeId,
    domain: params.domain,
    resourceType: params.resourceType,
    resourceId: params.resourceId,
    createdAt: now,
    updatedAt: now,
  })

  const grant: FinanceGrantListItem = {
    grantId: recordId,
    ownerId: params.ownerId,
    granteeId: params.granteeId,
    domain: params.domain,
    resourceType: params.resourceType,
    resourceId: params.resourceId,
    createdAt: now,
  }

  await enqueueWrite({
    operation: 'insert',
    tableName: 'share_grants',
    recordId,
    payload: {
      ownerId: params.ownerId,
      granteeId: params.granteeId,
      domain: params.domain,
      resourceType: params.resourceType,
      resourceId: params.resourceId,
      createdAt: now,
    },
  })

  return { data: grant, queued: true }
}

async function revokeGrant(grantId: string): Promise<WriteResult<void>> {
  const db = await getDb()

  const existing = await db
    .select()
    .from(shareGrants)
    .where(eq(shareGrants.convexId, grantId))
    .get()

  if (!existing) {
    throw new Error(`Grant not found: ${grantId}`)
  }

  await db
    .delete(shareGrants)
    .where(eq(shareGrants.convexId, grantId))

  await enqueueWrite({
    operation: 'delete',
    tableName: 'share_grants',
    recordId: grantId,
    payload: { id: grantId },
  })

  return { data: undefined, queued: true }
}

export async function getVisibleAccountIds(userId: string): Promise<string[]> {
  const db = await getDb()
  const grants = await db
    .select()
    .from(shareGrants)
    .where(
      and(
        eq(shareGrants.granteeId, userId),
        eq(shareGrants.resourceType, 'account'),
      ),
    )
  return grants.map(g => g.resourceId).filter(Boolean)
}

export async function getVisibleCategoryIds(userId: string): Promise<string[]> {
  const db = await getDb()
  const grants = await db
    .select()
    .from(shareGrants)
    .where(
      and(
        eq(shareGrants.granteeId, userId),
        eq(shareGrants.resourceType, 'category'),
      ),
    )
  return grants.map(g => g.resourceId).filter(Boolean)
}

export async function getVisibleStoreIds(userId: string): Promise<string[]> {
  const db = await getDb()
  const grants = await db
    .select()
    .from(shareGrants)
    .where(
      and(
        eq(shareGrants.granteeId, userId),
        eq(shareGrants.resourceType, 'store'),
      ),
    )
  return grants.map(g => g.resourceId).filter(Boolean)
}

export async function getVisibleBudgetIds(userId: string): Promise<string[]> {
  const db = await getDb()
  const grants = await db
    .select()
    .from(shareGrants)
    .where(
      and(
        eq(shareGrants.granteeId, userId),
        eq(shareGrants.resourceType, 'budget'),
      ),
    )
  return grants.map(g => g.resourceId).filter(Boolean)
}

export const grantRepository = { listGrantsForEntity, listMyGrants, listByGrantee, createGrant, revokeGrant }

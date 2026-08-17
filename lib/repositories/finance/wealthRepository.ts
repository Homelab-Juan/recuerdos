import { and, eq } from 'drizzle-orm'
import { getDb } from '@/lib/db/driver'
import { financeInvestmentAssets, financeInvestmentGroups, financeWealthAllocations } from '@/lib/db/schema'
import type { InvestmentAsset, InvestmentGroup, WealthAllocationLine } from '@/lib/types/wealth'
import type { InvestmentAssetId, InvestmentGroupId } from '@/lib/types/branded'
import { generateId } from '@/lib/sync/idGenerator'
import { enqueueWrite } from '@/lib/sync/queue'
import type { WriteResult } from '@/lib/repositories/types'

type AssetInput = Omit<InvestmentAsset, 'id' | 'createdAt' | 'updatedAt'>
type GroupInput = Omit<InvestmentGroup, 'id' | 'createdAt' | 'updatedAt'>

export const wealthRepository = {
  async createGroup(data: GroupInput): Promise<WriteResult<InvestmentGroup>> {
    const db = await getDb(); const id = generateId(); const now = Date.now()
    const group: InvestmentGroup = { ...data, id: id as InvestmentGroupId, createdAt: now, updatedAt: now }
    await db.insert(financeInvestmentGroups).values({ ...group, convexId: id })
    await enqueueWrite({ operation: 'insert', tableName: 'finance_investment_groups', recordId: id, payload: group })
    return { data: group, queued: true }
  },
  async listGroups(userId: string): Promise<InvestmentGroup[]> {
    const db: any = await getDb()
    const rows = await db.select().from(financeInvestmentGroups).where(eq(financeInvestmentGroups.userId, userId))
    return rows.map((row) => ({ ...row, id: row.id as InvestmentGroupId, parentGroupId: row.parentGroupId as InvestmentGroup['parentGroupId'] ?? undefined }))
  },
  async createAsset(data: AssetInput): Promise<WriteResult<InvestmentAsset>> {
    const db = await getDb(); const id = generateId(); const now = Date.now()
    const asset: InvestmentAsset = { ...data, id: id as InvestmentAssetId, createdAt: now, updatedAt: now }
    await db.insert(financeInvestmentAssets).values({ ...asset, convexId: id })
    await enqueueWrite({ operation: 'insert', tableName: 'finance_investment_assets', recordId: id, payload: asset })
    return { data: asset, queued: true }
  },
  async listAssets(userId: string): Promise<InvestmentAsset[]> {
    const db = await getDb()
    const rows = await db.select().from(financeInvestmentAssets).where(eq(financeInvestmentAssets.userId, userId))
    return rows.map((row) => ({ ...row, id: row.id as InvestmentAssetId, symbol: row.symbol ?? undefined, provider: row.provider ?? undefined, parentGroupId: row.parentGroupId as InvestmentAsset['parentGroupId'] ?? undefined, assetType: row.assetType as InvestmentAsset['assetType'] }))
  },
  async replaceAllocations(userId: string, transactionId: string, lines: WealthAllocationLine[]): Promise<void> {
    const db: any = await getDb()
    const oldRows = await db.select({ id: financeWealthAllocations.id }).from(financeWealthAllocations).where(and(eq(financeWealthAllocations.userId, userId), eq(financeWealthAllocations.transactionId, transactionId)))
    await db.delete(financeWealthAllocations).where(and(eq(financeWealthAllocations.userId, userId), eq(financeWealthAllocations.transactionId, transactionId)))
    for (const oldRow of oldRows) await enqueueWrite({ operation: 'delete', tableName: 'finance_wealth_allocations', recordId: oldRow.id, payload: { id: oldRow.id } })
    for (const line of lines) {
      const id = generateId(); const now = Date.now()
      const row = { id, userId, transactionId, pillar: line.pillar, purpose: line.purpose, amount: line.amount, goalId: line.goalId ?? null, assetId: line.assetId ?? null, order: line.order, createdAt: now, updatedAt: now }
      await db.insert(financeWealthAllocations).values({ ...row, convexId: id })
      await enqueueWrite({ operation: 'insert', tableName: 'finance_wealth_allocations', recordId: id, payload: row })
    }
  },
  async listAllocations(userId: string, transactionId: string): Promise<WealthAllocationLine[]> {
    const db = await getDb()
    const rows = await db.select().from(financeWealthAllocations).where(and(eq(financeWealthAllocations.userId, userId), eq(financeWealthAllocations.transactionId, transactionId)))
    return rows.map((row) => ({ id: row.id, pillar: row.pillar as WealthAllocationLine['pillar'], purpose: row.purpose as WealthAllocationLine['purpose'], amount: row.amount, ...(row.goalId ? { goalId: row.goalId } : {}), ...(row.assetId ? { assetId: row.assetId } : {}), order: row.order }))
  },
}

import { and, eq, inArray, isNull, or } from 'drizzle-orm'
import { getDb } from '@/lib/db/driver'
import { financeInvestmentAssets, financeInvestmentGroups, financeWealthAllocations, financeTransactions } from '@/lib/db/schema'
import type { InvestmentAsset, InvestmentGroup, WealthAllocationLine } from '@/lib/types/wealth'
import type { InvestmentAssetId, InvestmentGroupId } from '@/lib/types/branded'
import { generateId } from '@/lib/sync/idGenerator'
import { enqueueWrite } from '@/lib/sync/queue'
import { resolveFkField } from '@/lib/sync/syncIdMap'
import type { WriteResult } from '@/lib/repositories/types'

type AssetInput = Omit<InvestmentAsset, 'id' | 'createdAt' | 'updatedAt'>
type GroupInput = Omit<InvestmentGroup, 'id' | 'createdAt' | 'updatedAt'>

async function getGroup(id: string): Promise<InvestmentGroup | null> {
  const db = await getDb()
  const row = await db.select().from(financeInvestmentGroups).where(eq(financeInvestmentGroups.convexId, id)).get()
  return row ? { ...row, id: row.id as InvestmentGroupId, parentGroupId: row.parentGroupId as InvestmentGroup['parentGroupId'] ?? undefined } : null
}

async function assertValidParent(id: string | undefined, movingId?: string): Promise<void> {
  if (!id) return
  const seen = new Set<string>()
  let current: string | undefined = id
  while (current) {
    if (current === movingId || seen.has(current)) throw new Error('Investment group hierarchy contains a cycle')
    seen.add(current)
    current = (await getGroup(current))?.parentGroupId as string | undefined
  }
}

export const wealthRepository = {
  async getGoalReservedByAccount(userId: string): Promise<Map<string, number>> {
    const db: any = await getDb()
    const [transactionRows, allocationRows] = await Promise.all([
      db.select().from(financeTransactions).where(eq(financeTransactions.userId, userId)),
      db.select().from(financeWealthAllocations).where(and(eq(financeWealthAllocations.userId, userId), eq(financeWealthAllocations.purpose, 'goal'))),
    ])
    const transactionsById = new Map<string, any>()
    for (const transaction of transactionRows) {
      transactionsById.set(String(transaction.id), transaction)
      if (transaction.convexId) transactionsById.set(String(transaction.convexId), transaction)
    }
    const reserved = new Map<string, number>()
    for (const allocation of allocationRows) {
      const row = transactionsById.get(String(allocation.transactionId))
      if (!row) continue
      // Expense transactions already reduce the source account balance. Only
      // incoming/transfer allocations need to be reserved on top of it.
      if (row.kind === 'expense' || allocation.amount <= 0) continue
      const accountId = row.kind === 'transfer' ? row.toAccountId : row.accountId
      if (!accountId) continue
      reserved.set(accountId, (reserved.get(accountId) ?? 0) + allocation.amount)
    }
    return reserved
  },
  async createGroup(data: GroupInput): Promise<WriteResult<InvestmentGroup>> {
    const db = await getDb(); const id = generateId(); const now = Date.now()
    await assertValidParent(data.parentGroupId)
    const parentGroupId = await resolveFkField('finance_investment_groups', data.parentGroupId)
    const group: InvestmentGroup = { ...data, parentGroupId: parentGroupId as InvestmentGroup['parentGroupId'] ?? undefined, id: id as InvestmentGroupId, createdAt: now, updatedAt: now }
    await db.insert(financeInvestmentGroups).values({ ...group, convexId: id })
    await enqueueWrite({ operation: 'insert', tableName: 'finance_investment_groups', recordId: id, payload: group })
    return { data: group, queued: true }
  },
  async listGroups(userId: string): Promise<InvestmentGroup[]> {
    const db: any = await getDb()
    const rows = await db.select().from(financeInvestmentGroups).where(eq(financeInvestmentGroups.userId, userId))
    return rows.map((row) => ({ ...row, id: row.id as InvestmentGroupId, parentGroupId: row.parentGroupId as InvestmentGroup['parentGroupId'] ?? undefined }))
  },
  async updateGroup(id: InvestmentGroupId, patch: Partial<Omit<InvestmentGroup, 'id' | 'userId' | 'createdAt' | 'updatedAt'>>): Promise<WriteResult<InvestmentGroup>> {
    const db: any = await getDb(); const existing = await getGroup(id)
    if (!existing) throw new Error(`Investment group not found: ${id}`)
    if (patch.parentGroupId !== undefined) await assertValidParent(patch.parentGroupId, id)
    const parentGroupId = patch.parentGroupId !== undefined ? await resolveFkField('finance_investment_groups', patch.parentGroupId) : existing.parentGroupId
    const updated: InvestmentGroup = { ...existing, ...patch, parentGroupId: parentGroupId as InvestmentGroup['parentGroupId'] ?? undefined, updatedAt: Date.now() }
    await db.update(financeInvestmentGroups).set({ name: updated.name, parentGroupId: updated.parentGroupId ?? null, isActive: updated.isActive, updatedAt: updated.updatedAt }).where(eq(financeInvestmentGroups.convexId, id))
    await enqueueWrite({ operation: 'update', tableName: 'finance_investment_groups', recordId: id, payload: updated })
    return { data: updated, queued: true }
  },
  async deleteGroup(id: InvestmentGroupId): Promise<WriteResult<InvestmentGroup>> {
    const db: any = await getDb(); const existing = await getGroup(id)
    if (!existing) throw new Error(`Investment group not found: ${id}`)
    const children = await db.select({ id: financeInvestmentGroups.id }).from(financeInvestmentGroups).where(eq(financeInvestmentGroups.parentGroupId, String(id)))
    const assets = await db.select({ id: financeInvestmentAssets.id }).from(financeInvestmentAssets).where(eq(financeInvestmentAssets.parentGroupId, String(id)))
    if (children.length > 0 || assets.length > 0) throw new Error('Investment group is not empty')
    await db.delete(financeInvestmentGroups).where(eq(financeInvestmentGroups.convexId, id))
    await enqueueWrite({ operation: 'delete', tableName: 'finance_investment_groups', recordId: id, payload: { id } })
    return { data: existing, queued: true }
  },
  async createAsset(data: AssetInput): Promise<WriteResult<InvestmentAsset>> {
    const db = await getDb(); const id = generateId(); const now = Date.now()
    const parentGroupId = await resolveFkField('finance_investment_groups', data.parentGroupId)
    const asset: InvestmentAsset = { ...data, parentGroupId: parentGroupId as InvestmentAsset['parentGroupId'] ?? undefined, id: id as InvestmentAssetId, createdAt: now, updatedAt: now }
    await db.insert(financeInvestmentAssets).values({ ...asset, convexId: id })
    await enqueueWrite({ operation: 'insert', tableName: 'finance_investment_assets', recordId: id, payload: asset })
    return { data: asset, queued: true }
  },
  async listAssets(userId: string): Promise<InvestmentAsset[]> {
    const db = await getDb()
    const rows = await db.select().from(financeInvestmentAssets).where(eq(financeInvestmentAssets.userId, userId))
    return rows.map((row) => ({ ...row, id: row.id as InvestmentAssetId, symbol: row.symbol ?? undefined, provider: row.provider ?? undefined, parentGroupId: row.parentGroupId as InvestmentAsset['parentGroupId'] ?? undefined, assetType: row.assetType as InvestmentAsset['assetType'] }))
  },
  async updateAsset(id: InvestmentAssetId, patch: Partial<Omit<InvestmentAsset, 'id' | 'userId' | 'createdAt' | 'updatedAt'>>): Promise<WriteResult<InvestmentAsset>> {
    const db = await getDb()
    // Match the stable local id as well as convexId: text-PK wealth rows
    // keep the client UUID in `id` forever while push write-back rewrites
    // `convex_id` to the server _id, and list callers hold the stable id.
    const byStableId = or(eq(financeInvestmentAssets.id, id), eq(financeInvestmentAssets.convexId, id))
    const row = await db.select().from(financeInvestmentAssets).where(byStableId).get()
    if (!row) throw new Error(`Investment asset not found: ${id}`)
    if (patch.parentGroupId !== undefined) await assertValidParent(patch.parentGroupId)
    const existing: InvestmentAsset = { ...row, id: row.id as InvestmentAssetId, assetType: row.assetType as InvestmentAsset['assetType'], symbol: row.symbol ?? undefined, provider: row.provider ?? undefined, parentGroupId: row.parentGroupId as InvestmentAsset['parentGroupId'] ?? undefined }
    const parentGroupId = patch.parentGroupId !== undefined ? await resolveFkField('finance_investment_groups', patch.parentGroupId) : existing.parentGroupId
    const updated = { ...existing, ...patch, parentGroupId: parentGroupId as InvestmentAsset['parentGroupId'] ?? undefined, updatedAt: Date.now() }
    await db.update(financeInvestmentAssets).set({ name: updated.name, assetType: updated.assetType, symbol: updated.symbol ?? null, provider: updated.provider ?? null, parentGroupId: updated.parentGroupId ?? null, isActive: updated.isActive, updatedAt: updated.updatedAt }).where(byStableId)
    await enqueueWrite({ operation: 'update', tableName: 'finance_investment_assets', recordId: id, payload: updated })
    return { data: updated, queued: true }
  },
  async deleteAsset(id: InvestmentAssetId): Promise<WriteResult<InvestmentAsset>> {
    const db = await getDb()
    const byStableId = or(eq(financeInvestmentAssets.id, id), eq(financeInvestmentAssets.convexId, id))
    const row = await db.select().from(financeInvestmentAssets).where(byStableId).get()
    if (!row) throw new Error(`Investment asset not found: ${id}`)
    const existing: InvestmentAsset = { ...row, id: row.id as InvestmentAssetId, assetType: row.assetType as InvestmentAsset['assetType'], symbol: row.symbol ?? undefined, provider: row.provider ?? undefined, parentGroupId: row.parentGroupId as InvestmentAsset['parentGroupId'] ?? undefined }
    await db.delete(financeInvestmentAssets).where(byStableId)
    await enqueueWrite({ operation: 'delete', tableName: 'finance_investment_assets', recordId: id, payload: { id } })
    return { data: existing, queued: true }
  },
  async replaceAllocations(userId: string, transactionId: string, lines: WealthAllocationLine[]): Promise<void> {
    const db: any = await getDb()
    const resolvedTransactionId = (await resolveFkField('finance_transactions', transactionId)) ?? transactionId
    const oldRows = await db.select({ id: financeWealthAllocations.id }).from(financeWealthAllocations).where(and(eq(financeWealthAllocations.userId, userId), eq(financeWealthAllocations.transactionId, resolvedTransactionId)))
    const existingLines = await this.listAllocations(userId, resolvedTransactionId)
    const normalizedLines = lines.map((line) => ({ pillar: line.pillar, purpose: line.purpose, amount: line.amount, goalId: line.goalId, assetId: line.assetId, reserveId: line.reserveId, recurringId: line.recurringId, order: line.order }))
    const normalizedExisting = existingLines.map((line) => ({ pillar: line.pillar, purpose: line.purpose, amount: line.amount, goalId: line.goalId, assetId: line.assetId, reserveId: line.reserveId, recurringId: line.recurringId, order: line.order }))
    if (JSON.stringify(normalizedLines) === JSON.stringify(normalizedExisting)) return
    await db.delete(financeWealthAllocations).where(and(eq(financeWealthAllocations.userId, userId), eq(financeWealthAllocations.transactionId, resolvedTransactionId)))
    for (const oldRow of oldRows) await enqueueWrite({ operation: 'delete', tableName: 'finance_wealth_allocations', recordId: oldRow.id, payload: { id: oldRow.id } })
    for (const line of lines) {
      const id = generateId(); const now = Date.now()
      const [goalId, assetId, reserveId, recurringId] = await Promise.all([resolveFkField('finance_goals', line.goalId), resolveFkField('finance_investment_assets', line.assetId), resolveFkField('finance_emergency_funds', line.reserveId), resolveFkField('finance_recurring', line.recurringId)])
      const row = { id, userId, transactionId: resolvedTransactionId, pillar: line.pillar, purpose: line.purpose, amount: line.amount, goalId: goalId ?? null, assetId: assetId ?? null, reserveId: reserveId ?? null, recurringId: recurringId ?? null, order: line.order, createdAt: now, updatedAt: now }
      await db.insert(financeWealthAllocations).values({ ...row, convexId: id })
      await enqueueWrite({ operation: 'insert', tableName: 'finance_wealth_allocations', recordId: id, payload: row })
    }
  },
  async listAllocations(userId: string, transactionId: string): Promise<WealthAllocationLine[]> {
    const db = await getDb()
    const rows = await db.select().from(financeWealthAllocations).where(and(eq(financeWealthAllocations.userId, userId), eq(financeWealthAllocations.transactionId, transactionId)))
    return rows.map((row) => ({ id: row.id, pillar: row.pillar as WealthAllocationLine['pillar'], purpose: row.purpose as WealthAllocationLine['purpose'], amount: row.amount, ...(row.goalId ? { goalId: row.goalId } : {}), ...(row.assetId ? { assetId: row.assetId } : {}), ...(row.reserveId ? { reserveId: row.reserveId } : {}), ...(row.recurringId ? { recurringId: row.recurringId } : {}), order: row.order }))
  },
  async listAllocationsForTransactions(userId: string, transactionIds: string[]): Promise<Map<string, WealthAllocationLine[]>> {
    const result = new Map<string, WealthAllocationLine[]>()
    if (transactionIds.length === 0) return result
    const db = await getDb()
    const rows = await db.select().from(financeWealthAllocations).where(and(eq(financeWealthAllocations.userId, userId), inArray(financeWealthAllocations.transactionId, transactionIds)))
    for (const row of rows) {
      const lines = result.get(row.transactionId) ?? []
      lines.push({ id: row.id, pillar: row.pillar as WealthAllocationLine['pillar'], purpose: row.purpose as WealthAllocationLine['purpose'], amount: row.amount, ...(row.goalId ? { goalId: row.goalId } : {}), ...(row.assetId ? { assetId: row.assetId } : {}), ...(row.reserveId ? { reserveId: row.reserveId } : {}), ...(row.recurringId ? { recurringId: row.recurringId } : {}), order: row.order })
      result.set(row.transactionId, lines)
    }
    return result
  },
  async listReserveLedgerLines(userId: string, reserveIds: string[]): Promise<WealthAllocationLine[]> {
    if (reserveIds.length === 0) return []
    const db = await getDb()
    const rows = await db.select().from(financeWealthAllocations).where(and(
      eq(financeWealthAllocations.userId, userId),
      inArray(financeWealthAllocations.purpose, ['emergency_fund', 'reserve_withdrawal', 'provisioning_drawdown']),
      or(inArray(financeWealthAllocations.reserveId, reserveIds), and(isNull(financeWealthAllocations.reserveId), eq(financeWealthAllocations.purpose, 'emergency_fund'))),
    ))
    return rows.map((row) => ({ id: row.id, transactionId: row.transactionId, pillar: row.pillar as WealthAllocationLine['pillar'], purpose: row.purpose as WealthAllocationLine['purpose'], amount: row.amount, ...(row.goalId ? { goalId: row.goalId } : {}), ...(row.assetId ? { assetId: row.assetId } : {}), ...(row.reserveId ? { reserveId: row.reserveId } : {}), ...(row.recurringId ? { recurringId: row.recurringId } : {}), order: row.order, createdAt: row.createdAt }))
  },
}

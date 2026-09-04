import { and, desc, eq, inArray, or, asc } from 'drizzle-orm'
import { getDb } from '@/lib/db/driver'
import {
  financeEmergencyFunds,
  financeEmergencyFundAllocations,
  financeAccounts,
  financeAccountBalances,
  financeWealthAllocations,
  shareGrants,
} from '@/lib/db/schema'
import { availableForFund } from '@/lib/finance/reserveLedger'
import type {
  EmergencyFund,
  EmergencyFundAllocation,
  EmergencyFundAccountBalance,
  EmergencyFundAccountSelection,
  EmergencyFundKind,
} from '@/lib/types/finance'
import type { AccountId, EmergencyFundId } from '@/lib/types/branded'
import type { WriteResult } from '@/lib/repositories/types'
import { generateId } from '@/lib/sync/idGenerator'
import { enqueueWrite } from '@/lib/sync/queue'
import { resolveFkField } from '@/lib/sync/syncIdMap'
import { wealthRepository } from './wealthRepository'

// Each code maps to a key under `errors.*` in i18n/es.ts + i18n/en.ts.
export class EmergencyFundError extends Error {
  code: string
  kind?: EmergencyFundKind
  constructor(code: string, kind?: EmergencyFundKind) {
    super(code)
    this.name = 'EmergencyFundError'
    this.code = code
    if (kind) this.kind = kind
  }
}

function fail(code: string, kind?: EmergencyFundKind): never {
  throw new EmergencyFundError(code, kind)
}

// ── Row → domain mappers ───────────────────────────────────────────────────

function drizzleRowToFund(row: typeof financeEmergencyFunds.$inferSelect): EmergencyFund {
  // Rows written before m0018 (or pulled from old-device Convex docs) lack the
  // `kind` field; they read as `emergency`, preserving the singleton era.
  const kind = (row.kind ?? 'emergency') as EmergencyFundKind
  return {
    id: (row.convexId ?? row.id) as EmergencyFundId,
    userId: row.userId as EmergencyFund['userId'],
    name: row.name,
    kind,
    targetAmount: row.targetAmount,
    totalAllocated: row.totalAllocated,
    isActive: row.isActive,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  }
}

function drizzleRowToAllocation(
  row: typeof financeEmergencyFundAllocations.$inferSelect,
): EmergencyFundAllocation {
  return {
    id: (row.convexId ?? row.id) as EmergencyFundAllocation['id'],
    userId: row.userId as EmergencyFundAllocation['userId'],
    emergencyFundId: row.emergencyFundId as EmergencyFundAllocation['emergencyFundId'],
    accountId: row.accountId as AccountId,
    amount: row.amount,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  }
}

// ── Internal helpers ──────────────────────────────────────────────────────

/** Convex `_id` of every account shared with this user via an account grant. */
async function getSharedAccountIds(userId: string): Promise<string[]> {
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
    .all()
  return grants.map((g) => g.resourceId).filter(Boolean)
}

/**
 * Visible savings accounts for the user (own + shared via grants), each with
 * its current derived balance and a `isShared` flag. Balances are read live
 * from finance_account_balances, never mutated by the emergency-fund feature.
 */
async function loadSavingsAccounts(userId: string): Promise<EmergencyFundAccountBalance[]> {
  const db = await getDb()
  const sharedIds = await getSharedAccountIds(userId)

  const condition =
    sharedIds.length > 0
      ? or(eq(financeAccounts.userId, userId), inArray(financeAccounts.convexId, sharedIds))
      : eq(financeAccounts.userId, userId)

  const accountRows = await db
    .select()
    .from(financeAccounts)
    .where(condition)
    .all()

  const savings = accountRows.filter((a) => a.type === 'savings')
  if (savings.length === 0) return []

  const convexIds = savings.map((a) => a.convexId ?? String(a.id))
  const balanceRows = await db
    .select()
    .from(financeAccountBalances)
    .where(inArray(financeAccountBalances.accountId, convexIds))
    .all()

  const movementByAccount = new Map<string, number>(
    balanceRows.map((r) => [r.accountId as string, r.movement as number]),
  )

  return savings.map((a) => {
    const accountId = (a.convexId ?? String(a.id)) as AccountId
    const movement = movementByAccount.get(String(accountId)) ?? 0
    return {
      accountId,
      name: a.name,
      balance: a.initialBalance + movement,
      isShared: a.userId !== userId,
    }
  })
}

/**
 * Resolve an `EmergencyFundAccountSelection` into the concrete savings accounts
 * it refers to. Rejects selections referencing accounts the user cannot see.
 */
async function resolveSelectedAccounts(
  userId: string,
  selection: EmergencyFundAccountSelection,
): Promise<EmergencyFundAccountBalance[]> {
  const all = await loadSavingsAccounts(userId)

  // Multi-reserve netting (report risk #1): every active reserve's allocations
  // plus the goal reservations are subtracted once per account, so two
  // reserves can never claim the same savings balance.
  const activeReserves = await listActive(userId)
  if (activeReserves.length > 0) {
    const reservedByAccount = await wealthRepository.getGoalReservedByAccount(userId)
    for (const reserve of activeReserves) {
      const reserveAllocations = await listAllocations(userId, reserve.id)
      for (const allocation of reserveAllocations) {
        const accountId = String(allocation.accountId)
        reservedByAccount.set(accountId, (reservedByAccount.get(accountId) ?? 0) + allocation.amount)
      }
    }
    for (const account of all) account.balance = Math.max(0, account.balance - (reservedByAccount.get(String(account.accountId)) ?? 0))
  }

  if (selection.scope === 'all') return all

  const accountIds = selection.accountIds ?? []
  if (accountIds.length === 0) fail('emergency_fund_no_accounts_selected')

  const accessible = new Set(all.map((a) => String(a.accountId)))
  for (const id of accountIds) {
    if (!accessible.has(String(id))) fail('emergency_fund_account_not_accessible')
  }

  const selectedSet = new Set(accountIds.map((id) => String(id)))
  return all.filter((a) => selectedSet.has(String(a.accountId)))
}

async function getById(userId: string, fundId: EmergencyFundId): Promise<EmergencyFund | null> {
  const db = await getDb()
  const row = await db
    .select()
    .from(financeEmergencyFunds)
    .where(eq(financeEmergencyFunds.convexId, fundId as string))
    .get()
  if (!row || row.userId !== userId) return null
  return drizzleRowToFund(row)
}

// ── Public API ────────────────────────────────────────────────────────────

async function listActive(userId: string): Promise<EmergencyFund[]> {
  const funds = await list(userId)
  return funds.filter((fund) => fund.isActive)
}

async function getActiveByKind(userId: string, kind: EmergencyFundKind): Promise<EmergencyFund | null> {
  const funds = await listActive(userId)
  return funds.find((fund) => fund.kind === kind) ?? null
}

async function list(userId: string): Promise<EmergencyFund[]> {
  const db = await getDb()
  const rows = await db
    .select()
    .from(financeEmergencyFunds)
    .where(eq(financeEmergencyFunds.userId, userId))
    .orderBy(desc(financeEmergencyFunds.createdAt))
    .all()
  return rows.map(drizzleRowToFund)
}

async function getAccountBalances(userId: string): Promise<EmergencyFundAccountBalance[]> {
  return loadSavingsAccounts(userId)
}

async function getSelectedAccountCapacity(
  userId: string,
  selection: EmergencyFundAccountSelection,
): Promise<number> {
  const accounts = await resolveSelectedAccounts(userId, selection)
  return accounts.reduce((sum, a) => sum + a.balance, 0)
}

async function create(params: {
  userId: string
  name: string
  targetAmount: number
  kind?: EmergencyFundKind
}): Promise<WriteResult<EmergencyFund>> {
  const db = await getDb()

  const name = (params.name ?? '').trim()
  if (!name) fail('emergency_fund_invalid_target')
  if (!Number.isFinite(params.targetAmount) || params.targetAmount <= 0) {
    fail('emergency_fund_invalid_target')
  }

  const kind: EmergencyFundKind = params.kind ?? 'emergency'

  // Per-kind singleton: at most one ACTIVE reserve per (userId, kind). The two
  // kinds (emergency + provisioning) coexist; deactivation releases only that
  // kind's slot. (m0018 dropped the former global partial unique index.)
  const existing = await getActiveByKind(params.userId, kind)
  if (existing) fail('emergency_fund_active_exists', kind)

  const now = Date.now()
  const recordId = generateId()

  const fund: EmergencyFund = {
    id: recordId as EmergencyFundId,
    userId: params.userId as EmergencyFund['userId'],
    name,
    kind,
    targetAmount: params.targetAmount,
    totalAllocated: 0,
    isActive: true,
    createdAt: now,
    updatedAt: now,
  }

  await db
    .insert(financeEmergencyFunds)
    .values({ ...fund, convexId: recordId })

  await enqueueWrite({
    operation: 'insert',
    tableName: 'finance_emergency_funds',
    recordId,
    payload: fund as unknown as Record<string, unknown>,
  })

  return { data: fund, queued: true }
}

async function topUp(params: {
  userId: string
  emergencyFundId: EmergencyFundId
  amount: number
  selection: EmergencyFundAccountSelection
}): Promise<WriteResult<EmergencyFund>> {
  const db = await getDb()

  const { userId, emergencyFundId, amount, selection } = params
  if (!Number.isFinite(amount) || amount <= 0) fail('emergency_fund_invalid_amount')

  const fund = await getById(userId, emergencyFundId)
  if (!fund) fail('emergency_fund_not_found')
  if (!fund.isActive) fail('emergency_fund_inactive')

  if (selection.accountAmounts) {
    const allAccounts = await loadSavingsAccounts(userId)
    const accessible = new Set(allAccounts.map((account) => String(account.accountId)))
    if (Object.keys(selection.accountAmounts).some((id) => !accessible.has(id))) fail('emergency_fund_account_not_accessible')
    const lines = allAccounts
      .map((account) => ({ accountId: account.accountId, amount: selection.accountAmounts![String(account.accountId)] ?? 0 }))
    const total = Object.values(selection.accountAmounts).reduce((sum, value) => sum + value, 0)
    if (!Number.isFinite(total) || total <= 0 || Math.abs(total - amount) > 0.0001 || lines.some((line) => !Number.isFinite(line.amount) || line.amount < 0 || line.amount > (allAccounts.find((account) => String(account.accountId) === String(line.accountId))?.balance ?? 0) + 0.0001)) fail('emergency_fund_amount_exceeds_balance')
    return update({ userId, emergencyFundId, name: fund.name, targetAmount: fund.targetAmount, allocations: lines })
  }

  const accounts = await resolveSelectedAccounts(userId, selection)
  if (accounts.length === 0) fail('emergency_fund_no_accounts_selected')

  const capacity = accounts.reduce((sum, a) => sum + a.balance, 0)
  if (amount > capacity) fail('emergency_fund_amount_exceeds_balance')

  // Deterministic distribution: greedy fill in stable account-id order, never
  // exceeding a single account's current balance. Overfunding the *target* is
  // allowed, but the total top-up may not exceed the selected capacity.
  const ordered = [...accounts].sort((a, b) =>
    String(a.accountId) < String(b.accountId) ? -1 : String(a.accountId) > String(b.accountId) ? 1 : 0,
  )

  const lines: Array<{ accountId: AccountId; amount: number }> = []
  if (selection.accountAmounts) {
    const selectedKeys = new Set(accounts.map((account) => String(account.accountId)))
    let distributed = 0
    for (const account of ordered) {
      const requested = selection.accountAmounts[String(account.accountId)] ?? 0
      if (!Number.isFinite(requested) || requested < 0 || requested > account.balance + 0.0001) fail('emergency_fund_amount_exceeds_balance')
      if (requested > 0) lines.push({ accountId: account.accountId, amount: requested })
      distributed += requested
    }
    if (Object.keys(selection.accountAmounts).some((id) => !selectedKeys.has(id)) || Math.abs(distributed - amount) > 0.0001) fail('emergency_fund_amount_exceeds_balance')
  } else {
    let remaining = amount
    for (const account of ordered) {
      if (remaining <= 0) break
      const take = Math.min(account.balance, remaining)
      if (take > 0) {
        lines.push({ accountId: account.accountId, amount: take })
        remaining -= take
      }
    }
    if (remaining > 0.0001) fail('emergency_fund_amount_exceeds_balance')
  }

  const now = Date.now()
  const newTotalAllocated = fund.totalAllocated + amount

  await db
    .update(financeEmergencyFunds)
    .set({ totalAllocated: newTotalAllocated, updatedAt: now })
    .where(eq(financeEmergencyFunds.convexId, emergencyFundId as string))

  for (const line of lines) {
    const allocationId = generateId()
    const accountId = await resolveFkField('finance_accounts', line.accountId as string)
    const resolvedAccountId = (accountId ?? line.accountId) as string

    const row = {
      id: allocationId,
      userId,
      emergencyFundId: emergencyFundId as string,
      accountId: resolvedAccountId,
      amount: line.amount,
      createdAt: now,
      updatedAt: now,
      convexId: allocationId,
    }
    await db.insert(financeEmergencyFundAllocations).values(row)

    await enqueueWrite({
      operation: 'insert',
      tableName: 'finance_emergency_fund_allocations',
      recordId: allocationId,
      payload: {
        userId,
        emergencyFundId: emergencyFundId as string,
        accountId: resolvedAccountId,
        amount: line.amount,
        createdAt: now,
        updatedAt: now,
      },
    })
  }

  const updatedFund: EmergencyFund = { ...fund, totalAllocated: newTotalAllocated, updatedAt: now }
  await enqueueWrite({
    operation: 'update',
    tableName: 'finance_emergency_funds',
    recordId: emergencyFundId as string,
    payload: updatedFund as unknown as Record<string, unknown>,
  })

  return { data: updatedFund, queued: true }
}

async function drawDown(params: {
  userId: string
  emergencyFundId: EmergencyFundId
  amount: number
  recurringId: string
  transactionId: string
}): Promise<WriteResult<EmergencyFund>> {
  const db = await getDb()

  const { userId, emergencyFundId, amount, recurringId, transactionId } = params

  const fund = await getById(userId, emergencyFundId)
  if (!fund) fail('emergency_fund_not_found')
  if (!fund.isActive) fail('emergency_fund_inactive')
  // Drawdown is exclusively the provisioning door: emergency-kind reserves
  // never draw down (their money leaves via the dedicated Scope 6 flow instead).
  if (fund.kind !== 'provisioning') fail('reserve_drawdown_wrong_kind', fund.kind)

  // The available pool is the plan book net of recorded reserve withdrawals,
  // never the account balance. A drawdown may not exceed it (decision #2).
  const lines = await wealthRepository.listReserveLedgerLines(userId, [fund.id])
  // Confirmation callbacks can be invoked twice before the first reload hides
  // the offer. Treat the same payment/obligation pair as an idempotent retry.
  if (lines.some((line) =>
    line.purpose === 'provisioning_drawdown' &&
    String(line.transactionId) === String(transactionId) &&
    String(line.recurringId) === String(recurringId))) {
    return { data: fund, queued: false }
  }
  const available = availableForFund(fund, lines)
  if (!Number.isFinite(amount) || amount <= 0 || amount > available + 0.0001) {
    fail('reserve_drawdown_exceeds_available')
  }

  const now = Date.now()
  const newTotalAllocated = fund.totalAllocated - amount
  const updatedFund: EmergencyFund = { ...fund, totalAllocated: newTotalAllocated, updatedAt: now }

  // Plan book only: the allocation rows stay byte-identical (decision #2).
  await db
    .update(financeEmergencyFunds)
    .set({ totalAllocated: newTotalAllocated, updatedAt: now })
    .where(eq(financeEmergencyFunds.convexId, emergencyFundId as string))

  const lineId = generateId()
  const [reserveId, resolvedRecurringId, resolvedTransactionId] = await Promise.all([
    resolveFkField('finance_emergency_funds', fund.id as string),
    resolveFkField('finance_recurring', recurringId),
    resolveFkField('finance_transactions', transactionId),
  ])
  const lineRow = {
    id: lineId,
    userId,
    transactionId: resolvedTransactionId ?? transactionId,
    pillar: 'savings' as const,
    purpose: 'provisioning_drawdown' as const,
    amount: -amount,
    goalId: null,
    assetId: null,
    reserveId: reserveId ?? (fund.id as string),
    recurringId: resolvedRecurringId ?? recurringId,
    order: 0,
    createdAt: now,
    updatedAt: now,
  }
  await db.insert(financeWealthAllocations).values({ ...lineRow, convexId: lineId })

  await enqueueWrite({
    operation: 'update',
    tableName: 'finance_emergency_funds',
    recordId: emergencyFundId as string,
    payload: updatedFund as unknown as Record<string, unknown>,
  })
  await enqueueWrite({
    operation: 'insert',
    tableName: 'finance_wealth_allocations',
    recordId: lineId,
    payload: lineRow,
  })

  return { data: updatedFund, queued: true }
}

async function update(params: {
  userId: string
  emergencyFundId: EmergencyFundId
  name: string
  targetAmount: number
  allocations?: Array<{ accountId: AccountId; amount: number }>
}): Promise<WriteResult<EmergencyFund>> {
  const fund = await getById(params.userId, params.emergencyFundId)
  if (!fund) fail('emergency_fund_not_found')

  const name = params.name.trim()
  if (!name || !Number.isFinite(params.targetAmount) || params.targetAmount <= 0) {
    fail('emergency_fund_invalid_target')
  }
  if (params.allocations) {
    const total = params.allocations.reduce((sum, line) => sum + line.amount, 0)
    if (params.allocations.some((line) => !Number.isFinite(line.amount) || line.amount < 0)) fail('emergency_fund_allocation_total_mismatch')
    const accounts = await loadSavingsAccounts(params.userId)
    const accessible = new Set(accounts.map((account) => String(account.accountId)))
    if (params.allocations.some((line) => !accessible.has(String(line.accountId)))) fail('emergency_fund_account_not_accessible')
  }

  const now = Date.now()
  const totalAllocated = params.allocations ? params.allocations.reduce((sum, line) => sum + line.amount, 0) : fund.totalAllocated
  const updatedFund: EmergencyFund = { ...fund, name, targetAmount: params.targetAmount, totalAllocated, updatedAt: now }
  const db = await getDb()
  await db
    .update(financeEmergencyFunds)
    .set({ name, targetAmount: params.targetAmount, totalAllocated, updatedAt: now })
    .where(eq(financeEmergencyFunds.convexId, params.emergencyFundId as string))
  await enqueueWrite({
    operation: 'update',
    tableName: 'finance_emergency_funds',
    recordId: params.emergencyFundId as string,
    payload: updatedFund as unknown as Record<string, unknown>,
  })

  if (params.allocations) {
    const oldRows = await db.select().from(financeEmergencyFundAllocations).where(and(eq(financeEmergencyFundAllocations.userId, params.userId), eq(financeEmergencyFundAllocations.emergencyFundId, params.emergencyFundId as string))).all()
    await db.delete(financeEmergencyFundAllocations).where(and(eq(financeEmergencyFundAllocations.userId, params.userId), eq(financeEmergencyFundAllocations.emergencyFundId, params.emergencyFundId as string)))
    for (const oldRow of oldRows) await enqueueWrite({ operation: 'delete', tableName: 'finance_emergency_fund_allocations', recordId: oldRow.id, payload: { id: oldRow.id } })
    for (const line of params.allocations.filter((candidate) => candidate.amount > 0)) {
      const id = generateId()
      const allocationAccountId = (await resolveFkField('finance_accounts', line.accountId as string)) ?? line.accountId
      const row = { id, userId: params.userId, emergencyFundId: params.emergencyFundId as string, accountId: allocationAccountId as string, amount: line.amount, createdAt: now, updatedAt: now, convexId: id }
      await db.insert(financeEmergencyFundAllocations).values(row)
      await enqueueWrite({ operation: 'insert', tableName: 'finance_emergency_fund_allocations', recordId: id, payload: { id, userId: params.userId, emergencyFundId: params.emergencyFundId as string, accountId: allocationAccountId as string, amount: line.amount, createdAt: now, updatedAt: now } })
    }
  }
  return { data: updatedFund, queued: true }
}

async function deactivate(
  userId: string,
  fundId: EmergencyFundId,
): Promise<WriteResult<EmergencyFund>> {
  const db = await getDb()

  const fund = await getById(userId, fundId)
  if (!fund) fail('emergency_fund_not_found')

  const now = Date.now()
  await db
    .update(financeEmergencyFunds)
    .set({ isActive: false, updatedAt: now })
    .where(eq(financeEmergencyFunds.convexId, fundId as string))

  const updatedFund: EmergencyFund = { ...fund, isActive: false, updatedAt: now }
  await enqueueWrite({
    operation: 'update',
    tableName: 'finance_emergency_funds',
    recordId: fundId as string,
    payload: updatedFund as unknown as Record<string, unknown>,
  })

  return { data: updatedFund, queued: true }
}

async function listAllocations(
  userId: string,
  fundId: EmergencyFundId,
): Promise<EmergencyFundAllocation[]> {
  const db = await getDb()
  const rows = await db
    .select()
    .from(financeEmergencyFundAllocations)
    .where(
      and(
        eq(financeEmergencyFundAllocations.userId, userId),
        eq(financeEmergencyFundAllocations.emergencyFundId, fundId as string),
      ),
    )
    .orderBy(asc(financeEmergencyFundAllocations.createdAt))
    .all()
  return rows.map(drizzleRowToAllocation)
}

export const emergencyFundRepository = {
  listActive,
  getActiveByKind,
  list,
  getAccountBalances,
  getSelectedAccountCapacity,
  create,
  update,
  topUp,
  drawDown,
  deactivate,
  listAllocations,
}

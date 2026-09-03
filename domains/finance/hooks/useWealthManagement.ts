import { useCallback, useEffect, useMemo, useRef } from 'react'
import { t } from '@/i18n'
import { useCurrentUserId } from '@/lib/auth'
import {
  goalRepository,
  wealthRepository,
  transactionRepository,
  emergencyFundRepository,
  accountRepository,
} from '@/lib/repositories'
import { planMonthlyContribution } from '@/lib/repositories/finance/budgetEngine'
import { useWriteCount } from '@/lib/repositories/writeCounter'
import { queryRuntime, useQueryRuntime, type QueryPrewarmJob } from '@/lib/queryRuntime'
import type {
  EmergencyFundAccountBalance,
  EmergencyFundAccountSelection,
  EmergencyFundKind,
  FinanceGoal,
  ReserveSummary,
  WealthTotals,
} from '@/lib/types/finance'
import type { InvestmentAsset, InvestmentAssetType, InvestmentGroup } from '@/lib/types/wealth'
import type { EmergencyFundId, GoalId, InvestmentAssetId, InvestmentGroupId } from '@/lib/types/branded'

export const GENERAL_SAVINGS_GOAL_ID = 'general-savings' as GoalId

export function isGeneralSavingsGoal(goal: FinanceGoal): boolean {
  return String(goal.id) === String(GENERAL_SAVINGS_GOAL_ID)
}

export type GoalProgress = {
  goal: FinanceGoal
  current: number
  remaining: number
  percent: number
  plannedMonthly: number
  monthsLeft: number
}

type WealthManagementSnapshot = {
  goals: GoalProgress[]
  assets: InvestmentAsset[]
  groups: InvestmentGroup[]
  assetContributions: Record<string, number>
  reserves: ReserveSummary[]
  savingsAccounts: EmergencyFundAccountBalance[]
  availableSavingsAccounts: EmergencyFundAccountBalance[]
  wealthTotals: WealthTotals
}

const EMPTY_WEALTH_SNAPSHOT: WealthManagementSnapshot = {
  goals: [],
  assets: [],
  groups: [],
  assetContributions: {},
  reserves: [],
  savingsAccounts: [],
  availableSavingsAccounts: [],
  wealthTotals: {
    savingsAccountsTotal: 0,
    investmentAccountsTotal: 0,
    reservesAllocated: 0,
  },
}

async function loadWealthManagementSnapshot(userId: string | null | undefined): Promise<WealthManagementSnapshot> {
  if (!userId) return EMPTY_WEALTH_SNAPSHOT

  const [goalRows, progressRows, assetRows, groupRows, transactions, funds] = await Promise.all([
    goalRepository.list(userId),
    goalRepository.listWithProgress(userId),
    wealthRepository.listAssets(userId),
    wealthRepository.listGroups(userId),
    transactionRepository.list(userId, undefined, 1000),
    emergencyFundRepository.list(userId),
  ])
  const reserves = funds.filter((fund) => fund.isActive)
  const [reservesAllocations, savings, accountRows] = await Promise.all([
    Promise.all(
      reserves.map((reserve) => emergencyFundRepository.listAllocations(userId, reserve.id)),
    ),
    emergencyFundRepository.getAccountBalances(userId),
    accountRepository.list(userId),
  ])
  const reserveSummaries: ReserveSummary[] = reserves.map((reserve, index) => ({
    fund: reserve,
    allocations: reservesAllocations[index],
    availableToAllocate: Math.max(0, reserve.targetAmount - reserve.totalAllocated),
  }))
  const allocationMap = await wealthRepository.listAllocationsForTransactions(
    userId,
    transactions.map((transaction) => String(transaction.id)),
  )
  // Multi-reserve netting (report risk #1): allocations of EVERY active
  // reserve plus the goal reservations are subtracted once per account, so
  // two reserves cannot claim the same savings balance.
  const reservedByAccount = await wealthRepository.getGoalReservedByAccount(userId)
  for (const reserveAllocations of reservesAllocations) {
    for (const allocation of reserveAllocations) {
      const accountId = String(allocation.accountId)
      reservedByAccount.set(accountId, (reservedByAccount.get(accountId) ?? 0) + allocation.amount)
    }
  }
  const availableSavingsAccounts = savings.map((account) => ({
    ...account,
    balance: Math.max(0, account.balance - (reservedByAccount.get(String(account.accountId)) ?? 0)),
  }))
  const savingsAccountIds = new Set(savings.map((account) => String(account.accountId)))
  const generalContributionTotal = transactions
    .filter((transaction) => transaction.kind === 'expense' && transaction.source === 'general_savings_contribution' && savingsAccountIds.has(String(transaction.accountId)))
    .reduce((sum, transaction) => sum + Math.max(0, transaction.amount), 0)
  const generalCurrent = availableSavingsAccounts.reduce((sum, account) => sum + account.balance, 0) + generalContributionTotal
  const generalGoal: GoalProgress = {
    goal: {
      id: GENERAL_SAVINGS_GOAL_ID,
      userId: userId as never,
      name: t('wealth.general_savings'),
      pillar: 'savings',
      purpose: 'goal',
      targetAmount: Math.max(1, generalCurrent),
      startDayKey: '1970-01-01',
      isActive: true,
      createdAt: 0,
      updatedAt: 0,
    },
    current: generalCurrent,
    remaining: 0,
    percent: 100,
    plannedMonthly: 0,
    monthsLeft: 0,
  }
  const contributions: Record<string, number> = {}
  for (const lines of allocationMap.values()) {
    for (const line of lines) {
      if (line.assetId) contributions[line.assetId] = (contributions[line.assetId] ?? 0) + line.amount
    }
  }
  const progress = new Map(progressRows.map((row) => [row.goalId, row.currentValue]))

  return {
    goals: [...goalRows.map((goal) => {
      const current = progress.get(String(goal.id)) ?? 0
      const computation = planMonthlyContribution(goal, current, new Date())
      return {
        goal,
        current,
        remaining: Math.max(0, goal.targetAmount - current),
        percent: goal.targetAmount > 0 ? current / goal.targetAmount * 100 : 0,
        plannedMonthly: computation.plannedMonthly,
        monthsLeft: computation.monthsLeft,
      }
    }), generalGoal],
    assets: assetRows,
    groups: groupRows,
    assetContributions: contributions,
    reserves: reserveSummaries,
    savingsAccounts: savings,
    availableSavingsAccounts,
    wealthTotals: {
      savingsAccountsTotal: savings.reduce((sum, account) => sum + account.balance, 0),
      investmentAccountsTotal: accountRows
        .filter((account) => account.type === 'investment')
        .reduce((sum, account) => sum + account.currentBalance, 0),
      reservesAllocated: reserves.reduce((sum, reserve) => sum + reserve.totalAllocated, 0),
    },
  }
}

export function createWealthManagementPrewarmJob(userId: string): QueryPrewarmJob<WealthManagementSnapshot> {
  return {
    key: `user:${userId}:finance.wealth-management:v1`,
    loader: () => loadWealthManagementSnapshot(userId),
    options: {
      userId,
      scopes: ['finance_wealth_allocations', 'finance_investment_groups', 'finance_investment_assets', 'finance_goals', 'finance_transactions', 'share_grants', 'finance_emergency_funds', 'finance_emergency_fund_allocations', 'finance_accounts'],
    },
  }
}

export function useWealthManagement() {
  const userId = useCurrentUserId()
  const writeCount = useWriteCount([
    'finance_wealth_allocations',
    'finance_investment_groups',
    'finance_investment_assets',
    'finance_goals',
    'finance_transactions',
    'share_grants',
    'finance_emergency_funds',
    'finance_emergency_fund_allocations',
  ])
  const warmJob = useMemo(() => userId ? createWealthManagementPrewarmJob(userId) : undefined, [userId])
  const runtimeKey = warmJob?.key ?? 'finance.wealth-management:anonymous:v1'
  const load = useCallback(() => warmJob?.loader() ?? Promise.resolve(EMPTY_WEALTH_SNAPSHOT), [warmJob])
  const runtimeOptions = useMemo(() => warmJob?.options ?? ({
    userId: userId ?? undefined,
    scopes: [
      'finance_wealth_allocations',
      'finance_investment_groups',
      'finance_investment_assets',
      'finance_goals',
      'finance_transactions',
      'share_grants',
      'finance_emergency_funds',
      'finance_emergency_fund_allocations',
      'finance_accounts',
    ],
  }), [userId, warmJob])
  const snapshot = useQueryRuntime<WealthManagementSnapshot>(runtimeKey, load, runtimeOptions)
  const previousWriteCount = useRef(writeCount)

  useEffect(() => {
    if (previousWriteCount.current !== writeCount) queryRuntime.invalidate({ key: runtimeKey })
    previousWriteCount.current = writeCount
  }, [runtimeKey, writeCount])

  const data = snapshot?.data
  const reload = useCallback(() => {
    queryRuntime.invalidate({ key: runtimeKey })
    return queryRuntime.fetch(runtimeKey, load, runtimeOptions)
  }, [load, runtimeKey, runtimeOptions])

  const createGroup = useCallback(async (name: string, parentGroupId?: InvestmentGroupId) => {
    if (!userId || !name.trim()) return
    await wealthRepository.createGroup({ userId, name: name.trim(), parentGroupId, isActive: true })
  }, [userId])

  const updateGroup = useCallback(async (id: InvestmentGroupId, patch: { name?: string; parentGroupId?: InvestmentGroupId; isActive?: boolean }) => {
    await wealthRepository.updateGroup(id, patch)
  }, [])

  const deleteGroup = useCallback(async (id: InvestmentGroupId) => {
    await wealthRepository.deleteGroup(id)
  }, [])

  const createAsset = useCallback(async (data: { name: string; assetType: InvestmentAssetType; symbol?: string; provider?: string; parentGroupId?: string }) => {
    if (!userId) return
    await wealthRepository.createAsset({ userId, ...data, parentGroupId: data.parentGroupId as InvestmentGroupId | undefined, isActive: true })
  }, [userId])

  const updateAsset = useCallback(async (id: InvestmentAssetId, patch: Partial<{ name: string; assetType: InvestmentAssetType; symbol?: string; provider?: string; parentGroupId?: InvestmentGroupId; isActive: boolean }>) => {
    await wealthRepository.updateAsset(id, patch)
  }, [])

  const deleteAsset = useCallback(async (id: InvestmentAssetId) => {
    await wealthRepository.deleteAsset(id)
  }, [])

  const deleteGoal = useCallback(async (id: string) => {
    await goalRepository.deleteGoal(id as never)
  }, [])

  const createReserve = useCallback(async (data: { name: string; targetAmount: number; kind?: EmergencyFundKind }) => {
    if (!userId) return
    await emergencyFundRepository.create({ userId, name: data.name, targetAmount: data.targetAmount, kind: data.kind })
  }, [userId])

  const topUpEmergencyFund = useCallback(async (params: { emergencyFundId: EmergencyFundId; amount: number; selection: EmergencyFundAccountSelection }) => {
    if (!userId) return
    await emergencyFundRepository.topUp({ userId, emergencyFundId: params.emergencyFundId, amount: params.amount, selection: params.selection })
  }, [userId])

  const drawDownFromReserve = useCallback(async (params: { emergencyFundId: EmergencyFundId; amount: number; recurringId: string; transactionId: string }) => {
    if (!userId) return
    await emergencyFundRepository.drawDown({ userId, emergencyFundId: params.emergencyFundId, amount: params.amount, recurringId: params.recurringId, transactionId: params.transactionId })
  }, [userId])

  const updateEmergencyFund = useCallback(async (params: { emergencyFundId: EmergencyFundId; name: string; targetAmount: number; allocations?: Array<{ accountId: string; amount: number }> }) => {
    if (!userId) return
    await emergencyFundRepository.update({ userId, ...params, allocations: params.allocations?.map((line) => ({ ...line, accountId: line.accountId as never })) })
  }, [userId])

  const deactivateEmergencyFund = useCallback(async (emergencyFundId: EmergencyFundId) => {
    if (!userId) return
    await emergencyFundRepository.deactivate(userId, emergencyFundId)
  }, [userId])

  const contributeToGoal = useCallback(async (params: { goalId: string; goalName: string; amount: number; selection: EmergencyFundAccountSelection }) => {
    if (!userId) return
    if (String(params.goalId) === String(GENERAL_SAVINGS_GOAL_ID)) {
      await goalRepository.contributeToGeneralSavings({ userId, goalName: params.goalName, amount: params.amount, selection: params.selection, accounts: data?.availableSavingsAccounts ?? [] })
      return
    }
    await goalRepository.contributeFromAccounts({ userId, goalId: params.goalId as never, goalName: params.goalName, amount: params.amount, selection: params.selection, accounts: data?.availableSavingsAccounts ?? [] })
  }, [data?.availableSavingsAccounts, userId])

  return {
    goals: data?.goals ?? [],
    assets: data?.assets ?? [],
    groups: data?.groups ?? [],
    assetContributions: data?.assetContributions ?? {},
    reserves: data?.reserves ?? EMPTY_WEALTH_SNAPSHOT.reserves,
    savingsAccounts: data?.savingsAccounts ?? [],
    availableSavingsAccounts: data?.availableSavingsAccounts ?? [],
    wealthTotals: data?.wealthTotals ?? EMPTY_WEALTH_SNAPSHOT.wealthTotals,
    isLoading: data === undefined && (snapshot === undefined || snapshot.isRefreshing),
    isRefreshing: data !== undefined && snapshot?.isRefreshing === true,
    reload,
    createGroup,
    updateGroup,
    deleteGroup,
    createAsset,
    updateAsset,
    deleteAsset,
    deleteGoal,
    createReserve,
    topUpEmergencyFund,
    drawDownFromReserve,
    updateEmergencyFund,
    deactivateEmergencyFund,
    contributeToGoal,
  }
}

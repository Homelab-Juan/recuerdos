import { useCallback, useMemo } from 'react'
import { useCurrentUserId } from '@/lib/auth'
import { goalRepository, wealthRepository, emergencyFundRepository } from '@/lib/repositories'
import { queryRuntime, type QueryPrewarmJob } from '@/lib/queryRuntime'
import type {
  EmergencyFundAccountSelection,
  EmergencyFundKind,
  ReserveSummary,
  WealthTotals,
} from '@/lib/types/finance'
import type { InvestmentAssetType } from '@/lib/types/wealth'
import type { EmergencyFundId, InvestmentAssetId, InvestmentGroupId } from '@/lib/types/branded'

import { GENERAL_SAVINGS_GOAL_ID, type GoalProgress } from './wealthGoalShared'
import { useWealthGoals, createWealthGoalsPrewarmJob } from './useWealthGoals'
import { useWealthFunds, createWealthFundsPrewarmJob } from './useWealthFunds'
import { useWealthInvestments, createWealthInvestmentsPrewarmJob } from './useWealthInvestments'
import { useWealthSavings, createWealthSavingsPrewarmJob } from './useWealthSavings'

/** One prewarm job per wealth entity (goals / funds / investments / savings). */
export function createWealthPrewarmJobs(userId: string): QueryPrewarmJob[] {
  return [
    createWealthGoalsPrewarmJob(userId),
    createWealthFundsPrewarmJob(userId),
    createWealthInvestmentsPrewarmJob(userId),
    createWealthSavingsPrewarmJob(userId),
  ]
}

/**
 * useWealthOverview — the wealth surface over FOUR per-entity query-runtime
 * reads (goals, emergency/sinking funds + allocations, investments, savings
 * pots), each owning its own NARROW write scope: a single-entity write
 * re-reads only that entity (plus the entities that derive from it), never
 * the whole screen. The general-savings goal and the wealth totals are
 * composed from the per-entity reads; every mutation callback stays here so
 * the sheets keep their mutation props.
 */
export function useWealthOverview() {
  const userId = useCurrentUserId()
  const goalsRead = useWealthGoals()
  const fundsRead = useWealthFunds()
  const investmentsRead = useWealthInvestments()
  const savingsRead = useWealthSavings()

  const goals = useMemo(
    () => [...goalsRead.goals, savingsRead.generalGoal],
    [goalsRead.goals, savingsRead.generalGoal],
  )

  const wealthTotals = useMemo<WealthTotals>(
    () => ({
      savingsAccountsTotal: savingsRead.savingsAccountsTotal,
      investmentAccountsTotal: investmentsRead.investmentAccountsTotal,
      reservesAllocated: fundsRead.reservesAllocated,
    }),
    [savingsRead.savingsAccountsTotal, investmentsRead.investmentAccountsTotal, fundsRead.reservesAllocated],
  )

  const reload = useCallback(() => {
    if (!userId) return
    for (const job of createWealthPrewarmJobs(userId)) {
      queryRuntime.invalidate({ key: job.key })
    }
  }, [userId])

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
    const available = savingsRead.availableSavingsAccounts
    if (String(params.goalId) === String(GENERAL_SAVINGS_GOAL_ID)) {
      await goalRepository.contributeToGeneralSavings({ userId, goalName: params.goalName, amount: params.amount, selection: params.selection, accounts: available })
      return
    }
    await goalRepository.contributeFromAccounts({ userId, goalId: params.goalId as never, goalName: params.goalName, amount: params.amount, selection: params.selection, accounts: available })
  }, [savingsRead.availableSavingsAccounts, userId])

  return {
    goals,
    assets: investmentsRead.assets,
    groups: investmentsRead.groups,
    assetContributions: investmentsRead.assetContributions,
    reserves: fundsRead.reserves as ReserveSummary[],
    savingsAccounts: savingsRead.savingsAccounts,
    availableSavingsAccounts: savingsRead.availableSavingsAccounts,
    wealthTotals,
    isLoading:
      goalsRead.isLoading ||
      fundsRead.isLoading ||
      investmentsRead.isLoading ||
      savingsRead.isLoading,
    isRefreshing:
      goalsRead.isRefreshing ||
      fundsRead.isRefreshing ||
      investmentsRead.isRefreshing ||
      savingsRead.isRefreshing,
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

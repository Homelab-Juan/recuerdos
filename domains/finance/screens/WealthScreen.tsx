import { useEffect, useMemo, useRef, useState, type ReactElement } from 'react'
import { Alert, Pressable, StyleSheet, TouchableOpacity, View } from 'react-native'
import { t } from '@/i18n'
import { Badge, Body, Caption, EmptyState, IconButton, Input, Micro, ScreenSkeleton, SwipeableTabs } from '@/shared/ui/components'
import { Button } from '@/shared/ui/components/Button'
import { SortableList } from '@/shared/ui/components/SortableList'
import { DataCard } from '@/shared/ui/components/DataCard'
import { ChipGroup } from '@/shared/ui/components/sheets/ChipGroup'
import { PickerSheet } from '@/shared/ui/components/sheets/PickerSheet'
import { Screen } from '@/shared/ui/layout'
import { useTheme } from '@/shared/ui/theme'
import { shadow, shadowWithColor } from '@/shared/ui/theme/shadow'
import { useResponsiveLayout, useWideLayout } from '@/shared/hooks'
import { createTabState } from '@/shared/navigation/tabState'
import { useUrlTab } from '@/shared/navigation/useUrlTab'
import { Sheet } from '@/shared/ui/components/sheets/Sheet'
import { SheetSection } from '@/shared/ui/components/sheets/SheetSection'
import { Archive, CalendarClock, GripVertical, PiggyBank, TrendingUp } from 'lucide-react-native'
import { GoalDetailSheet, GoalFormModal, EmergencyFundDetailSheet, EmergencyFundTopUpSheet, EmergencyWithdrawalSheet, GoalContributionSheet } from '@/domains/finance/components'
import { useAccounts, useGoalForm, usePersistedOrder, useWealthAllocationPriority, useRecurringsView, useTransactions } from '@/domains/finance/hooks'
import { isGeneralSavingsGoal, useWealthOverview, type GoalProgress } from '@/domains/finance/hooks'
import type { EmergencyFundAccountSelection, ReserveSummary, GoalPurpose, TransactionRow } from '@/lib/types/finance'
import { reservePaceForTarget } from '@/lib/finance/annualProvisioning'
import { drawdownOfferFor, formatFinanceAmount, provisioningFlagFor } from '@/domains/finance/utils'
import { markPerformanceOnce } from '@/lib/performance/diagnostics'
import { PILLAR_COLORS } from '@/domains/finance/components/budget/pillarColors'
import type { InvestmentAssetType } from '@/lib/types/wealth'
import type { InvestmentGroupId } from '@/lib/types/branded'
import { useAnnualProvisioning } from '@/domains/finance/hooks'
import { AnnualProvisioningCard } from '@/domains/finance/components/AnnualProvisioningCard'

type SavingsCardItem =
  | { kind: 'goal'; progress: GoalProgress }
  | { kind: 'reserve'; reserve: ReserveSummary }
  | { kind: 'provisioningPlan'; target: number; pace: number }

function findPaymentForRecurring(recurringId: string | undefined, transactions: TransactionRow[]): TransactionRow | undefined {
  if (!recurringId) return undefined
  const id = String(recurringId)
  return transactions.find((tx) => tx.recurringId !== undefined && String(tx.recurringId) === id)
}

const WEALTH_TABS = createTabState({
  slugs: ['summary', 'settings'],
  defaultSlug: 'summary',
})

export function WealthScreen() {
  const readyMarked = useRef(false)
  // useTheme remainder: lucide icon `color` props take strings, not vars;
  // shadowColor uses the theme token (no bridge utility for shadows).
  const { colors } = useTheme()
  const { activeIndex: wealthTabIndex, handleChangeTab: handleWealthTabChange } = useUrlTab(WEALTH_TABS, '/finance/wealth')
  // DA2 (FULL_UI_AUDIT_FINDINGS.md §6.1, proposal §6.4): desktop renders the
  // full Resumen in a 55/45 two-column layout; narrow viewports render the
  // mobile summary (totals, top-2 savings cards, investments line, Ver todo
  // drill-in). Large-font mode keeps the full stacked content on either width.
  const { singleColumn } = useResponsiveLayout()
  const wide = useWideLayout()
  const isDesktop = wide && !singleColumn
  const isSummary = !wide && !singleColumn
  const [showFull, setShowFull] = useState(false)
    const { goals, assets, groups, assetContributions, reserves, savingsAccounts, availableSavingsAccounts, wealthTotals, isLoading, reload, createGroup, createAsset, updateAsset, deleteGoal, createReserve, topUpEmergencyFund, drawDownFromReserve, updateEmergencyFund, deactivateEmergencyFund, contributeToGoal } = useWealthOverview()
    useEffect(() => {
      if (!readyMarked.current && !isLoading) {
        readyMarked.current = true
        markPerformanceOnce('finance.wealth-ready')
      }
    }, [isLoading])
    const [goalModalVisible, setGoalModalVisible] = useState(false)
    const [goalTypeSheetVisible, setGoalTypeSheetVisible] = useState(false)
  const [topUpReserve, setTopUpReserve] = useState<ReserveSummary | null>(null)
  // Scope 4: the exact shortfall a one-tap top-up should pre-fill (undefined =
  // the plain top-up, e.g. from the reserve header).
  const [topUpPrefill, setTopUpPrefill] = useState<number | undefined>(undefined)
  const [selectedReserve, setSelectedReserve] = useState<ReserveSummary | null>(null)
  const [withdrawalReserve, setWithdrawalReserve] = useState<ReserveSummary | null>(null)
  const [goalContribution, setGoalContribution] = useState<GoalProgress | null>(null)
    const [recurringGoalPickerVisible, setRecurringGoalPickerVisible] = useState(false)
  const [selectedGoal, setSelectedGoal] = useState<GoalProgress | null>(null)
  const [editingGoal, setEditingGoal] = useState<GoalProgress['goal'] | null>(null)
  const [assetModalVisible, setAssetModalVisible] = useState(false)
  const [assetName, setAssetName] = useState('')
  const [assetType, setAssetType] = useState('other')
  const [assetSymbol, setAssetSymbol] = useState('')
  const [assetProvider, setAssetProvider] = useState('')
  const [assetGroup, setAssetGroup] = useState<InvestmentGroupId | undefined>()
  const [groupModalVisible, setGroupModalVisible] = useState(false)
  const [groupName, setGroupName] = useState('')
  const [groupParent, setGroupParent] = useState<InvestmentGroupId | undefined>()
  const [groupParentPickerVisible, setGroupParentPickerVisible] = useState(false)
  const [groupPickerVisible, setGroupPickerVisible] = useState(false)
  const [goalPriorityPickerVisible, setGoalPriorityPickerVisible] = useState(false)
  const assetTypeValues: InvestmentAssetType[] = [
    'etf', 'index_fund', 'stock', 'bond', 'cryptocurrency', 'cash_like', 'other',
  ]
  const assetTypes: { value: InvestmentAssetType; label: string }[] = assetTypeValues.map((value) => ({ value, label: t(`wealth.investment_asset_type_${value}` as never) }))
  const goalForm = useGoalForm('savings', editingGoal)
  const { goalRecurrings: recurrings } = useRecurringsView()
  const annualProvisioning = useAnnualProvisioning()
  // Posted installments gate the draw-down offer: a reserve can only be drawn
  // against a due the user has already paid (decision #7 — never auto-post).
  const { transactions: wealthTransactions } = useTransactions({})
  // Scope 3: the paying account names behind the partial-drawdown remainder
  // line (display-only — the remainder was paid inside the ordinary payment).
  const { accounts: wealthAccounts } = useAccounts()
  const wealthAccountNames = useMemo(
    () => new Map<string, string>(wealthAccounts.map((account) => [String(account.id), account.name])),
    [wealthAccounts],
  )
  const recurringOptions = recurrings.map((r) => ({
    value: r.recurringId,
    label: `${r.name} · ${formatFinanceAmount(r.amount)} · ${recurringFrequencyLabel(r)}`,
  }))
  const openGoalCreate = () => { setEditingGoal(null); setGoalTypeSheetVisible(true) }
  const createFreeGoal = (purpose: GoalPurpose) => {
    goalForm.prefill({
      name: purpose === 'emergency_fund' ? t('wealth.emergency_fund_default_name') : '',
      targetAmount: '',
      pillar: 'savings',
      purpose,
    })
    setGoalTypeSheetVisible(false)
    setGoalModalVisible(true)
  }
  const createFromRecurring = (recurringId: string) => {
    const selected = recurrings.find((r) => r.recurringId === recurringId)
    if (!selected) return
    goalForm.prefill({
      name: selected.name,
      targetAmount: String(selected.amount),
      ...(selected.nextDayKey ? { deadline: selected.nextDayKey } : {}),
      purpose: 'expense_saving',
      recurringId: selected.recurringId,
    })
    setRecurringGoalPickerVisible(false)
    setGoalModalVisible(true)
  }
  const assetTypeLabel = (value: InvestmentAssetType) => t(`wealth.investment_asset_type_${value}` as never)
  const savingsGoals = goals.filter(({ goal }) => goal.pillar === 'savings')
  const provisioningReserve = reserves.find((reserve) => reserve.fund.kind === 'provisioning')
  const annualPlan = annualProvisioning.data
  // A1's smoothed model backs the "Gastos anuales" target: the plan total is
  // the default target and the pace is A1's heroQuota (the same number A1's
  // planning card shows); a user-rounded reserve target re-scales the pace
  // through quotaForTarget. Both cards share this one computation, so the
  // reserve card and the plan card can never show two different paces.
  const provisioningPace = (target: number) =>
    annualPlan
      ? reservePaceForTarget(target, annualPlan.yearPlan.total, annualPlan.heroQuota, annualPlan.obligations.map((obligation) => obligation.obligation), annualPlan.obligations, new Date())
      : 0
  // The plan card is a fundable placeholder: shown while A1 has split
  // obligations and no provisioning reserve exists yet.
  const provisioningPlanItems: SavingsCardItem[] =
    annualPlan && annualPlan.obligations.length > 0 && !provisioningReserve
      ? [{ kind: 'provisioningPlan' as const, target: annualPlan.yearPlan.total, pace: provisioningPace(annualPlan.yearPlan.total) }]
      : []
  const { sorted: orderedSavingsGoals, setOrder: setSavingsGoalOrder } = usePersistedOrder(
    'finance:wealth-goal-order:v1',
    [
      ...savingsGoals.map((progress) => ({ kind: 'goal' as const, progress })),
      ...reserves.map((reserve) => ({ kind: 'reserve' as const, reserve })),
      ...provisioningPlanItems,
    ],
    (item) =>
      item.kind === 'goal'
        ? String(item.progress.goal.id)
        : item.kind === 'reserve'
          ? `reserve-${String(item.reserve.fund.id)}`
          : 'reserve-provisioning-plan',
  )
  const savingsPriority = useWealthAllocationPriority('savings', savingsGoals.map(({ goal }) => String(goal.id)))
  const priorityLabels = { emergency_fund: t('finance.allocation_emergency_fund'), expense_saving: t('finance.allocation_expense_saving'), goal: t('finance.allocation_goal'), free: t('finance.allocation_free') }
  const selectedSavingsGoals = savingsPriority.selectedGoalIds
    .map((id) => savingsGoals.find(({ goal }) => String(goal.id) === id))
    .filter((goal): goal is GoalProgress => goal !== undefined)
  const childGroups = (parentGroupId?: InvestmentGroupId, depth = 0): ReactElement[] => groups.filter((group) => group.parentGroupId === parentGroupId).flatMap((group) => [
    <DataCard key={String(group.id)} title={group.name} leadingColor={PILLAR_COLORS.investment} style={{ marginLeft: depth * 16 }} />,
    ...childGroups(group.id, depth + 1),
  ])
  const totalAllocatedToGoals = useMemo(() => {
    let total = reserves.reduce((sum, reserve) => sum + reserve.fund.totalAllocated, 0);
    for (const g of savingsGoals) {
      total += g.current;
    }
    return total;
  }, [reserves, savingsGoals]);

  const freeSavings = Math.max(0, wealthTotals.savingsAccountsTotal - totalAllocatedToGoals);

  // DA2 summary drill-in: opens the same detail sheets as the full cards.
  const openSavingsItem = (item: SavingsCardItem) => {
    if (item.kind === 'reserve') {
      setSelectedReserve(item.reserve)
    } else if (item.kind === 'goal') {
      const { goal, current, remaining, percent, plannedMonthly, monthsLeft } = item.progress
      if (isGeneralSavingsGoal(goal)) {
        setGoalContribution({ goal, current, remaining, percent, plannedMonthly, monthsLeft })
      } else {
        setSelectedGoal({ goal, current, remaining, percent, plannedMonthly, monthsLeft })
      }
    }
  }

  // Shared by the full Resumen and the DA2 mobile summary (proposal §6.4 ①).
  const savingsTotalsCard = (
    <>
      {/* Top Savings Summary Card */}
      {wealthTotals.savingsAccountsTotal > 0 || orderedSavingsGoals.length > 0 ? (
        <View style={styles.topSummaryWrapper}>
          <View
            className="border-border bg-card"
            style={[
              styles.summaryCard,
              {
                ...shadow({ color: colors.shadow, opacity: 0.05, offsetY: 2, radius: 6, elevation: 2 }),
              },
            ]}
          >
            <View style={styles.summaryCol}>
              <Caption color="subtext" style={styles.summaryLabel}>
                {t('wealth.total_savings').toUpperCase()}
              </Caption>
              <Body className="text-text" style={styles.summaryTotalAmount}>
                {formatFinanceAmount(wealthTotals.savingsAccountsTotal)}
              </Body>
            </View>

            <View className="bg-border" style={styles.summaryDivider} />

            <View style={styles.summaryCol}>
              <Caption color="subtext" style={styles.summaryLabel}>
                {t('finance.allocated_to_goals').toUpperCase()}
              </Caption>
              <Body className="text-primary" style={styles.summaryTotalAmount}>
                {formatFinanceAmount(totalAllocatedToGoals)}
              </Body>
            </View>

            <View className="bg-border" style={styles.summaryDivider} />

            <View style={styles.summaryCol}>
              <Caption color="subtext" style={styles.summaryLabel}>
                {t('finance.free_savings').toUpperCase()}
              </Caption>
              <Body className="text-success" style={styles.summaryTotalAmount}>
                {formatFinanceAmount(freeSavings)}
              </Body>
            </View>
          </View>
        </View>
      ) : null}
    </>
  )

  // DA2 mobile summary ②: top-2 savings cards, one progress line each.
  // Tapping opens the same detail sheet as the full card (openSavingsItem).
  const summaryTopTwo = orderedSavingsGoals.slice(0, 2)
  const summaryItemKey = (item: SavingsCardItem): string =>
    item.kind === 'goal'
      ? String(item.progress.goal.id)
      : item.kind === 'reserve'
        ? `reserve-${String(item.reserve.fund.id)}`
        : 'reserve-provisioning-plan'
  const renderSummarySavingsItem = (item: SavingsCardItem) => {
    if (item.kind === 'provisioningPlan') {
      return (
        <View key={summaryItemKey(item)} style={styles.goalCardContainer}>
          <View
            className="border-border bg-card"
            style={[styles.itemCard, { ...shadowWithColor({ offsetY: 1, radius: 4, opacity: 0.04, elevation: 1 }, colors.shadow) }]}
          >
            <Body style={styles.itemTitle}>{t('wealth.reserve_kind_provisioning')}</Body>
            <Caption color="subtext">
              {`${formatFinanceAmount(item.target)} · ${t('wealth.annual_provisioning_monthly')}: ${formatFinanceAmount(item.pace)}`}
            </Caption>
          </View>
        </View>
      )
    }
    const title = item.kind === 'goal' ? item.progress.goal.name : item.reserve.fund.name
    const current = item.kind === 'goal' ? item.progress.current : item.reserve.fund.totalAllocated
    const target = item.kind === 'goal' ? item.progress.goal.targetAmount : item.reserve.fund.targetAmount
    const percent =
      item.kind === 'goal'
        ? Math.min(100, Math.round(item.progress.percent))
        : target > 0
          ? Math.min(100, Math.round((current / target) * 100))
          : 0
    const showTarget = item.kind !== 'goal' || (!isGeneralSavingsGoal(item.progress.goal) && target > 0)
    return (
      <View key={summaryItemKey(item)} style={styles.goalCardContainer}>
        <TouchableOpacity
          activeOpacity={0.75}
          onPress={() => openSavingsItem(item)}
          accessibilityRole="button"
          accessibilityLabel={title}
          className="border-border bg-card"
          style={[styles.itemCard, { ...shadowWithColor({ offsetY: 1, radius: 4, opacity: 0.04, elevation: 1 }, colors.shadow) }]}
        >
          <Body style={styles.itemTitle}>{title}</Body>
          <Caption color="subtext">
            {showTarget
              ? `${formatFinanceAmount(current)} / ${formatFinanceAmount(target)} · ${percent}%`
              : formatFinanceAmount(current)}
          </Caption>
          {showTarget ? (
            <View style={styles.progressContainer}>
              <View className="bg-border" style={styles.track}>
                <View className="bg-primary" style={[styles.bar, { width: `${percent}%` }]} />
              </View>
            </View>
          ) : null}
        </TouchableOpacity>
      </View>
    )
  }

  if (isLoading) {
    return <ScreenSkeleton rows={4} />;
  }

  return (
    <View style={{ flex: 1 }}>
      <SwipeableTabs activeIndex={wealthTabIndex} onChangeTab={handleWealthTabChange}>
        {/* ─── Resumen tab: Ahorros + Inversiones ─── */}
        <SwipeableTabs.Screen title={t('wealth.summary')}>
          <Screen scrollable keyboardAware bottomOffset={79} safeAreaEdges={['left', 'right']}>
            {isSummary && !showFull ? (
              <>
                {savingsTotalsCard}
                {summaryTopTwo.length > 0 ? (
                  summaryTopTwo.map(renderSummarySavingsItem)
                ) : (
                  <View style={styles.emptyContainer}>
                    <EmptyState
                      title={t('wealth.no_goals')}
                      actionLabel={t('wealth.add_goal')}
                      onAction={openGoalCreate}
                    />
                  </View>
                )}
                <View style={styles.goalList}>
                  <TouchableOpacity
                    activeOpacity={0.75}
                    onPress={() => setShowFull(true)}
                    accessibilityRole="button"
                    accessibilityLabel={t('wealth.investments')}
                    className="border-border bg-card"
                    style={[styles.itemCard, { ...shadowWithColor({ offsetY: 1, radius: 4, opacity: 0.04, elevation: 1 }, colors.shadow) }]}
                  >
                    <Body style={styles.itemTitle}>{t('wealth.investments').toUpperCase()}</Body>
                    <Caption color="subtext">
                      {t('wealth.investment_summary_line', {
                        count: assets.length,
                        amount: formatFinanceAmount(wealthTotals.investmentAccountsTotal),
                      })}
                    </Caption>
                  </TouchableOpacity>
                </View>
                <View style={styles.summaryToggleRow}>
                  <Button
                    label={t('finance.view_all')}
                    variant="primary"
                    fullWidth
                    onPress={() => setShowFull(true)}
                    accessibilityLabel={t('finance.view_all')}
                  />
                </View>
              </>
            ) : (
              <>
                {isSummary ? (
                  <View style={styles.summaryToggleRow}>
                    <Button
                      label={t('finance.view_less')}
                      variant="secondary"
                      fullWidth={false}
                      onPress={() => setShowFull(false)}
                      accessibilityLabel={t('finance.view_less')}
                    />
                  </View>
                ) : null}
                <View style={isDesktop ? styles.desktopColumns : undefined}>
                  <View style={isDesktop ? styles.desktopMain : undefined}>
            {annualProvisioning.data && annualProvisioning.data.obligations.length > 0 ? <AnnualProvisioningCard data={annualProvisioning.data} onTopUp={(amount) => { setTopUpPrefill(amount); if (provisioningReserve) setTopUpReserve(provisioningReserve) }} /> : null}
            {savingsTotalsCard}

            {/* Savings Goals Section Header */}
            <View style={styles.sectionHeader}>
              <Micro color="subtext" style={styles.sectionTitle}>
                {t('wealth.savings').toUpperCase()}
              </Micro>
              <Button
                label={`+ ${t('wealth.add_goal')}`}
                variant="secondary"
                fullWidth={false}
                onPress={openGoalCreate}
              />
            </View>

            {orderedSavingsGoals.length === 0 ? (
              <View style={styles.emptyContainer}>
                <EmptyState
                  title={t('wealth.no_goals')}
                  actionLabel={t('wealth.add_goal')}
                  onAction={openGoalCreate}
                />
              </View>
            ) : (
              <View style={styles.goalList}>
                <SortableList
                  data={orderedSavingsGoals}
                  itemHeight={(item) =>
                    item.kind === 'reserve' ||
                    item.kind === 'provisioningPlan' ||
                    (item.kind === 'goal' &&
                      !isGeneralSavingsGoal(item.progress.goal) &&
                      item.progress.goal.targetAmount > 0)
                      ? 155
                      : 118
                  }
                  keyExtractor={(item) =>
                    item.kind === 'goal'
                      ? String(item.progress.goal.id)
                      : item.kind === 'reserve'
                        ? `reserve-${String(item.reserve.fund.id)}`
                        : 'reserve-provisioning-plan'
                  }
                  onReorder={setSavingsGoalOrder}
                  renderItem={(item: SavingsCardItem) => {
                    if (item.kind === 'reserve') {
                      const { fund } = item.reserve;
                      const isProvisioning = fund.kind === 'provisioning';
                      const pace = isProvisioning ? provisioningPace(fund.targetAmount) : 0;
                      const percent =
                        fund.targetAmount > 0
                          ? (fund.totalAllocated / fund.targetAmount) * 100
                          : 0;
                      const remaining = Math.max(0, fund.targetAmount - fund.totalAllocated);

                      return (
                        <View style={styles.goalCardContainer}>
                            <TouchableOpacity
                              activeOpacity={0.75}
                              onPress={() => setSelectedReserve(item.reserve)}
                              className="border-border bg-card"
                              style={[
                                styles.itemCard,
                                {
                                  ...shadow({ color: colors.shadow, opacity: 0.04, offsetY: 1, radius: 4, elevation: 1 }),
                                },
                              ]}
                            >
                            {/* Card Header */}
                            <View style={styles.cardHeader}>
                              <View style={styles.headerLeft}>
                                <View style={{ marginRight: 2 }}>
                                  <GripVertical size={18} color={colors.subtext} />
                                </View>
                                <View
                                  className="bg-primary-soft"
                                  style={styles.iconBadge}
                                >
                                  {isProvisioning ? <CalendarClock size={16} color={colors.primary} /> : <PiggyBank size={16} color={colors.primary} />}
                                </View>
                                <Body style={styles.itemTitle}>{fund.name}</Body>
                                <Badge
                                  tone={fund.totalAllocated >= fund.targetAmount && fund.targetAmount > 0 ? 'success' : 'primary'}
                                  label={t(`wealth.reserve_kind_${fund.kind}`)}
                                />
                              </View>

                              <View style={styles.headerActions}>
                                <IconButton
                                  icon={<PiggyBank size={15} />}
                                  tone="edit"
                                  accessibilityLabel={t('wealth.emergency_fund_topup_button')}
                                  onPress={() => { setTopUpPrefill(undefined); setTopUpReserve(item.reserve) }}
                                  style={styles.actionButton}
                                />
                              </View>
                            </View>
                            {isProvisioning ? <Button
                              label={t('wealth.emergency_withdrawal')}
                              variant="secondary"
                              fullWidth={false}
                              onPress={() => setWithdrawalReserve(item.reserve)}
                            /> : null}

                            {/* Metrics Grid */}
                            <View style={styles.metricsGrid}>
                              {/* 1. Ahorrado */}
                              <View style={styles.metricCell}>
                                <Caption color="subtext" style={styles.metricLabel}>
                                  {t('wealth.current').toUpperCase()}
                                </Caption>
                                <Body className="text-primary" style={[styles.metricValue, { fontWeight: '700' }]}>
                                  {formatFinanceAmount(fund.totalAllocated)}
                                </Body>
                              </View>

                              {/* 2. Objetivo */}
                              <View style={styles.metricCell}>
                                <Caption color="subtext" style={styles.metricLabel}>
                                  {t('wealth.target').toUpperCase()}
                                </Caption>
                                <Body className="text-text" style={[styles.metricValue, { fontWeight: '600' }]}>
                                  {fund.targetAmount > 0 ? formatFinanceAmount(fund.targetAmount) : '—'}
                                </Body>
                              </View>

                              {/* 3. Restante */}
                              <View style={styles.metricCell}>
                                <Caption color="subtext" style={styles.metricLabel}>
                                  {t('wealth.remaining').toUpperCase()}
                                </Caption>
                                <Body className="text-subtext" style={[styles.metricValue, { fontWeight: '600' }]}>
                                  {fund.targetAmount > 0 ? (remaining === 0 ? t('finance.all_funded') : formatFinanceAmount(remaining)) : '—'}
                                </Body>
                              </View>
                            </View>

                            {/* Provisioning pace line (A1 smoothed quota) */}
                            {isProvisioning && pace > 0 ? (
                              <View style={styles.progressFooter}>
                                <Caption color="subtext">
                                  {`${t('wealth.annual_provisioning_monthly')}: ${formatFinanceAmount(pace)}`}
                                </Caption>
                                {annualPlan?.ledgerLines.some((line) => line.purpose === 'reserve_withdrawal' && line.reserveId === fund.id) ? <Caption className="text-action-edit">{t('wealth.emergency_withdrawal_pace_reduced')}</Caption> : null}
                              </View>
                            ) : null}

                            {/* Progress bar */}
                            {fund.targetAmount > 0 ? (
                              <View style={styles.progressContainer}>
                                <View className="bg-border" style={styles.track}>
                                  <View
                                    className="bg-primary"
                                    style={[styles.bar, { width: `${Math.min(100, Math.round(percent))}%` }]}
                                  />
                                </View>
                                 <View style={styles.progressFooter}>
                                   <Caption color="subtext">
                                     {`${Math.round(percent)}% · ${formatFinanceAmount(fund.totalAllocated)} / ${formatFinanceAmount(fund.targetAmount)}`}
                                   </Caption>
                                 </View>
                               </View>
                             ) : null}

                             {/* Next-due draw-down offer (Scope 2, Open Q1a): shown
                                 only when a payment for an installment already exists;
                                 confirming reduces the plan book, never auto-posts. */}
                              {isProvisioning && annualProvisioning.data ? (
                                <View className="border-border" style={styles.drawOfferList}>
                                 {annualProvisioning.data.obligations.map((obligation) => {
                                   const payment =
                                     obligation.children
                                       .map((child) => findPaymentForRecurring(child.id, wealthTransactions))
                                       .find(Boolean)
                                     ?? findPaymentForRecurring(obligation.parent.id, wealthTransactions);
                                   if (!payment || Math.abs(payment.amount) <= 0) return null;
                                   // Scope 3: an under-covered obligation draws only the covered
                                   // amount; at covered = 0 the offer is not actionable (the
                                   // payment stands as paid from the account, nothing to draw).
                                    const offer = drawdownOfferFor(obligation.cycle, payment.amount);
                                    const accountName = wealthAccountNames.get(String(payment.accountId)) ?? '—';
                                    const flag = provisioningFlagFor(obligation.cycle);
                                    return (
                                      <View key={`draw-${obligation.parent.id}`} style={styles.drawOfferRow}>
                                        <View style={styles.drawOfferInfo}>
                                          <Caption color="subtext" style={styles.metricLabel}>
                                            {t('wealth.reserve_draw_down_due').toUpperCase()}
                                          </Caption>
                                          <Body className="text-text" style={[styles.metricValue, { fontWeight: '600' }]}>{obligation.parent.name}</Body>
                                          {flag ? <Badge tone={flag.tone} label={formatFinanceAmount(flag.gap)} /> : null}
                                        </View>
                                        <View style={styles.drawOfferActions}>
                                          {offer.noCoverage ? (
                                            <Button
                                              label={t('wealth.reserve_draw_down_no_coverage')}
                                              variant="secondary"
                                              fullWidth={false}
                                              disabled
                                            />
                                          ) : (
                                            <Button
                                              label={`${t('wealth.reserve_draw_down')} · ${formatFinanceAmount(offer.amount)}`}
                                              variant="secondary"
                                              fullWidth={false}
                                              onPress={() => {
                                                const message = [
                                                  t('wealth.reserve_draw_down_confirm_body', { name: obligation.parent.name, amount: formatFinanceAmount(offer.amount) }),
                                                  ...(offer.remainder > 0
                                                    ? [t('wealth.reserve_draw_down_partial_remainder', { remainder: formatFinanceAmount(offer.remainder), account: accountName })]
                                                    : []),
                                                ].join('\n');
                                                Alert.alert(
                                                  t('wealth.reserve_draw_down_confirm_title'),
                                                  message,
                                                  [
                                                    { text: t('common.cancel'), style: 'cancel' },
                                                    {
                                                      text: t('common.confirm'),
                                                      onPress: () => {
                                                        void drawDownFromReserve({
                                                          emergencyFundId: fund.id,
                                                          amount: offer.amount,
                                                          recurringId: String(payment.recurringId ?? obligation.parent.id),
                                                          transactionId: String(payment.id),
                                                        }).then(reload);
                                                      },
                                                    },
                                                  ],
                                                );
                                              }}
                                            />
                                          )}
                                          {flag ? (
                                            <Button
                                              label={t('wealth.reserve_top_up')}
                                              variant="secondary"
                                              fullWidth={false}
                                              onPress={() => { setTopUpPrefill(flag.gap); setTopUpReserve(item.reserve) }}
                                            />
                                          ) : null}
                                        </View>
                                      </View>
                                    );
                                 })}
                               </View>
                             ) : null}
                           </TouchableOpacity>
                        </View>
                      );
                    }

                    if (item.kind === 'provisioningPlan') {
                      return (
                        <View style={styles.goalCardContainer}>
                          <View
                            className="border-border bg-card"
                            style={[
                              styles.itemCard,
                              {
                                ...shadow({ color: colors.shadow, opacity: 0.04, offsetY: 1, radius: 4, elevation: 1 }),
                              },
                            ]}
                          >
                            {/* Card Header */}
                            <View style={styles.cardHeader}>
                              <View style={styles.headerLeft}>
                                <View style={{ marginRight: 2 }}>
                                  <GripVertical size={18} color={colors.subtext} />
                                </View>
                                <View
                                  className="bg-primary-soft"
                                  style={styles.iconBadge}
                                >
                                  <CalendarClock size={16} color={colors.primary} />
                                </View>
                                <Body style={styles.itemTitle}>{t('wealth.reserve_kind_provisioning')}</Body>
                                <Badge tone="primary" label={t('wealth.reserve_kind_provisioning')} />
                              </View>

                              <View style={styles.headerActions}>
                                <Button
                                  label={t('wealth.reserve_create_cta')}
                                  variant="secondary"
                                  fullWidth={false}
                                  onPress={() => {
                                    void createReserve({
                                      name: t('wealth.reserve_kind_provisioning'),
                                      targetAmount: item.target,
                                      kind: 'provisioning',
                                    }).then(reload);
                                  }}
                                />
                              </View>
                            </View>

                            {/* Metrics Grid */}
                            <View style={styles.metricsGrid}>
                              <View style={styles.metricCell}>
                                <Caption color="subtext" style={styles.metricLabel}>
                                  {t('wealth.annual_provisioning_total').toUpperCase()}
                                </Caption>
                                <Body className="text-text" style={[styles.metricValue, { fontWeight: '600' }]}>
                                  {formatFinanceAmount(item.target)}
                                </Body>
                              </View>

                              <View style={styles.metricCell}>
                                <Caption color="subtext" style={styles.metricLabel}>
                                  {t('wealth.annual_provisioning_monthly').toUpperCase()}
                                </Caption>
                                <Body className="text-primary" style={[styles.metricValue, { fontWeight: '600' }]}>
                                  {formatFinanceAmount(item.pace)}
                                </Body>
                              </View>
                            </View>
                          </View>
                        </View>
                      );
                    }

                    const { goal, current, remaining, percent, plannedMonthly, monthsLeft } =
                      item.progress;
                    const isGeneral = isGeneralSavingsGoal(goal);
                    const ratio =
                      goal.targetAmount > 0
                        ? Math.min(1, Math.max(0, current / goal.targetAmount))
                        : 0;

                    return (
                      <View key={String(goal.id)} style={styles.goalCardContainer}>
                        <TouchableOpacity
                          activeOpacity={0.75}
                          onPress={() =>
                            isGeneral
                              ? setGoalContribution({
                                  goal,
                                  current,
                                  remaining,
                                  percent,
                                  plannedMonthly,
                                  monthsLeft,
                                })
                              : setSelectedGoal({
                                  goal,
                                  current,
                                  remaining,
                                  percent,
                                  plannedMonthly,
                                  monthsLeft,
                                })
                          }
                          className="border-border bg-card"
                          style={[
                            styles.itemCard,
                            {
                              ...shadow({ color: colors.shadow, opacity: 0.04, offsetY: 1, radius: 4, elevation: 1 }),
                            },
                          ]}
                        >
                          {/* Card Header */}
                          <View style={styles.cardHeader}>
                            <View style={styles.headerLeft}>
                              <View style={{ marginRight: 2 }}>
                                <GripVertical size={18} color={colors.subtext} />
                              </View>
                              <View
                                className="bg-input-bg"
                                style={styles.iconBadge}
                              >
                                <PiggyBank size={16} color={colors.text} />
                              </View>
                              <Body style={styles.itemTitle}>{goal.name}</Body>
                              {isGeneral ? (
                                <Badge tone="neutral" label={t('finance.allocation_free')} />
                              ) : (
                                <Badge
                                  tone={current >= goal.targetAmount && goal.targetAmount > 0 ? 'success' : 'neutral'}
                                  label={goal.purpose === 'expense_saving' ? t('finance.allocation_expense_saving') : t('finance.allocation_goal')}
                                />
                              )}
                            </View>

                            <View style={styles.headerActions}>
                              <IconButton
                                icon={<PiggyBank size={15} />}
                                tone="edit"
                                accessibilityLabel={t('wealth.goal_contribution_button')}
                                onPress={() =>
                                  setGoalContribution({
                                    goal,
                                    current,
                                    remaining,
                                    percent,
                                    plannedMonthly,
                                    monthsLeft,
                                  })
                                }
                                style={styles.actionButton}
                              />
                            </View>
                          </View>

                          {/* Metrics Grid */}
                          <View style={styles.metricsGrid}>
                            {/* 1. Ahorrado */}
                            <View style={styles.metricCell}>
                              <Caption color="subtext" style={styles.metricLabel}>
                                {t('wealth.current').toUpperCase()}
                              </Caption>
                              <Body className="text-text" style={[styles.metricValue, { fontWeight: '700' }]}>
                                {formatFinanceAmount(current)}
                              </Body>
                            </View>

                            {/* 2. Objetivo */}
                            <View style={styles.metricCell}>
                              <Caption color="subtext" style={styles.metricLabel}>
                                {t('wealth.target').toUpperCase()}
                              </Caption>
                              <Body className="text-subtext" style={[styles.metricValue, { fontWeight: '600' }]}>
                                {!isGeneral && goal.targetAmount > 0
                                  ? formatFinanceAmount(goal.targetAmount)
                                  : '—'}
                              </Body>
                            </View>

                            {/* 3. Restante */}
                            <View style={styles.metricCell}>
                              <Caption color="subtext" style={styles.metricLabel}>
                                {t('wealth.remaining').toUpperCase()}
                              </Caption>
                              <Body className={isGeneral ? 'text-subtext' : remaining === 0 ? 'text-success' : 'text-primary'} style={[styles.metricValue, { fontWeight: '600' }]}>
                                {!isGeneral && goal.targetAmount > 0
                                  ? (remaining === 0 ? t('finance.all_funded') : formatFinanceAmount(remaining))
                                  : '—'}
                              </Body>
                            </View>
                          </View>

                          {/* Progress bar */}
                          {!isGeneral && goal.targetAmount > 0 ? (
                            <View style={styles.progressContainer}>
                              <View className="bg-border" style={styles.track}>
                                <View
                                  className={current >= goal.targetAmount ? 'bg-success' : 'bg-primary'}
                                  style={[styles.bar, { width: `${Math.min(100, Math.round(percent))}%` }]}
                                />
                              </View>
                              <View style={styles.progressFooter}>
                                <Caption color="subtext">
                                  {`${Math.round(percent)}% · ${formatFinanceAmount(current)} / ${formatFinanceAmount(goal.targetAmount)}`}
                                </Caption>
                                {monthsLeft ? (
                                  <Caption color="subtext">
                                    {`${monthsLeft} ${t('wealth.goal_months_left').toLowerCase()}`}
                                  </Caption>
                                ) : null}
                              </View>
                            </View>
                          ) : null}
                        </TouchableOpacity>
                      </View>
                    );
                  }}
                />
              </View>
            )}
                  </View>
                  <View style={isDesktop ? styles.desktopRail : undefined}>
            {/* Investments Section */}
            {wealthTotals.investmentAccountsTotal > 0 || assets.length > 0 ? (
              <View style={styles.topSummaryWrapper}>
                <View
                  className="border-border bg-card"
                  style={[
                    styles.summaryCard,
                    {
                      ...shadow({ color: colors.shadow, opacity: 0.05, offsetY: 2, radius: 6, elevation: 2 }),
                    },
                  ]}
                >
                  <View style={styles.summaryCol}>
                    <Caption color="subtext" style={styles.summaryLabel}>
                      {t('wealth.total_investments').toUpperCase()}
                    </Caption>
                    <Body className="text-text" style={styles.summaryTotalAmount}>
                      {formatFinanceAmount(wealthTotals.investmentAccountsTotal)}
                    </Body>
                  </View>

                  <View className="bg-border" style={styles.summaryDivider} />

                  <View style={styles.summaryCol}>
                    <Caption color="subtext" style={styles.summaryLabel}>
                      {t('finance.active_assets').toUpperCase()}
                    </Caption>
                    <Body className="text-primary" style={styles.summaryTotalAmount}>
                      {assets.length}
                    </Body>
                  </View>
                </View>
              </View>
            ) : null}

            <View style={styles.sectionHeader}>
              <Micro color="subtext" style={styles.sectionTitle}>
                {t('wealth.investments').toUpperCase()}
              </Micro>
              <Button
                label={`+ ${t('wealth.add_asset')}`}
                variant="secondary"
                fullWidth={false}
                onPress={() => setAssetModalVisible(true)}
              />
            </View>

            {assets.length === 0 ? (
              <View style={styles.emptyContainer}>
                <EmptyState
                  title={t('wealth.no_assets')}
                  actionLabel={`+ ${t('wealth.add_asset')}`}
                  onAction={() => setAssetModalVisible(true)}
                />
              </View>
            ) : (
              <View style={styles.cardGrid}>
                {assets.map((asset) => (
                    <View
                      key={String(asset.id)}
                      className="border-border bg-card"
                      style={[
                        styles.itemCard,
                        {
                          ...shadow({ color: colors.shadow, opacity: 0.04, offsetY: 1, radius: 4, elevation: 1 }),
                          width: '100%',
                        },
                      ]}
                    >
                    {/* Header */}
                    <View style={styles.cardHeader}>
                      <View style={styles.headerLeft}>
                        <View
                          className="bg-input-bg"
                          style={styles.iconBadge}
                        >
                          <TrendingUp size={16} color={colors.primary} />
                        </View>
                        <Body style={styles.itemTitle}>{asset.name}</Body>
                        <Badge
                          tone={asset.isActive ? 'neutral' : 'neutral'}
                          label={!asset.isActive ? t('common.archived') : assetTypeLabel(asset.assetType)}
                        />
                      </View>

                      {asset.isActive ? (
                        <View style={styles.headerActions}>
                          <IconButton
                            icon={<Archive size={15} />}
                            tone="neutral"
                            onPress={() => void updateAsset(asset.id, { isActive: false })}
                            accessibilityLabel={t('wealth.deactivate_asset')}
                            style={styles.actionButton}
                          />
                        </View>
                      ) : null}
                    </View>

                    {/* Metrics Grid */}
                    <View style={styles.metricsGrid}>
                      <View style={styles.metricCell}>
                        <Caption color="subtext" style={styles.metricLabel}>
                          {t('wealth.current').toUpperCase()}
                        </Caption>
                        <Body className="text-text" style={[styles.metricValue, { fontWeight: '700' }]}>
                          {formatFinanceAmount(assetContributions[String(asset.id)] ?? 0)}
                        </Body>
                      </View>

                      <View style={styles.metricCell}>
                        <Caption color="subtext" style={styles.metricLabel}>
                          {t('wealth.asset_symbol').toUpperCase()}
                        </Caption>
                        <Body className="text-subtext" style={[styles.metricValue, { fontWeight: '500' }]}>
                          {asset.symbol || '—'}
                        </Body>
                      </View>

                      <View style={styles.metricCell}>
                        <Caption color="subtext" style={styles.metricLabel}>
                          {t('wealth.asset_provider').toUpperCase()}
                        </Caption>
                        <Body className="text-subtext" style={[styles.metricValue, { fontWeight: '500' }]}>
                          {asset.provider || '—'}
                        </Body>
                      </View>
                    </View>
                  </View>
                ))}
              </View>
            )}
                  </View>
                </View>
              </>
            )}
          </Screen>
        </SwipeableTabs.Screen>

        {/* ─── Configuración tab: Prioridad de distribución + Gestión de inversiones ─── */}
        <SwipeableTabs.Screen title={t('wealth.configuration')}>
          <Screen scrollable keyboardAware bottomOffset={79} safeAreaEdges={['left', 'right']}>
            <View style={styles.prioritySection}>
              <View style={styles.priorityHeader}>
                <Micro color="subtext" style={styles.sectionTitle}>{t('finance.allocation_priority').toUpperCase()}</Micro>
                <Button label={`+ ${t('finance.add_priority_goal')}`} variant="secondary" fullWidth={false} onPress={() => setGoalPriorityPickerVisible(true)} />
              </View>
              <SortableList
                data={savingsPriority.priority}
                itemHeight={42}
                keyExtractor={(item) => item}
                onReorder={(keys) => savingsPriority.setPriority(keys as typeof savingsPriority.priority)}
                renderItem={(item, _isDragging, index) => <View className="bg-card border-border" style={styles.priorityRow}><Body style={styles.priorityNumber}>{index + 1}.</Body><Body>{priorityLabels[item]}</Body></View>}
              />
              <Micro color="subtext" style={styles.subsectionTitle}>{t('finance.allocation_selected_goals').toUpperCase()}</Micro>
              {selectedSavingsGoals.length > 0 ? <SortableList
                data={selectedSavingsGoals as GoalProgress[]}
                itemHeight={42}
                keyExtractor={({ goal }) => String(goal.id)}
                onReorder={savingsPriority.setSelectedGoalIds}
                renderItem={({ goal }, _isDragging, index) => <View className="bg-card border-border" style={styles.priorityRow}><Body style={styles.priorityNumber}>{index + 1}.</Body><Body style={{ flex: 1 }}>{goal.name}</Body><Pressable onPress={() => savingsPriority.removeGoal(String(goal.id))}><Micro color="subtext">{t('common.delete')}</Micro></Pressable></View>}
              /> : <Body color="subtext">{t('finance.allocation_no_goals_selected')}</Body>}
            </View>

            <View style={styles.sectionHeader}>
              <Micro color="subtext" style={styles.sectionTitle}>{t('wealth.investments').toUpperCase()}</Micro>
              <Button label={`+ ${t('wealth.add_group')}`} variant="secondary" fullWidth={false} onPress={() => setGroupModalVisible(true)} />
            </View>

            <View style={styles.cardGrid}>
              {childGroups()}
            </View>
          </Screen>
        </SwipeableTabs.Screen>
      </SwipeableTabs>

      <GoalFormModal visible={goalModalVisible} onClose={() => { setGoalModalVisible(false); setEditingGoal(null) }} onSuccess={reload} form={goalForm} />
      {topUpReserve ? <EmergencyFundTopUpSheet
        visible
        onClose={() => setTopUpReserve(null)}
        savingsAccounts={availableSavingsAccounts}
        currentAllocations={topUpReserve.allocations}
        targetAmount={topUpReserve.fund.targetAmount}
        totalAllocated={topUpReserve.fund.totalAllocated}
        prefillAmount={topUpPrefill}
        onTopUp={(amount, selection: EmergencyFundAccountSelection) => {
          void topUpEmergencyFund({ emergencyFundId: topUpReserve.fund.id, amount, selection })
        }}
      /> : null}
      {selectedReserve ? <EmergencyFundDetailSheet
        visible
        onClose={() => setSelectedReserve(null)}
        fund={selectedReserve.fund}
        allocations={selectedReserve.allocations}
        savingsAccounts={savingsAccounts}
        onUpdate={async (data) => { await updateEmergencyFund({ emergencyFundId: selectedReserve.fund.id, ...data }); await reload() }}
         onDelete={async () => { await deactivateEmergencyFund(selectedReserve.fund.id); setSelectedReserve(null); await reload() }}
         onEmergencyWithdrawal={() => { setSelectedReserve(null); setWithdrawalReserve(selectedReserve) }}
         ledgerLines={annualProvisioning.data?.ledgerLines.filter((line) => line.reserveId === selectedReserve.fund.id)}
         provisioning={annualProvisioning.data}
         transactions={wealthTransactions.map((transaction) => ({ id: String(transaction.id), name: transaction.name }))}
       /> : null}
       {withdrawalReserve ? <EmergencyWithdrawalSheet
         visible
         onClose={() => setWithdrawalReserve(null)}
         fund={withdrawalReserve.fund}
         allocations={withdrawalReserve.allocations}
         accounts={savingsAccounts}
         ledgerLines={annualProvisioning.data?.ledgerLines ?? []}
         provisioning={annualProvisioning.data}
         onComplete={async () => { await reload() }}
       /> : null}
      <Sheet visible={goalTypeSheetVisible} onClose={() => setGoalTypeSheetVisible(false)} title={t('finance.goals_add')} mode="list">
        <SheetSection label={t('finance.goal_type_label')}>
          <View style={{ gap: 8 }}>
            <Button label={t('finance.allocation_goal')} variant="secondary" onPress={() => createFreeGoal('goal')} />
            <Button label={t('finance.goal_emergency_fund')} variant="secondary" disabled={reserves.some((reserve) => reserve.fund.kind === 'emergency')} onPress={() => createFreeGoal('emergency_fund')} />
            <Button label={t('finance.goal_from_recurring')} variant="secondary" disabled={recurrings.length === 0} onPress={() => { setGoalTypeSheetVisible(false); setRecurringGoalPickerVisible(true) }} />
            {recurrings.length === 0 ? <Body color="subtext">{t('finance.goal_recurring_empty')}</Body> : null}
          </View>
        </SheetSection>
      </Sheet>
      <PickerSheet<string>
        visible={recurringGoalPickerVisible}
        onClose={() => setRecurringGoalPickerVisible(false)}
        title={t('finance.goal_select_recurring')}
        options={recurringOptions}
        onChange={(value) => { if (value) createFromRecurring(value) }}
      />
      <PickerSheet<string>
        visible={goalPriorityPickerVisible}
        onClose={() => setGoalPriorityPickerVisible(false)}
        title={t('finance.add_priority_goal')}
        options={savingsGoals.filter(({ goal }) => !savingsPriority.selectedGoalIds.includes(String(goal.id))).map(({ goal }) => ({ value: String(goal.id), label: goal.name }))}
        onChange={(value) => { if (value) savingsPriority.addGoal(value); setGoalPriorityPickerVisible(false) }}
      />
      <GoalDetailSheet
        visible={selectedGoal !== null}
        onClose={() => setSelectedGoal(null)}
        onEdit={() => {
          if (!selectedGoal) return
          if (isGeneralSavingsGoal(selectedGoal.goal)) return
          setEditingGoal(selectedGoal.goal)
          setSelectedGoal(null)
          setGoalModalVisible(true)
        }}
        onDelete={() => {
          if (!selectedGoal) return
          if (isGeneralSavingsGoal(selectedGoal.goal)) return
          const goalId = String(selectedGoal.goal.id)
          setSelectedGoal(null)
          void deleteGoal(goalId)
        }}
        progress={selectedGoal}
      />
      {goalContribution ? <GoalContributionSheet
        visible
        onClose={() => setGoalContribution(null)}
        goalName={goalContribution.goal.name}
        savingsAccounts={availableSavingsAccounts}
        targetAmount={goalContribution.goal.targetAmount}
        currentAmount={goalContribution.current}
        onContribute={(amount, selection) => { void contributeToGoal({ goalId: String(goalContribution.goal.id), goalName: goalContribution.goal.name, amount, selection }).then(reload) }}
      /> : null}
      <Sheet visible={assetModalVisible} onClose={() => setAssetModalVisible(false)} title={t('wealth.add_asset')} mode="edit" footerActions={{ save: { label: t('common.create'), disabled: !assetName.trim(), onPress: () => { void createAsset({ name: assetName.trim(), assetType: assetType as InvestmentAssetType, ...(assetSymbol.trim() ? { symbol: assetSymbol.trim() } : {}), ...(assetProvider.trim() ? { provider: assetProvider.trim() } : {}), ...(assetGroup ? { parentGroupId: assetGroup } : {}) }).then(() => { setAssetName(''); setAssetSymbol(''); setAssetProvider(''); setAssetGroup(undefined); setAssetModalVisible(false) }) } } }}>
        <SheetSection label={t('wealth.asset_name')}><Input value={assetName} onChangeText={setAssetName} placeholder={t('wealth.asset_name')} /></SheetSection>
        <SheetSection label={t('wealth.asset_type')}><ChipGroup options={assetTypes} value={assetType as InvestmentAssetType} onChange={setAssetType} /></SheetSection>
        <SheetSection label={t('wealth.asset_symbol')}><Input value={assetSymbol} onChangeText={setAssetSymbol} placeholder={t('wealth.asset_symbol')} /></SheetSection>
        <SheetSection label={t('wealth.asset_provider')}><Input value={assetProvider} onChangeText={setAssetProvider} placeholder={t('wealth.asset_provider')} /></SheetSection>
        <SheetSection label={t('wealth.asset_group')}><Button label={groups.find((group) => group.id === assetGroup)?.name ?? t('common.none')} variant="secondary" onPress={() => setGroupPickerVisible(true)} /></SheetSection>
      </Sheet>
      <Sheet visible={groupModalVisible} onClose={() => setGroupModalVisible(false)} title={t('wealth.add_group')} mode="edit" footerActions={{ save: { label: t('common.create'), disabled: !groupName.trim(), onPress: () => { void createGroup(groupName, groupParent).then(() => { setGroupName(''); setGroupParent(undefined); setGroupModalVisible(false) }) } } }}>
        <SheetSection label={t('wealth.group_name')}><Input value={groupName} onChangeText={setGroupName} placeholder={t('wealth.group_name')} /></SheetSection>
        <SheetSection label={t('wealth.asset_group')}><Button label={groups.find((group) => group.id === groupParent)?.name ?? t('common.none')} variant="secondary" onPress={() => setGroupParentPickerVisible(true)} /></SheetSection>
      </Sheet>
      <PickerSheet<InvestmentGroupId> visible={groupPickerVisible} onClose={() => setGroupPickerVisible(false)} title={t('wealth.asset_group')} options={groups.map((group) => ({ value: group.id, label: group.name }))} value={assetGroup} onChange={(value) => { setAssetGroup(value); setGroupPickerVisible(false) }} />
      <PickerSheet<InvestmentGroupId> visible={groupParentPickerVisible} onClose={() => setGroupParentPickerVisible(false)} title={t('wealth.asset_group')} options={groups.map((group) => ({ value: group.id, label: group.name }))} value={groupParent} onChange={(value) => { setGroupParent(value); setGroupParentPickerVisible(false) }} />
    </View>
  )
}

function recurringFrequencyLabel(r: { frequency: string; interval?: number }): string {
  if (r.frequency === 'intervalMonths') return t('finance.frequency_intervalMonths').replace('N', String(r.interval ?? 2))
  if (r.frequency === 'intervalYears') return t('finance.frequency_intervalYears').replace('N', String(r.interval ?? 2))
  return t(`finance.frequency_${r.frequency}` as never)
}

const styles = StyleSheet.create({
  topSummaryWrapper: {
    paddingHorizontal: 12,
    marginBottom: 12,
  },
  summaryCard: {
    borderWidth: 1,
    borderRadius: 16,
    padding: 16,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  summaryCol: {
    flex: 1,
    gap: 4,
  },
  summaryLabel: {
    fontSize: 10,
    fontWeight: '600',
    letterSpacing: 0.4,
  },
  summaryDivider: {
    width: 1,
    height: 36,
    marginHorizontal: 8,
  },
  summaryTotalAmount: {
    fontSize: 18,
    fontWeight: '800',
  },
  itemCard: {
    borderWidth: 1,
    borderRadius: 14,
    padding: 16,
    gap: 12,
  },
  cardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: 8,
  },
  headerLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flexWrap: 'wrap',
    flex: 1,
  },
  iconBadge: {
    width: 28,
    height: 28,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  itemTitle: {
    fontSize: 16,
    fontWeight: '700',
  },
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  actionButton: {
    width: 32,
    height: 32,
  },
  metricsGrid: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    gap: 12,
  },
  metricCell: {
    flex: 1,
    gap: 3,
  },
  metricLabel: {
    fontSize: 11,
    fontWeight: '600',
    letterSpacing: 0.3,
  },
  metricValue: {
    fontSize: 15,
    marginTop: 1,
  },
  progressContainer: {
    gap: 6,
    marginTop: 2,
  },
  track: {
    height: 6,
    borderRadius: 3,
    overflow: 'hidden',
  },
  bar: {
    height: '100%',
    borderRadius: 3,
  },
  progressFooter: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
  },
  drawOfferList: {
    gap: 8,
    marginTop: 10,
    paddingTop: 10,
    borderTopWidth: 1,
  },
  drawOfferRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
  },
  drawOfferInfo: {
    flex: 1,
    gap: 2,
  },
  drawOfferActions: {
    flexDirection: 'column',
    alignItems: 'flex-end',
    gap: 4,
  },
  sectionHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 20,
    marginBottom: 10,
    gap: 8,
    flexWrap: 'wrap',
  },
  sectionTitle: {
    letterSpacing: 1,
  },
  emptyContainer: {
    paddingHorizontal: 16,
    paddingVertical: 8,
    marginBottom: 8,
  },
  cardGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    paddingHorizontal: 12,
    gap: 8,
    marginBottom: 8,
  },
  goalCardContainer: {
    gap: 8,
    width: '100%',
    paddingBottom: 12,
  },
  goalList: {
    width: '100%',
    paddingHorizontal: 12,
    marginBottom: 8,
  },
  priorityRow: {
    minHeight: 42,
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 10,
    flexDirection: 'row',
    alignItems: 'center',
  },
  prioritySection: {
    paddingHorizontal: 10,
    gap: 8,
    marginTop: 12,
    marginBottom: 12,
  },
  priorityHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
  },
  subsectionTitle: {
    letterSpacing: 1,
    marginTop: 4,
  },
  priorityNumber: {
    width: 24,
    fontWeight: '700',
  },
  desktopColumns: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 16,
  },
  desktopMain: {
    flex: 55,
  },
  desktopRail: {
    flex: 45,
  },
  summaryToggleRow: {
    paddingHorizontal: 12,
    marginBottom: 12,
    marginTop: 4,
  },
  totalRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 20,
    paddingVertical: 6,
    marginBottom: 4,
  },
  totalValue: {
    fontWeight: '700',
  },
  emergencyFundSection: {
    paddingHorizontal: 12,
    gap: 8,
    marginBottom: 8,
  },
  cardActions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
})

import { useEffect, useRef, useState, type ReactElement } from 'react'
import { Pressable, StyleSheet, View } from 'react-native'
import { t } from '@/i18n'
import { Body, EmptyState, IconButton, Input, Micro, ScreenSkeleton, SwipeableTabs } from '@/shared/ui/components'
import { Button } from '@/shared/ui/components/Button'
import { SortableList } from '@/shared/ui/components/SortableList'
import { DataCard } from '@/shared/ui/components/DataCard'
import { ChipGroup } from '@/shared/ui/components/sheets/ChipGroup'
import { PickerSheet } from '@/shared/ui/components/sheets/PickerSheet'
import { Screen } from '@/shared/ui/layout'
import { useTheme } from '@/shared/ui/theme'
import { Sheet } from '@/shared/ui/components/sheets/Sheet'
import { SheetSection } from '@/shared/ui/components/sheets/SheetSection'
import { Archive, GripVertical, PiggyBank } from 'lucide-react-native'
import { GoalDetailSheet, GoalFormModal, EmergencyFundDetailSheet, EmergencyFundTopUpSheet, GoalContributionSheet } from '@/domains/finance/components'
import { useGoalForm, usePersistedOrder, useWealthAllocationPriority, useSavingsGoalRecurrings } from '@/domains/finance/hooks'
import { isGeneralSavingsGoal, useWealthManagement, type GoalProgress } from '@/domains/finance/hooks'
import type { EmergencyFundAccountSelection, EmergencyFundSummary, GoalPurpose } from '@/lib/types/finance'
import { formatFinanceAmount } from '@/domains/finance/utils'
import { markPerformanceOnce } from '@/lib/performance/diagnostics'
import { PILLAR_COLORS } from '@/domains/finance/components/budget/pillarColors'
import type { InvestmentAssetType } from '@/lib/types/wealth'
import type { InvestmentGroupId } from '@/lib/types/branded'

type SavingsCardItem =
  | { kind: 'goal'; progress: GoalProgress }
  | { kind: 'emergency'; fund: NonNullable<EmergencyFundSummary['fund']> }

export function WealthScreen() {
  const readyMarked = useRef(false)
  const { colors } = useTheme()
    const { goals, assets, groups, assetContributions, emergencyFund, savingsAccounts, availableSavingsAccounts, wealthTotals, isLoading, reload, createGroup, createAsset, updateAsset, deleteGoal, topUpEmergencyFund, updateEmergencyFund, deactivateEmergencyFund, contributeToGoal } = useWealthManagement()
    useEffect(() => {
      if (!readyMarked.current && !isLoading) {
        readyMarked.current = true
        markPerformanceOnce('finance.wealth-ready')
      }
    }, [isLoading])
    const [goalModalVisible, setGoalModalVisible] = useState(false)
    const [goalTypeSheetVisible, setGoalTypeSheetVisible] = useState(false)
  const [emergencyFundTopUpVisible, setEmergencyFundTopUpVisible] = useState(false)
  const [emergencyFundDetailVisible, setEmergencyFundDetailVisible] = useState(false)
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
  const { recurrings } = useSavingsGoalRecurrings()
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
  const { sorted: orderedSavingsGoals, setOrder: setSavingsGoalOrder } = usePersistedOrder(
    'finance:wealth-goal-order:v1',
    [
      ...savingsGoals.map((progress) => ({ kind: 'goal' as const, progress })),
      ...(emergencyFund.fund ? [{ kind: 'emergency' as const, fund: emergencyFund.fund }] : []),
    ],
    (item) => item.kind === 'goal' ? String(item.progress.goal.id) : 'emergency-fund',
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

  if (isLoading) {
    return <ScreenSkeleton rows={4} />;
  }

  return (
    <View style={{ flex: 1 }}>
      <SwipeableTabs initialIndex={0}>
        {/* ─── Resumen tab: Ahorros + Inversiones ─── */}
        <SwipeableTabs.Screen title={t('wealth.summary')}>
          <Screen scrollable keyboardAware bottomOffset={79} safeAreaEdges={['left', 'right']}>
            <View style={styles.sectionHeader}>
              <Micro color="subtext" style={styles.sectionTitle}>{t('wealth.savings').toUpperCase()}</Micro>
              <Button label={`+ ${t('wealth.add_goal')}`} variant="secondary" fullWidth={false} onPress={openGoalCreate} />
            </View>

            {wealthTotals.savingsAccountsTotal > 0 ? (
              <View style={styles.totalRow}>
                <Body color="subtext">{t('wealth.total_savings')}</Body>
                <Body style={styles.totalValue}>{formatFinanceAmount(wealthTotals.savingsAccountsTotal)}</Body>
              </View>
            ) : null}

            {orderedSavingsGoals.length === 0 ? (
              <View style={styles.emptyContainer}>
                <EmptyState title={t('wealth.no_goals')} actionLabel={t('wealth.add_goal')} onAction={openGoalCreate} />
              </View>
            ) : (
              <View style={styles.goalList}>
                <SortableList
                  data={orderedSavingsGoals}
                  itemHeight={(item) => (item.kind === 'emergency' || (item.kind === 'goal' && !isGeneralSavingsGoal(item.progress.goal) && item.progress.goal.targetAmount > 0) ? 120 : 88)}
                  keyExtractor={(item) => item.kind === 'goal' ? String(item.progress.goal.id) : 'emergency-fund'}
                  onReorder={setSavingsGoalOrder}
                  renderItem={(item: SavingsCardItem) => {
                    if (item.kind === 'emergency') {
                      const { fund } = item
                      const ratio = fund.targetAmount > 0 ? Math.min(1, Math.max(0, fund.totalAllocated / fund.targetAmount)) : 0
                      const percent = fund.targetAmount > 0 ? (fund.totalAllocated / fund.targetAmount) * 100 : 0
                      return (
                        <View style={styles.goalCardContainer}>
                          <DataCard
                            density="compact"
                            leadingColor={PILLAR_COLORS.savings}
                            title={fund.name}
                            subtitle={fund.targetAmount > 0 ? `${formatFinanceAmount(fund.totalAllocated)} / ${formatFinanceAmount(fund.targetAmount)}` : undefined}
                            accessibilityLabel={t('wealth.emergency_fund_accessibility', { name: fund.name })}
                            onPress={() => setEmergencyFundDetailVisible(true)}
                            badge={fund.totalAllocated > fund.targetAmount ? { label: t('wealth.emergency_fund_goal_exceeded'), tone: 'success' } : undefined}
                            headerValue={{ value: formatFinanceAmount(fund.totalAllocated) }}
                            progress={fund.targetAmount > 0 ? { ratio, color: colors.primary } : undefined}
                            hint={fund.targetAmount > 0 ? `${Math.round(percent)}%` : undefined}
                            leading={<GripVertical size={18} color={colors.subtext} />}
                            actions={[
                              {
                                icon: <PiggyBank size={16} />,
                                tone: 'edit',
                                accessibilityLabel: t('wealth.emergency_fund_topup_button'),
                                onPress: () => setEmergencyFundTopUpVisible(true),
                              },
                            ]}
                            actionsDirection="row"
                          />
                        </View>
                      )
                    }
                    const { goal, current, remaining, percent, plannedMonthly, monthsLeft } = item.progress
                    const isGeneral = isGeneralSavingsGoal(goal)
                    const ratio = goal.targetAmount > 0 ? Math.min(1, Math.max(0, current / goal.targetAmount)) : 0
                    return (
                      <View key={String(goal.id)} style={styles.goalCardContainer}>
                        <DataCard
                          density="compact"
                          leadingColor={PILLAR_COLORS.savings}
                          title={goal.name}
                          subtitle={
                            !isGeneral && goal.targetAmount > 0
                              ? `${formatFinanceAmount(current)} / ${formatFinanceAmount(goal.targetAmount)}`
                              : undefined
                          }
                          accessibilityLabel={t('wealth.goal_accessibility', { name: goal.name })}
                          onPress={() => isGeneral ? setGoalContribution({ goal, current, remaining, percent, plannedMonthly, monthsLeft }) : setSelectedGoal({ goal, current, remaining, percent, plannedMonthly, monthsLeft })}
                          badge={isGeneral ? { label: t('finance.allocation_free'), tone: 'neutral' } : undefined}
                          headerValue={{ value: formatFinanceAmount(current) }}
                          progress={!isGeneral && goal.targetAmount > 0 ? { ratio, color: colors.primary } : undefined}
                          hint={!isGeneral && goal.targetAmount > 0 ? `${Math.round(percent)}%` : undefined}
                          leading={<GripVertical size={18} color={colors.subtext} />}
                          actions={[
                            {
                              icon: <PiggyBank size={16} />,
                              tone: 'edit',
                              accessibilityLabel: t('wealth.goal_contribution_button'),
                              onPress: () => setGoalContribution({ goal, current, remaining, percent, plannedMonthly, monthsLeft }),
                            },
                          ]}
                          actionsDirection="row"
                        />
                      </View>
                    )
                  }}
                />
              </View>
            )}

            <View style={styles.sectionHeader}>
              <Micro color="subtext" style={styles.sectionTitle}>{t('wealth.investments').toUpperCase()}</Micro>
              <Button label={`+ ${t('wealth.add_asset')}`} variant="secondary" fullWidth={false} onPress={() => setAssetModalVisible(true)} />
            </View>

            {wealthTotals.investmentAccountsTotal > 0 ? (
              <View style={styles.totalRow}>
                <Body color="subtext">{t('wealth.total_investments')}</Body>
                <Body style={styles.totalValue}>{formatFinanceAmount(wealthTotals.investmentAccountsTotal)}</Body>
              </View>
            ) : null}

            {assets.length === 0 ? (
              <View style={styles.emptyContainer}>
                <EmptyState title={t('wealth.no_assets')} actionLabel={`+ ${t('wealth.add_asset')}`} onAction={() => setAssetModalVisible(true)} />
              </View>
            ) : (
              <View style={styles.cardGrid}>
                {assets.map((asset) => (
                  <DataCard
                    density="compact"
                    key={String(asset.id)}
                    leadingColor={PILLAR_COLORS.investment}
                    title={asset.name}
                    subtitle={`${assetTypeLabel(asset.assetType)}${asset.symbol ? ` · ${asset.symbol}` : ''}${asset.provider ? ` · ${asset.provider}` : ''}`}
                    headerValue={{ value: formatFinanceAmount(assetContributions[String(asset.id)] ?? 0) }}
                    badge={!asset.isActive ? { label: t('common.archived'), tone: 'neutral' } : { label: assetTypeLabel(asset.assetType), tone: 'neutral' }}
                    actions={asset.isActive ? [{ icon: <Archive size={16} />, tone: 'neutral', onPress: () => void updateAsset(asset.id, { isActive: false }), accessibilityLabel: t('wealth.deactivate_asset') }] : undefined}
                    actionsDirection="row"
                  />
                ))}
              </View>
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
                renderItem={(item, _isDragging, index) => <View style={[styles.priorityRow, { backgroundColor: colors.card, borderColor: colors.border }]}><Body style={styles.priorityNumber}>{index + 1}.</Body><Body>{priorityLabels[item]}</Body></View>}
              />
              <Micro color="subtext" style={styles.subsectionTitle}>{t('finance.allocation_selected_goals').toUpperCase()}</Micro>
              {selectedSavingsGoals.length > 0 ? <SortableList
                data={selectedSavingsGoals as GoalProgress[]}
                itemHeight={42}
                keyExtractor={({ goal }) => String(goal.id)}
                onReorder={savingsPriority.setSelectedGoalIds}
                renderItem={({ goal }, _isDragging, index) => <View style={[styles.priorityRow, { backgroundColor: colors.card, borderColor: colors.border }]}><Body style={styles.priorityNumber}>{index + 1}.</Body><Body style={{ flex: 1 }}>{goal.name}</Body><Pressable onPress={() => savingsPriority.removeGoal(String(goal.id))}><Micro color="subtext">{t('common.delete')}</Micro></Pressable></View>}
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
      <EmergencyFundTopUpSheet
        visible={emergencyFundTopUpVisible}
        onClose={() => setEmergencyFundTopUpVisible(false)}
        savingsAccounts={availableSavingsAccounts}
        currentAllocations={emergencyFund.allocations}
        targetAmount={emergencyFund.fund?.targetAmount ?? 0}
        totalAllocated={emergencyFund.fund?.totalAllocated ?? 0}
        onTopUp={(amount, selection: EmergencyFundAccountSelection) => {
          const fund = emergencyFund.fund
          if (!fund) return
          void topUpEmergencyFund({ emergencyFundId: fund.id, amount, selection })
        }}
      />
      {emergencyFund.fund ? <EmergencyFundDetailSheet
        visible={emergencyFundDetailVisible}
        onClose={() => setEmergencyFundDetailVisible(false)}
        fund={emergencyFund.fund}
        allocations={emergencyFund.allocations}
        savingsAccounts={savingsAccounts}
        onUpdate={async (data) => { await updateEmergencyFund({ emergencyFundId: emergencyFund.fund!.id, ...data }); await reload() }}
        onDelete={async () => { await deactivateEmergencyFund(emergencyFund.fund!.id); setEmergencyFundDetailVisible(false); await reload() }}
      /> : null}
      <Sheet visible={goalTypeSheetVisible} onClose={() => setGoalTypeSheetVisible(false)} title={t('finance.goals_add')} mode="list">
        <SheetSection label={t('finance.goal_type_label')}>
          <View style={{ gap: 8 }}>
            <Button label={t('finance.allocation_goal')} variant="secondary" onPress={() => createFreeGoal('goal')} />
            <Button label={t('finance.goal_emergency_fund')} variant="secondary" disabled={emergencyFund.fund !== null} onPress={() => createFreeGoal('emergency_fund')} />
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
    borderColor: '#cbbfa9',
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

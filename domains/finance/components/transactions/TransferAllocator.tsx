import { useEffect, useState } from 'react'
import { Pressable, StyleSheet, TextInput, View } from 'react-native'
import { t } from '@/i18n'
import type { WealthAllocationLine, WealthPillar } from '@/lib/types/wealth'
import type { InvestmentAssetId } from '@/lib/types/branded'
import { Body, Button, Caption } from '@/shared/ui/components'
import { SortableList } from '@/shared/ui/components/SortableList'
import { PickerSheet } from '@/shared/ui/components/sheets/PickerSheet'
import { useTheme } from '@/shared/ui/theme'
import { formatFinanceAmount } from '../../utils'
import { useTransferAllocation } from '../../hooks/useTransferAllocation'

export type TransferAllocatorProps = {
  pillar: WealthPillar | undefined
  transactionAmount: number
  initialLines?: WealthAllocationLine[]
  onChange: (allocations: WealthAllocationLine[], summary: { total: number; remaining: number; isValid: boolean }) => void
}

export function TransferAllocator({ pillar, transactionAmount, initialLines, onChange }: TransferAllocatorProps) {
  const { colors } = useTheme()
  const [assetPickerVisible, setAssetPickerVisible] = useState(false)
  const [goalPickerVisible, setGoalPickerVisible] = useState(false)
  const alloc = useTransferAllocation(pillar, transactionAmount, initialLines)
  const selectedGoals = alloc.selectedGoalIds.map((id) => alloc.goals.find((goal) => goal.id === id)).filter((goal): goal is (typeof alloc.goals)[number] => goal !== undefined)
  const priorityLabels = { fixed: t('finance.allocation_fixed'), goal: t('finance.allocation_goal'), emergency_fund: t('finance.allocation_emergency_fund'), expense_saving: t('finance.allocation_expense_saving'), free: t('finance.allocation_free') }
  const emit = (lines: WealthAllocationLine[], total: number, remaining: number, isValid: boolean) => onChange(lines, { total, remaining, isValid })
  useEffect(() => {
    if (alloc.lines.length > 0) emit(alloc.lines, alloc.total, alloc.remaining, alloc.isValid)
  }, [alloc.lines, alloc.isValid, alloc.remaining, alloc.total])
  return <View style={styles.container}>
    <View style={styles.header}><Body style={{ color: colors.text, fontWeight: '700' }}>{t('finance.allocation_title')}</Body><Caption color="subtext">{t('finance.allocation_total', { amount: formatFinanceAmount(Math.abs(transactionAmount)) })}</Caption></View>
    <View style={[styles.priority, { borderColor: colors.border }]}>
      <Caption color="subtext">{t('finance.allocation_priority')}</Caption>
      <Body>{alloc.priority.map((item) => priorityLabels[item]).join(' → ')}</Body>
    </View>
    {pillar === 'savings' || pillar === 'investment' ? <View style={styles.goalSection}>
      <View style={styles.lineHeader}>
        <Body style={{ flex: 1 }}>{t('finance.allocation_selected_goals')}</Body>
        <Button label={t('finance.add_priority_goal')} variant="secondary" onPress={() => setGoalPickerVisible(true)} />
      </View>
      {selectedGoals.length > 0 ? <SortableList
        data={selectedGoals}
        itemHeight={42}
        keyExtractor={(goal) => goal.id}
        onReorder={(orderedKeys) => alloc.selectedGoalIds.length && alloc.setSelectedGoalIds(orderedKeys)}
        renderItem={(goal, _isDragging, index) => <View style={[styles.goalRow, { backgroundColor: colors.card, borderColor: colors.border }]}><Body style={styles.goalNumber}>{index + 1}.</Body><Body style={{ flex: 1 }}>{goal.name}</Body><Caption color="subtext">{formatFinanceAmount(goal.suggestedMonthly)}</Caption><Pressable onPress={() => alloc.removeGoal(goal.id)}><Caption color="danger">{t('common.delete')}</Caption></Pressable></View>}
      /> : <Caption color="subtext">{t('finance.allocation_no_goals_selected')}</Caption>}
    </View> : null}
    {alloc.lines.map((line, index) => <View key={`${line.order}-${line.goalId ?? line.assetId ?? line.purpose}`} style={[styles.line, { borderColor: colors.border }]}>
      <View style={styles.lineHeader}><Body style={{ flex: 1 }}>{line.label}</Body>{line.purpose === 'asset' ? <Pressable onPress={() => { alloc.removeLine(index); emit(alloc.lines, alloc.total, alloc.remaining, alloc.isValid) }}><Caption color="danger">{t('common.delete')}</Caption></Pressable> : null}</View>
      <TextInput value={String(line.amount)} editable={line.purpose !== 'free'} keyboardType="decimal-pad" onChangeText={(value) => { const amount = Number(value.replace(',', '.')) || 0; alloc.setAmount(index, amount); const next = alloc.lines.map((item, i) => i === index ? { ...item, amount } : item); const total = next.reduce((sum, item) => sum + item.amount, 0); emit(next, total, Math.abs(transactionAmount) - total, Math.abs(total - Math.abs(transactionAmount)) < 0.000001) }} style={[styles.input, { color: line.purpose === 'free' ? colors.subtext : colors.text, borderColor: colors.border, backgroundColor: colors.card }]} />
    </View>)}
    {pillar === 'investment' ? <View style={styles.actions}><Button label={t('finance.add_asset_allocation')} variant="secondary" onPress={() => setAssetPickerVisible(true)} /></View> : null}
    <View style={[styles.total, { borderColor: alloc.isValid ? colors.border : colors.danger }]}><Caption color="subtext">{t('finance.allocation_total_label')}</Caption><Body>{formatFinanceAmount(alloc.total)} / {formatFinanceAmount(Math.abs(transactionAmount))}</Body><Caption color={alloc.remaining < -0.000001 ? 'danger' : 'subtext'}>{t('finance.allocation_remaining', { amount: formatFinanceAmount(alloc.remaining) })}</Caption></View>
    <PickerSheet<InvestmentAssetId> visible={assetPickerVisible} onClose={() => setAssetPickerVisible(false)} title={t('finance.add_asset_allocation')} options={alloc.assets.map((asset) => ({ value: asset.id, label: asset.name }))} onChange={(assetId) => { if (assetId) { const line: WealthAllocationLine = { pillar: pillar ?? 'investment', purpose: 'asset', assetId, amount: 0, order: alloc.lines.length }; alloc.addLine(line); onChange([...alloc.lines, line], { total: alloc.total, remaining: alloc.remaining, isValid: alloc.isValid }) } setAssetPickerVisible(false) }} />
     <PickerSheet<string> visible={goalPickerVisible} onClose={() => setGoalPickerVisible(false)} title={t('finance.add_priority_goal')} options={alloc.goals.filter((goal) => !alloc.selectedGoalIds.includes(goal.id)).map((goal) => ({ value: goal.id, label: goal.name }))} onChange={(goalId) => { if (goalId) alloc.addGoal(goalId); setGoalPickerVisible(false) }} />
  </View>
}

// `toAllocations` is intentionally replaced by direct WealthAllocationLine output.

const styles = StyleSheet.create({ container: { gap: 8 }, header: { gap: 3 }, priority: { borderWidth: 1, borderRadius: 10, padding: 10, gap: 3 }, goalSection: { gap: 8 }, goalRow: { borderWidth: 1, borderRadius: 8, padding: 8, flexDirection: 'row', alignItems: 'center', gap: 8 }, goalNumber: { width: 24, fontWeight: '700' }, line: { borderWidth: 1, borderRadius: 10, padding: 10, gap: 8 }, lineHeader: { flexDirection: 'row', alignItems: 'center', gap: 8 }, input: { borderWidth: 1, borderRadius: 8, padding: 8, textAlign: 'right' }, actions: { flexDirection: 'row', gap: 8, flexWrap: 'wrap' }, total: { borderWidth: 1, borderRadius: 10, padding: 10, gap: 3 } })

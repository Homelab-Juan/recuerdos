import { useEffect, useState } from 'react'
import { Pressable, StyleSheet, TextInput, View } from 'react-native'
import { t } from '@/i18n'
import type { WealthAllocationLine, WealthPillar } from '@/lib/types/wealth'
import { Body, Button, Caption } from '@/shared/ui/components'
import { SortableList } from '@/shared/ui/components/SortableList'
import { PickerSheet } from '@/shared/ui/components/sheets/PickerSheet'
import { useTheme } from '@/shared/ui/theme'
import { formatFinanceAmount } from '../../utils'
import { useFundsSource } from '../../hooks/useFundsSource'

export type FundsSourceSelectorProps = {
  pillar: WealthPillar
  transactionAmount: number
  initialLines?: WealthAllocationLine[]
  onChange: (allocations: WealthAllocationLine[], summary: { total: number; remaining: number; isValid: boolean }) => void
}

export function FundsSourceSelector({ pillar, transactionAmount, initialLines, onChange }: FundsSourceSelectorProps) {
  const { colors } = useTheme()
  const [goalPickerVisible, setGoalPickerVisible] = useState(false)
  const funds = useFundsSource(pillar, transactionAmount, initialLines)
  const selectedGoals = funds.selectedGoalIds.map((id) => funds.goals.find((goal) => goal.id === id)).filter((goal): goal is (typeof funds.goals)[number] => goal !== undefined)
  const emit = (lines: WealthAllocationLine[], total: number, remaining: number, isValid: boolean) => onChange(lines, { total, remaining, isValid })
  useEffect(() => {
    if (funds.lines.length > 0) emit(funds.lines, funds.total, funds.remaining, funds.isValid)
  }, [funds.isValid, funds.lines, funds.remaining, funds.total])
  return <View style={styles.container}>
    <View style={styles.header}><Body style={{ color: colors.text, fontWeight: '700' }}>{t('finance.funds_source_title')}</Body><Caption color="subtext">{t('finance.funds_source_total', { amount: formatFinanceAmount(Math.abs(transactionAmount)) })}</Caption></View>
    <View style={styles.goalSection}>
      <View style={styles.lineHeader}>
        <Body style={{ flex: 1 }}>{t('finance.funds_source_selected_goals')}</Body>
        <Button label={t('finance.add_priority_goal')} variant="secondary" onPress={() => setGoalPickerVisible(true)} />
      </View>
      {selectedGoals.length > 0 ? <SortableList
        data={selectedGoals}
        itemHeight={42}
        keyExtractor={(goal) => goal.id}
        onReorder={(orderedKeys) => funds.selectedGoalIds.length && funds.setSelectedGoalIds(orderedKeys)}
        renderItem={(goal, _isDragging, index) => <View style={[styles.goalRow, { backgroundColor: colors.card, borderColor: colors.border }]}><Body style={styles.goalNumber}>{index + 1}.</Body><Body style={{ flex: 1 }}>{goal.name}</Body><Caption color="subtext">{formatFinanceAmount(goal.available)}</Caption><Pressable onPress={() => funds.removeGoal(goal.id)}><Caption color="danger">{t('common.delete')}</Caption></Pressable></View>}
      /> : <Caption color="subtext">{t('finance.funds_source_no_goals_selected')}</Caption>}
    </View>
    {funds.lines.map((line, index) => {
      const clamped = !!line.goalId && Math.abs(line.amount) >= (funds.goalLimits[line.goalId] ?? 0)
      return <View key={`${line.order}-${line.goalId ?? line.purpose}`} style={[styles.line, { borderColor: colors.border }]}>
        <View style={styles.lineHeader}><Body style={{ flex: 1 }}>{line.label}</Body>{line.goalId && clamped ? <Caption color="danger">{t('finance.funds_source_goal_limit', { amount: formatFinanceAmount(funds.goalLimits[line.goalId]) })}</Caption> : null}</View>
        <TextInput value={String(Math.abs(line.amount))} editable={!!line.goalId} keyboardType="decimal-pad" onChangeText={(value) => { const amount = Number(value.replace(',', '.')) || 0; funds.setAmount(index, amount) }} style={[styles.input, { color: line.goalId ? colors.text : colors.subtext, borderColor: colors.border, backgroundColor: colors.card }]} />
      </View>
    })}
    <View style={[styles.total, { borderColor: funds.isValid ? colors.border : colors.danger }]}><Caption color="subtext">{t('finance.allocation_total_label')}</Caption><Body>{formatFinanceAmount(funds.total)} / {formatFinanceAmount(Math.abs(transactionAmount))}</Body><Caption color={funds.remaining < -0.000001 ? 'danger' : 'subtext'}>{t('finance.funds_source_remaining', { amount: formatFinanceAmount(funds.remaining) })}</Caption></View>
    <PickerSheet<string> visible={goalPickerVisible} onClose={() => setGoalPickerVisible(false)} title={t('finance.add_priority_goal')} options={funds.goals.filter((goal) => !funds.selectedGoalIds.includes(goal.id)).map((goal) => ({ value: goal.id, label: goal.name }))} onChange={(goalId) => { if (goalId) funds.addGoal(goalId); setGoalPickerVisible(false) }} />
  </View>
}

const styles = StyleSheet.create({ container: { gap: 8 }, header: { gap: 3 }, goalSection: { gap: 8 }, goalRow: { borderWidth: 1, borderRadius: 8, padding: 8, flexDirection: 'row', alignItems: 'center', gap: 8 }, goalNumber: { width: 24, fontWeight: '700' }, line: { borderWidth: 1, borderRadius: 10, padding: 10, gap: 8 }, lineHeader: { flexDirection: 'row', alignItems: 'center', gap: 8 }, input: { borderWidth: 1, borderRadius: 8, padding: 8, textAlign: 'right' }, total: { borderWidth: 1, borderRadius: 10, padding: 10, gap: 3 } })
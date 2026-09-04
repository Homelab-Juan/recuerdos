import { useEffect, useRef, useState } from 'react'
import { Pressable, StyleSheet, TextInput, View } from 'react-native'
import { t } from '@/i18n'
import type { WealthAllocationLine, WealthPillar } from '@/lib/types/wealth'
import { Body, Button, Caption } from '@/shared/ui/components'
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
  const onChangeRef = useRef(onChange)

  useEffect(() => {
    onChangeRef.current = onChange
  }, [onChange])

  useEffect(() => {
    onChangeRef.current(funds.lines, { total: funds.total, remaining: funds.remaining, isValid: funds.isValid })
  }, [funds.isValid, funds.lines, funds.remaining, funds.total])

  return <View style={styles.root}>
    <View style={styles.heading}><Body style={{ color: colors.text, fontWeight: '700' }}>{t('finance.funds_source_title')}</Body><Caption color="subtext">{t('finance.funds_source_total', { amount: formatFinanceAmount(Math.abs(transactionAmount)) })}</Caption></View>
    <View style={styles.addRow}><Body style={{ color: colors.text }}>{t('finance.funds_source_selected_goals')}</Body><View style={styles.addActions}><Button label={t('finance.funds_source_all')} variant="secondary" fullWidth={false} onPress={funds.selectAllGoals} /><Button label={t('finance.add_priority_goal')} variant="secondary" fullWidth={false} onPress={() => setGoalPickerVisible(true)} /></View></View>
    {selectedGoals.map((goal, index) => <View key={goal.id} style={[styles.selectedGoal, { backgroundColor: colors.card, borderColor: colors.border }]}><Body style={styles.goalNumber}>{index + 1}.</Body><Body style={styles.goalName}>{goal.name}</Body><Caption color="subtext">{t('finance.funds_source_available', { amount: formatFinanceAmount(goal.available) })}</Caption><Pressable onPress={() => funds.removeGoal(goal.id)}><Caption color="danger">{t('common.delete')}</Caption></Pressable></View>)}
    {funds.lines.map((line, index) => {
      const sourceId = line.goalId ?? line.reserveId
      return <View key={`${line.order}-${line.goalId ?? line.reserveId ?? line.purpose}`} style={[styles.source, { borderColor: colors.border }]}><View style={styles.sourceHeading}><Body style={styles.goalName}>{line.label}</Body>{sourceId ? <Caption color="subtext">{t('finance.funds_source_available', { amount: formatFinanceAmount(funds.goalLimits[sourceId] ?? 0) })}</Caption> : null}</View><TextInput value={String(Math.abs(line.amount))} editable={Boolean(sourceId)} keyboardType="decimal-pad" onChangeText={(value) => funds.setAmount(index, Number(value.replace(',', '.')) || 0)} style={[styles.input, { color: sourceId ? colors.text : colors.subtext, borderColor: colors.border, backgroundColor: colors.card }]} /></View>
    })}
    <View style={[styles.total, { borderColor: funds.isValid ? colors.border : colors.danger }]}><Caption color="subtext">{t('finance.allocation_total_label')}</Caption><Body>{formatFinanceAmount(funds.total)} / {formatFinanceAmount(Math.abs(transactionAmount))}</Body><Caption color={funds.remaining < -0.000001 ? 'danger' : 'subtext'}>{t('finance.funds_source_remaining', { amount: formatFinanceAmount(funds.remaining) })}</Caption></View>
    <PickerSheet<string> visible={goalPickerVisible} onClose={() => setGoalPickerVisible(false)} title={t('finance.add_priority_goal')} options={funds.goals.filter((goal) => !funds.selectedGoalIds.includes(goal.id)).map((goal) => ({ value: goal.id, label: `${goal.name} · ${formatFinanceAmount(goal.available)}` }))} onChange={(goalId) => { if (goalId) funds.addGoal(goalId); setGoalPickerVisible(false) }} />
  </View>
}

const styles = StyleSheet.create({
  root: { width: '100%', alignSelf: 'flex-start', flexGrow: 0, flexShrink: 0, gap: 8 },
  heading: { gap: 3 },
  addRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  addActions: { flexDirection: 'row', gap: 6 },
  selectedGoal: { minHeight: 42, borderWidth: 1, borderRadius: 8, padding: 8, flexDirection: 'row', alignItems: 'center', gap: 8 },
  goalNumber: { width: 24, fontWeight: '700' },
  goalName: { flex: 1 },
  source: { borderWidth: 1, borderRadius: 10, padding: 10, gap: 8 },
  sourceHeading: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  input: { borderWidth: 1, borderRadius: 8, padding: 8, textAlign: 'right' },
  total: { borderWidth: 1, borderRadius: 10, padding: 10, gap: 3 },
})

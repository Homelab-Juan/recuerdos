import { useMemo, useState } from 'react'
import { ScrollView, View } from 'react-native'
import { t } from '@/i18n'
import { Body, Input, Micro } from '@/shared/ui/components'
import { Button } from '@/shared/ui/components/Button'
import { ChipGroup } from '@/shared/ui/components/sheets/ChipGroup'
import { Sheet } from '@/shared/ui/components/sheets/Sheet'
import { SheetSection } from '@/shared/ui/components/sheets/SheetSection'
import type { EmergencyFundAccountBalance } from '@/lib/types/finance'
import type { EmergencyFundAccountSelection } from '@/lib/types/finance'
import { formatFinanceAmount } from '../../utils'

type ContributionLine = { accountId: string; name: string; amount: number }

export type GoalContributionSheetProps = {
  visible: boolean
  onClose: () => void
  goalName: string
  savingsAccounts: EmergencyFundAccountBalance[]
  targetAmount: number
  currentAmount: number
  onContribute: (amount: number, selection: EmergencyFundAccountSelection) => void
}

function previewLines(accounts: EmergencyFundAccountBalance[], amount: number): ContributionLine[] {
  if (!Number.isFinite(amount) || amount <= 0) return []
  let remaining = amount
  return [...accounts]
    .sort((a, b) => String(a.accountId).localeCompare(String(b.accountId)))
    .flatMap((account) => {
      if (remaining <= 0) return []
      const contribution = Math.min(account.balance, remaining)
      if (contribution <= 0) return []
      remaining -= contribution
      return [{ accountId: String(account.accountId), name: account.name, amount: contribution }]
    })
}

export function GoalContributionSheet({ visible, onClose, goalName, savingsAccounts, targetAmount, currentAmount, onContribute }: GoalContributionSheetProps) {
  const [scope, setScope] = useState<'all' | 'selected'>('all')
  const [selectedIds, setSelectedIds] = useState<string[]>([])
  const [amount, setAmount] = useState('')
  const selectedAccounts = useMemo(() => scope === 'all' ? savingsAccounts : savingsAccounts.filter((account) => selectedIds.includes(String(account.accountId))), [scope, selectedIds, savingsAccounts])
  const capacity = selectedAccounts.reduce((sum, account) => sum + account.balance, 0)
  const amountValue = Number.parseFloat(amount.replace(',', '.'))
  const invalidAmount = !Number.isFinite(amountValue) || amountValue <= 0
  const exceedsCapacity = Number.isFinite(amountValue) && amountValue > capacity + 0.0001
  const lines = previewLines(selectedAccounts, amountValue)
  const canSave = !invalidAmount && !exceedsCapacity && lines.length > 0

  const handleSave = () => {
    if (!canSave) return
    const selection: EmergencyFundAccountSelection = scope === 'all'
      ? { scope: 'all' }
      : { scope: 'selected', accountIds: selectedIds as never[] }
    onContribute(amountValue, selection)
    onClose()
    setAmount('')
    setSelectedIds([])
    setScope('all')
  }

  return (
    <Sheet visible={visible} onClose={onClose} title={t('wealth.goal_contribution_title', { name: goalName })} mode="edit" footerActions={{ save: { label: t('wealth.goal_contribution_button'), disabled: !canSave, onPress: handleSave } }}>
      <SheetSection label={t('wealth.emergency_fund_account_selection')}>
        <ChipGroup<'all' | 'selected'>
          options={[{ value: 'all', label: t('wealth.emergency_fund_all_savings') }, { value: 'selected', label: t('wealth.emergency_fund_selected_accounts') }]}
          value={scope}
          onChange={setScope}
        />
        {scope === 'selected' ? <View style={{ marginTop: 8 }}><ChipGroup<string> multiValue={selectedIds} onMultiChange={setSelectedIds} options={savingsAccounts.map((account) => ({ value: String(account.accountId), label: `${account.name} · ${formatFinanceAmount(account.balance)}` }))} /></View> : null}
      </SheetSection>
      <SheetSection label={t('wealth.emergency_fund_amount_label')}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}><View style={{ flex: 1 }}><Input value={amount} onChangeText={setAmount} placeholder={t('wealth.emergency_fund_amount_placeholder')} keyboardType="decimal-pad" /></View><Button label={t('wealth.max')} variant="secondary" fullWidth={false} onPress={() => setAmount(String(Math.round(capacity * 100) / 100))} /></View>
        <Micro color="subtext" style={{ marginTop: 4 }}>{t('wealth.emergency_fund_available_capacity', { amount: formatFinanceAmount(capacity) })}</Micro>
        {exceedsCapacity ? <Micro color="danger" style={{ marginTop: 4 }}>{t('wealth.emergency_fund_insufficient_balance')}</Micro> : null}
      </SheetSection>
      {lines.length > 0 ? <SheetSection label={t('wealth.emergency_fund_contribution_preview')}><ScrollView style={{ maxHeight: 200 }} nestedScrollEnabled showsVerticalScrollIndicator={false}>{lines.map((line) => <View key={line.accountId} style={{ flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 2 }}><Body>{line.name}</Body><Body>{formatFinanceAmount(line.amount)}</Body></View>)}<Body style={{ marginTop: 4 }}>{t('wealth.emergency_fund_total', { amount: formatFinanceAmount(lines.reduce((sum, line) => sum + line.amount, 0)) })}</Body></ScrollView></SheetSection> : null}
      <Micro color="subtext">{t('wealth.goal_contribution_reserved_hint', { amount: formatFinanceAmount(Math.max(0, targetAmount - currentAmount)) })}</Micro>
    </Sheet>
  )
}

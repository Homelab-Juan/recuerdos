import { useEffect, useMemo, useState } from 'react'
import { Pressable, View } from 'react-native'
import { t } from '@/i18n'
import type { EmergencyFund, EmergencyFundAccountBalance, EmergencyFundAllocation } from '@/lib/types/finance'
import type { WealthAllocationLine } from '@/lib/types/wealth'
import type { AnnualProvisioning } from '../../hooks/useAnnualProvisioning'
import { obligationCycle, redistributeAfterWithdrawal } from '@/lib/finance/annualProvisioning'
import { effectivePool } from '@/lib/finance/reserveLedger'
import { performEmergencyWithdrawal } from './emergencyWithdrawal'
import { useCurrentUserId } from '@/lib/auth'
import { Body, Caption, Input } from '@/shared/ui/components'
import { Sheet } from '@/shared/ui/components/sheets/Sheet'
import { SheetSection } from '@/shared/ui/components/sheets/SheetSection'
import { PickerSheet } from '@/shared/ui/components/sheets/PickerSheet'
import { useTheme } from '@/shared/ui/theme'
import { formatFinanceAmount } from '../../utils'
import { nextOccurrenceForRecurring } from '../../utils/recurrenceTiming'

export type EmergencyWithdrawalSheetProps = {
  visible: boolean
  onClose: () => void
  fund: EmergencyFund
  allocations: EmergencyFundAllocation[]
  accounts: EmergencyFundAccountBalance[]
  ledgerLines: WealthAllocationLine[]
  provisioning?: AnnualProvisioning
  onComplete?: () => Promise<void> | void
}

export function EmergencyWithdrawalSheet({ visible, onClose, fund, allocations, accounts, ledgerLines, provisioning, onComplete }: EmergencyWithdrawalSheetProps) {
  const { colors } = useTheme()
  const userId = useCurrentUserId()
  const [amountText, setAmountText] = useState('')
  const [reason, setReason] = useState('')
  const [accountId, setAccountId] = useState<string>()
  const [pickerVisible, setPickerVisible] = useState(false)
  const cap = effectivePool(fund, ledgerLines)

  const orderedAccounts = useMemo(() => [...accounts].sort((a, b) => {
    const amount = (id: string) => allocations.filter((line) => String(line.accountId) === id).reduce((sum, line) => sum + line.amount, 0)
    return amount(String(b.accountId)) - amount(String(a.accountId))
  }), [accounts, allocations])
  useEffect(() => {
    if (!visible) return
    setAmountText('')
    setReason('')
    setAccountId(String(orderedAccounts[0]?.accountId ?? ''))
  }, [orderedAccounts, visible])

  const amount = Math.min(cap, Math.max(0, Number.parseFloat(amountText.replace(',', '.')) || 0))
  const states = provisioning?.obligations ?? []
  const obligations = states.map(({ obligation }) => obligation)
  const before = provisioning?.heroQuota ?? 0
  const preview = provisioning && states.length > 0
    ? redistributeAfterWithdrawal(obligations, states, amount, new Date())
    : undefined
  const canSave = amount > 0 && Boolean(reason.trim()) && Boolean(accountId) && Boolean(userId)

  const save = async () => {
    if (!canSave || !userId || !accountId) return
    await performEmergencyWithdrawal({
      userId: userId as never,
      accountId: accountId as never,
      amount,
      reason,
      reserveId: fund.id,
    })
    await onComplete?.()
    onClose()
  }

  return <Sheet
    visible={visible}
    onClose={onClose}
    title={t('wealth.emergency_withdrawal')}
    mode="edit"
    footerActions={{ save: { label: t('wealth.emergency_withdrawal_confirm'), disabled: !canSave, onPress: () => void save() } }}
  >
    <SheetSection label={t('wealth.emergency_withdrawal_amount')}>
      <Input value={amountText} onChangeText={(value) => setAmountText(value)} keyboardType="decimal-pad" placeholder={formatFinanceAmount(cap)} />
      <Caption color="subtext">{t('wealth.emergency_withdrawal_available', { amount: formatFinanceAmount(cap) })}</Caption>
    </SheetSection>
    <SheetSection label={t('wealth.emergency_withdrawal_account')}>
      <Pressable onPress={() => setPickerVisible(true)} style={{ borderWidth: 1, borderColor: colors.border, backgroundColor: colors.inputBg, borderRadius: 8, padding: 12 }}>
        <Body>{accounts.find((account) => String(account.accountId) === accountId)?.name ?? t('finance.select_account')}</Body>
      </Pressable>
      <PickerSheet<string> visible={pickerVisible} onClose={() => setPickerVisible(false)} title={t('wealth.emergency_withdrawal_account')} options={accounts.map((account) => ({ value: String(account.accountId), label: account.name }))} value={accountId} onChange={(value) => { setAccountId(value); setPickerVisible(false) }} />
    </SheetSection>
    <SheetSection label={t('wealth.emergency_withdrawal_reason')}>
      <Input value={reason} onChangeText={setReason} placeholder={t('wealth.emergency_withdrawal_reason_placeholder')} />
    </SheetSection>
    <SheetSection label={t('wealth.emergency_withdrawal_impact')}>
      <View style={{ borderWidth: 1, borderColor: colors.actionEdit, backgroundColor: colors.primarySoft, borderRadius: 10, padding: 12, gap: 8 }}>
        <Caption style={{ color: colors.actionEdit }}>{t('wealth.emergency_withdrawal_warning')}</Caption>
        <Body style={{ fontWeight: '700' }}>{formatFinanceAmount(before)} → {formatFinanceAmount(preview?.hero ?? before)}</Body>
        {states.map((state, index) => {
          const afterState = preview?.perObligationStates[index]
          const afterCycle = afterState ? obligationCycle(state.obligation, afterState, new Date()) : state.cycle
          const due = state.children.filter((child) => child.isActive).map((child) => nextOccurrenceForRecurring(child, new Date())).sort((a, b) => a.getTime() - b.getTime())[0]
          return <View key={String(state.parent.id)} style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 8 }}>
            <Caption style={{ flex: 1 }}>{state.parent.name} · {t('wealth.emergency_withdrawal_due')}: {due ? due.toLocaleDateString() : '—'}</Caption>
            <Caption>{formatFinanceAmount(state.cycle.coverageAtNextDue)} → {formatFinanceAmount(afterCycle.coverageAtNextDue)}</Caption>
          </View>
        })}
      </View>
    </SheetSection>
  </Sheet>
}

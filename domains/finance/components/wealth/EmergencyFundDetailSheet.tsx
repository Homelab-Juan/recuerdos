import { useEffect, useState } from 'react'
import { View } from 'react-native'
import { t } from '@/i18n'
import { Body, Caption, Input, Micro } from '@/shared/ui/components'
import { Sheet } from '@/shared/ui/components/sheets/Sheet'
import { SheetSection } from '@/shared/ui/components/sheets/SheetSection'
import { useConfirm } from '@/shared/ui/components/sheets/ConfirmDialogProvider'
import { useTheme } from '@/shared/ui/theme'
import { formatFinanceAmount } from '../../utils'
import { aggregateEmergencyFundAllocations } from './emergencyFundAllocations'
import type {
  EmergencyFund,
  EmergencyFundAccountBalance,
  EmergencyFundAllocation,
} from '@/lib/types/finance'
import type { WealthAllocationLine } from '@/lib/types/wealth'
import type { AnnualProvisioning } from '../../hooks/useAnnualProvisioning'

type EmergencyFundDetailSheetProps = {
  visible: boolean
  onClose: () => void
  fund: EmergencyFund
  allocations: EmergencyFundAllocation[]
  savingsAccounts: EmergencyFundAccountBalance[]
  onUpdate: (data: { name: string; targetAmount: number }) => Promise<void> | void
  onDelete: () => Promise<void> | void
  onEmergencyWithdrawal?: () => void
  ledgerLines?: WealthAllocationLine[]
  transactions?: Array<{ id: string; name?: string }>
  provisioning?: AnnualProvisioning
}

export function EmergencyFundDetailSheet({
  visible,
  onClose,
  fund,
  allocations,
  savingsAccounts,
  onUpdate,
  onDelete,
  onEmergencyWithdrawal,
  ledgerLines = [],
  transactions = [],
  provisioning,
}: EmergencyFundDetailSheetProps) {
  const { colors } = useTheme()
  const { showConfirm } = useConfirm()
  const [editing, setEditing] = useState(false)
  const [name, setName] = useState(fund.name)
  const [targetAmount, setTargetAmount] = useState(String(fund.targetAmount))
  const accountAllocations = aggregateEmergencyFundAllocations(allocations, savingsAccounts)

  useEffect(() => {
    if (!visible) return
    setEditing(false)
    setName(fund.name)
    setTargetAmount(String(fund.targetAmount))
  }, [fund.name, fund.targetAmount, visible])

  const confirmDelete = () => showConfirm({
    title: t('wealth.emergency_fund_delete_title'),
    message: t('wealth.emergency_fund_delete_confirm'),
    confirmLabel: t('wealth.emergency_fund_delete_action'),
    destructive: true,
    onConfirm: () => void onDelete(),
  })

  const save = async () => {
    const parsedTarget = Number.parseFloat(targetAmount.replace(',', '.'))
    if (!name.trim() || !Number.isFinite(parsedTarget) || parsedTarget <= 0) return
    await onUpdate({ name: name.trim(), targetAmount: parsedTarget })
    setEditing(false)
  }

  return (
    <Sheet
      visible={visible}
      onClose={onClose}
      mode={editing ? 'edit' : 'detail'}
      title={editing ? t('wealth.emergency_fund_edit_title') : fund.name}
      subtitle={t('wealth.emergency_fund_account_breakdown')}
      footerActions={editing ? {
        cancel: { label: t('common.cancel'), onPress: () => setEditing(false) },
        save: { label: t('common.save'), onPress: () => void save(), disabled: !name.trim() || !Number.isFinite(Number.parseFloat(targetAmount.replace(',', '.'))) || Number.parseFloat(targetAmount.replace(',', '.')) <= 0 },
        destructive: { label: t('wealth.emergency_fund_delete_action'), onPress: confirmDelete },
      } : { actions: [
        ...(fund.kind === 'provisioning' && onEmergencyWithdrawal ? [{ label: t('wealth.emergency_withdrawal'), onPress: onEmergencyWithdrawal, variant: 'primary' as const }] : []),
        { label: t('common.edit'), onPress: () => setEditing(true), variant: 'primary' },
        { label: t('wealth.emergency_fund_delete_action'), onPress: confirmDelete, variant: 'danger' },
        { label: t('common.close'), onPress: onClose, variant: 'secondary' },
      ] }}
    >
      {editing ? (
        <>
          <SheetSection label={t('wealth.emergency_fund_name')}>
            <Input value={name} onChangeText={setName} />
          </SheetSection>
          <SheetSection label={t('wealth.emergency_fund_target')}>
            <Input value={targetAmount} onChangeText={setTargetAmount} keyboardType="decimal-pad" />
          </SheetSection>
        </>
      ) : <>
      <SheetSection label={t('wealth.emergency_fund_account_breakdown')}>
        {accountAllocations.length === 0 ? (
          <Body color="subtext">{t('wealth.emergency_fund_no_allocations')}</Body>
        ) : (
          <View style={{ gap: 8 }}>
            {accountAllocations.map((allocation) => (
              <View key={allocation.accountId} style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', borderBottomWidth: 1, borderBottomColor: colors.border, paddingVertical: 4 }}>
                <Body style={{ flex: 1 }}>{allocation.name}</Body>
                <Body>{formatFinanceAmount(allocation.amount)}</Body>
              </View>
            ))}
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', paddingTop: 4 }}>
              <Micro color="subtext">{t('wealth.emergency_fund_total_allocated')}</Micro>
              <Body>{formatFinanceAmount(accountAllocations.reduce((sum, allocation) => sum + allocation.amount, 0))}</Body>
            </View>
          </View>
        )}
      </SheetSection>
      {ledgerLines.length > 0 ? <SheetSection label={t('wealth.emergency_withdrawal_history')}>
        <View style={{ gap: 8 }}>
          {ledgerLines.map((line) => {
            const isWithdrawal = line.purpose === 'reserve_withdrawal'
            const transaction = transactions.find((item) => String(item.id) === String(line.transactionId))
            const obligation = provisioning?.obligations.find((item) => item.children.some((child) => String(child.id) === String(line.recurringId)))
            return <View key={line.id} style={{ borderLeftWidth: 3, borderLeftColor: isWithdrawal ? colors.actionEdit : colors.success, paddingLeft: 8 }}>
              <Body style={{ color: isWithdrawal ? colors.actionEdit : colors.success }}>{isWithdrawal ? t('wealth.emergency_withdrawal_history_item') : `${t('wealth.provisioning_drawdown_history_item')} ${obligation?.parent.name ?? ''}`}</Body>
              <Caption color="subtext">{isWithdrawal ? (transaction?.name ?? t('wealth.emergency_withdrawal_history_reason')) : formatFinanceAmount(Math.abs(line.amount))}</Caption>
            </View>
          })}
        </View>
      </SheetSection> : null}
      </>}
    </Sheet>
  )
}

import { useEffect, useState } from 'react'
import { View } from 'react-native'
import { t } from '@/i18n'
import { Body, Input, Micro } from '@/shared/ui/components'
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

type EmergencyFundDetailSheetProps = {
  visible: boolean
  onClose: () => void
  fund: EmergencyFund
  allocations: EmergencyFundAllocation[]
  savingsAccounts: EmergencyFundAccountBalance[]
  onUpdate: (data: { name: string; targetAmount: number; allocations: Array<{ accountId: string; amount: number }> }) => Promise<void> | void
  onDelete: () => Promise<void> | void
}

export function EmergencyFundDetailSheet({
  visible,
  onClose,
  fund,
  allocations,
  savingsAccounts,
  onUpdate,
  onDelete,
}: EmergencyFundDetailSheetProps) {
  const { colors } = useTheme()
  const { showConfirm } = useConfirm()
  const [editing, setEditing] = useState(false)
  const [name, setName] = useState(fund.name)
  const [targetAmount, setTargetAmount] = useState(String(fund.targetAmount))
  const [allocationValues, setAllocationValues] = useState<Record<string, string>>({})
  const accountAllocations = aggregateEmergencyFundAllocations(allocations, savingsAccounts)

  useEffect(() => {
    if (!visible) return
    setEditing(false)
    setName(fund.name)
    setTargetAmount(String(fund.targetAmount))
    setAllocationValues(Object.fromEntries(
      savingsAccounts.map((account) => [String(account.accountId), String(allocations.filter((allocation) => String(allocation.accountId) === String(account.accountId)).reduce((sum, allocation) => sum + allocation.amount, 0))]),
    ))
  }, [allocations, fund.name, fund.targetAmount, savingsAccounts, visible])

  const allocationTotal = savingsAccounts.reduce((sum, account) => sum + (Number.parseFloat((allocationValues[String(account.accountId)] ?? '0').replace(',', '.')) || 0), 0)
  const allocationTotalMatches = Math.abs(allocationTotal - fund.totalAllocated) <= 0.0001

  const confirmDelete = () => showConfirm({
    title: t('wealth.emergency_fund_delete_title'),
    message: t('wealth.emergency_fund_delete_confirm'),
    confirmLabel: t('wealth.emergency_fund_delete_action'),
    destructive: true,
    onConfirm: () => void onDelete(),
  })

  const save = async () => {
    const parsedTarget = Number.parseFloat(targetAmount.replace(',', '.'))
    if (!name.trim() || !Number.isFinite(parsedTarget) || parsedTarget <= 0 || !allocationTotalMatches) return
    await onUpdate({
      name: name.trim(),
      targetAmount: parsedTarget,
      allocations: savingsAccounts.map((account) => ({ accountId: String(account.accountId), amount: Number.parseFloat((allocationValues[String(account.accountId)] ?? '0').replace(',', '.')) || 0 })),
    })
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
        save: { label: t('common.save'), onPress: () => void save(), disabled: !name.trim() || !Number.isFinite(Number.parseFloat(targetAmount.replace(',', '.'))) || Number.parseFloat(targetAmount.replace(',', '.')) <= 0 || !allocationTotalMatches },
        destructive: { label: t('wealth.emergency_fund_delete_action'), onPress: confirmDelete },
      } : { actions: [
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
          <SheetSection label={t('wealth.emergency_fund_account_breakdown')}>
            <View style={{ gap: 8 }}>
              {savingsAccounts.map((account) => (
                <View key={String(account.accountId)} style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                  <Body style={{ flex: 1 }}>{account.name}</Body>
                  <Input value={allocationValues[String(account.accountId)] ?? '0'} onChangeText={(value) => setAllocationValues((current) => ({ ...current, [String(account.accountId)]: value }))} keyboardType="decimal-pad" />
                </View>
              ))}
              <Micro color={allocationTotalMatches ? 'subtext' : 'danger'}>{t('wealth.emergency_fund_allocation_total_hint', { amount: formatFinanceAmount(fund.totalAllocated) })}</Micro>
            </View>
          </SheetSection>
        </>
      ) : <SheetSection label={t('wealth.emergency_fund_account_breakdown')}>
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
      </SheetSection>}
    </Sheet>
  )
}

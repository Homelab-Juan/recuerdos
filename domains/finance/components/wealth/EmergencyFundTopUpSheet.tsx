import { useEffect, useMemo, useState } from 'react'
import { Split } from 'lucide-react-native'
import { View } from 'react-native'
import { t } from '@/i18n'
import { Body, Input, Micro } from '@/shared/ui/components'
import { Button } from '@/shared/ui/components/Button'
import { IconButton } from '@/shared/ui/components/IconButton'
import { ChipGroup } from '@/shared/ui/components/sheets/ChipGroup'
import { Sheet } from '@/shared/ui/components/sheets/Sheet'
import { SheetSection } from '@/shared/ui/components/sheets/SheetSection'
import { useTheme } from '@/shared/ui/theme'
import type {
  EmergencyFundAccountBalance,
  EmergencyFundAllocation,
  EmergencyFundAccountSelection,
} from '@/lib/types/finance'
import type { AccountId } from '@/lib/types/branded'
import { formatFinanceAmount, seedDistributionValues } from '@/domains/finance/utils'

export type EmergencyFundTopUpSheetProps = {
  visible: boolean
  onClose: () => void
  savingsAccounts: EmergencyFundAccountBalance[]
  targetAmount: number
  totalAllocated: number
  onTopUp: (amount: number, selection: EmergencyFundAccountSelection) => void
  currentAllocations: EmergencyFundAllocation[]
  /** Optional top-up amount to pre-fill (the exact shortfall). The user confirms or edits it. */
  prefillAmount?: number
}

export function EmergencyFundTopUpSheet({
  visible,
  onClose,
  savingsAccounts,
  targetAmount,
  totalAllocated,
  onTopUp,
  currentAllocations,
  prefillAmount,
}: EmergencyFundTopUpSheetProps) {
  const { colors } = useTheme()
  const [scope, setScope] = useState<'all' | 'selected'>('all')
  const [selectedIds, setSelectedIds] = useState<string[]>([])
  const [distributionValues, setDistributionValues] = useState<Record<string, string>>({})

  useEffect(() => {
    if (visible) setDistributionValues(seedDistributionValues(
      savingsAccounts.map((account) => ({ accountId: String(account.accountId), balance: account.balance })),
      currentAllocations.map((allocation) => ({ accountId: String(allocation.accountId), amount: allocation.amount })),
      prefillAmount,
    ))
  }, [currentAllocations, savingsAccounts, prefillAmount, visible])

  const selectedBalances = useMemo(() => {
    if (scope === 'all') return savingsAccounts
    return savingsAccounts.filter((account) => selectedIds.includes(String(account.accountId)))
  }, [scope, selectedIds, savingsAccounts])

  const assignedByAccount = useMemo(() => currentAllocations.reduce((result, allocation) => {
    const key = String(allocation.accountId)
    result.set(key, (result.get(key) ?? 0) + allocation.amount)
    return result
  }, new Map<string, number>()), [currentAllocations])
  const amountValue = savingsAccounts.reduce((sum, account) => sum + (Number.parseFloat((distributionValues[String(account.accountId)] ?? '0').replace(',', '.')) || 0), 0)
  const hasInvalidAmount = amountValue <= 0
  const exceedsCapacity = savingsAccounts.some((account) => {
    const assigned = assignedByAccount.get(String(account.accountId)) ?? 0
    const desired = Number.parseFloat((distributionValues[String(account.accountId)] ?? '0').replace(',', '.')) || 0
    return desired > account.balance + assigned + 0.0001
  })
  const goalExceeded =
    Number.isFinite(amountValue) && amountValue > 0 && targetAmount > 0 && totalAllocated + amountValue > targetAmount
  const hasNoAccounts = savingsAccounts.length === 0

  const canSave = !hasInvalidAmount && !exceedsCapacity && !hasNoAccounts && amountValue >= totalAllocated - 0.0001

  const handleSave = () => {
    if (!canSave) return
    const selection: EmergencyFundAccountSelection =
      scope === 'all' ? { scope: 'all', accountAmounts: Object.fromEntries(savingsAccounts.map((account) => [String(account.accountId), Number.parseFloat((distributionValues[String(account.accountId)] ?? '0').replace(',', '.')) || 0])) } : { scope: 'selected', accountIds: selectedIds.map((id) => id as AccountId), accountAmounts: Object.fromEntries(savingsAccounts.map((account) => [String(account.accountId), Number.parseFloat((distributionValues[String(account.accountId)] ?? '0').replace(',', '.')) || 0])) }
    onTopUp(amountValue, selection)
    onClose()
    setDistributionValues({})
    setSelectedIds([])
    setScope('all')
  }

  return (
    <Sheet
      visible={visible}
      onClose={onClose}
      title={t('wealth.emergency_fund_topup')}
      mode="edit"
      footerActions={{
        save: {
          label: t('wealth.emergency_fund_topup_button'),
          disabled: !canSave,
          onPress: handleSave,
        },
      }}
    >
      {goalExceeded && (
        <SheetSection label={t('wealth.emergency_fund_goal_exceeded')}>
          <Body color="subtext">{t('wealth.emergency_fund_goal_exceeded_hint')}</Body>
        </SheetSection>
      )}

      {hasNoAccounts ? (
        <SheetSection label={t('wealth.emergency_fund_account_selection')}>
          <Body color="subtext">{t('wealth.emergency_fund_no_savings_accounts')}</Body>
        </SheetSection>
      ) : (
        <>
          <SheetSection label={t('wealth.emergency_fund_account_selection')}>
            <ChipGroup<'all' | 'selected'>
              options={[
                { value: 'all', label: t('wealth.emergency_fund_all_savings') },
                { value: 'selected', label: t('wealth.emergency_fund_selected_accounts') },
              ]}
              value={scope}
              onChange={(value) => setScope(value)}
            />
            {scope === 'selected' && (
              <View style={{ marginTop: 12, marginLeft: 4, paddingLeft: 12, borderLeftWidth: 3, borderLeftColor: colors.primary }}>
                <ChipGroup<string>
                  multiValue={selectedIds}
                  onMultiChange={setSelectedIds}
                  options={savingsAccounts.map((account) => ({
                    value: String(account.accountId),
                    label: `${account.name}${account.isShared ? ` · ${t('finance.shared_account')}` : ''} · ${formatFinanceAmount(account.balance)}`,
                  }))}
                />
              </View>
            )}
          </SheetSection>

          <View style={{ gap: 12, marginBottom: -12 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
              <Body style={{ fontWeight: '700', letterSpacing: 0.8 }}>{t('wealth.emergency_fund_account_breakdown').toUpperCase()}</Body>
              <IconButton
                icon={<Split size={19} />}
                tone="edit"
                disabled={selectedBalances.length < 2}
                accessibilityLabel={t('wealth.emergency_fund_split_evenly')}
                onPress={() => {
                const visibleAccounts = selectedBalances
                if (visibleAccounts.length === 0) return
                const target = Math.max(totalAllocated, amountValue)
                const share = target / visibleAccounts.length
                setDistributionValues((current) => ({ ...current, ...Object.fromEntries(visibleAccounts.map((account) => [String(account.accountId), String(Math.min(account.balance + (assignedByAccount.get(String(account.accountId)) ?? 0), share))])) }))
              }} />
            </View>
            <View style={{ gap: 10, marginTop: 4 }}>
              {selectedBalances.map((account) => (
                <View key={String(account.accountId)} style={{ flexDirection: 'row', alignItems: 'center', gap: 8, borderBottomWidth: 1, borderBottomColor: colors.border, paddingVertical: 4 }}>
                  <View style={{ flex: 1 }}>
                    <Body>{account.name}</Body>
                  </View>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                    <View style={{ width: 112 }}>
                      <Input value={distributionValues[String(account.accountId)] ?? '0'} onChangeText={(value) => setDistributionValues((current) => ({ ...current, [String(account.accountId)]: value }))} placeholder="0" keyboardType="decimal-pad" />
                    </View>
                    <Button label={t('wealth.max')} variant="secondary" fullWidth={false} onPress={() => setDistributionValues((current) => ({ ...current, [String(account.accountId)]: String(account.balance + (assignedByAccount.get(String(account.accountId)) ?? 0)) }))} />
                  </View>
                </View>
              ))}
              {exceedsCapacity && <Micro color="danger">{t('wealth.emergency_fund_insufficient_balance')}</Micro>}
            </View>
            <View style={{ flexDirection: 'row', justifyContent: 'flex-end', marginTop: 4 }}>
              <Body>{t('wealth.emergency_fund_total', { amount: formatFinanceAmount(amountValue) })}</Body>
            </View>
          </View>
        </>
      )}
    </Sheet>
  )
}

import { useMemo, useState } from 'react'
import { ScrollView, View } from 'react-native'
import { t } from '@/i18n'
import { Body, Input, Micro } from '@/shared/ui/components'
import { Button } from '@/shared/ui/components/Button'
import { ChipGroup } from '@/shared/ui/components/sheets/ChipGroup'
import { Sheet } from '@/shared/ui/components/sheets/Sheet'
import { SheetSection } from '@/shared/ui/components/sheets/SheetSection'
import type {
  EmergencyFundAccountBalance,
  EmergencyFundAccountSelection,
} from '@/lib/types/finance'
import type { AccountId } from '@/lib/types/branded'
import { formatFinanceAmount } from '@/domains/finance/utils'

export type EmergencyFundTopUpSheetProps = {
  visible: boolean
  onClose: () => void
  savingsAccounts: EmergencyFundAccountBalance[]
  targetAmount: number
  totalAllocated: number
  onTopUp: (amount: number, selection: EmergencyFundAccountSelection) => void
}

type ContributionPreviewLine = {
  accountId: string
  name: string
  amount: number
}

function parseAmount(value: string): number {
  return Number.parseFloat(value.replace(',', '.'))
}

function previewLines(
  accounts: EmergencyFundAccountBalance[],
  amount: number,
): ContributionPreviewLine[] {
  if (!Number.isFinite(amount) || amount <= 0) return []
  const ordered = [...accounts].sort((a, b) =>
    String(a.accountId) < String(b.accountId) ? -1 : String(a.accountId) > String(b.accountId) ? 1 : 0,
  )
  let remaining = amount
  const lines: ContributionPreviewLine[] = []
  for (const account of ordered) {
    if (remaining <= 0) break
    const take = Math.min(account.balance, remaining)
    if (take > 0) {
      lines.push({ accountId: String(account.accountId), name: account.name, amount: take })
      remaining -= take
    }
  }
  return lines
}

export function EmergencyFundTopUpSheet({
  visible,
  onClose,
  savingsAccounts,
  targetAmount,
  totalAllocated,
  onTopUp,
}: EmergencyFundTopUpSheetProps) {
  const [scope, setScope] = useState<'all' | 'selected'>('all')
  const [selectedIds, setSelectedIds] = useState<string[]>([])
  const [amount, setAmount] = useState('')

  const selectedBalances = useMemo(() => {
    if (scope === 'all') return savingsAccounts
    return savingsAccounts.filter((account) => selectedIds.includes(String(account.accountId)))
  }, [scope, selectedIds, savingsAccounts])

  const capacity = selectedBalances.reduce((sum, account) => sum + account.balance, 0)
  const amountValue = parseAmount(amount)
  const hasInvalidAmount = !Number.isFinite(amountValue) || amountValue <= 0
  const exceedsCapacity = Number.isFinite(amountValue) && amountValue > capacity + 0.0001
  const goalExceeded =
    Number.isFinite(amountValue) && amountValue > 0 && targetAmount > 0 && totalAllocated + amountValue > targetAmount
  const lines = previewLines(selectedBalances, amountValue)
  const hasNoAccounts = savingsAccounts.length === 0

  const canSave = !hasInvalidAmount && !exceedsCapacity && !hasNoAccounts && lines.length > 0

  const handleSave = () => {
    if (!canSave) return
    const selection: EmergencyFundAccountSelection =
      scope === 'all' ? { scope: 'all' } : { scope: 'selected', accountIds: selectedIds.map((id) => id as AccountId) }
    onTopUp(amountValue, selection)
    onClose()
    setAmount('')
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
              <View style={{ marginTop: 8 }}>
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

          <SheetSection label={t('wealth.emergency_fund_amount_label')}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <View style={{ flex: 1 }}>
                <Input
                  value={amount}
                  onChangeText={setAmount}
                  placeholder={t('wealth.emergency_fund_amount_placeholder')}
                  keyboardType="decimal-pad"
                />
              </View>
              <Button label={t('wealth.max')} variant="secondary" fullWidth={false} onPress={() => setAmount(String(Math.round(capacity * 100) / 100))} />
            </View>
            <Micro color="subtext" style={{ marginTop: 4 }}>
              {t('wealth.emergency_fund_available_capacity', { amount: formatFinanceAmount(capacity) })}
            </Micro>
            {exceedsCapacity && (
              <Micro color="danger" style={{ marginTop: 4 }}>
                {t('wealth.emergency_fund_insufficient_balance')}
              </Micro>
            )}
          </SheetSection>

          {lines.length > 0 && (
            <SheetSection label={t('wealth.emergency_fund_contribution_preview')}>
              <ScrollView style={{ maxHeight: 200 }} nestedScrollEnabled keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
                {lines.map((line) => (
                  <View key={line.accountId} style={{ flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 2 }}>
                    <Body>{line.name}</Body>
                    <Body>{formatFinanceAmount(line.amount)}</Body>
                  </View>
                ))}
              </ScrollView>
              <Body style={{ marginTop: 4 }}>{t('wealth.emergency_fund_total', { amount: formatFinanceAmount(lines.reduce((sum, line) => sum + line.amount, 0)) })}</Body>
            </SheetSection>
          )}
        </>
      )}
    </Sheet>
  )
}

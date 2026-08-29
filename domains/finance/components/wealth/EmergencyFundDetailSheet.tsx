import { View } from 'react-native'
import { t } from '@/i18n'
import { Body, Micro } from '@/shared/ui/components'
import { Sheet } from '@/shared/ui/components/sheets/Sheet'
import { SheetSection } from '@/shared/ui/components/sheets/SheetSection'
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
}

export function EmergencyFundDetailSheet({
  visible,
  onClose,
  fund,
  allocations,
  savingsAccounts,
}: EmergencyFundDetailSheetProps) {
  const { colors } = useTheme()
  const accountAllocations = aggregateEmergencyFundAllocations(allocations, savingsAccounts)

  return (
    <Sheet visible={visible} onClose={onClose} mode="detail" title={fund.name} subtitle={t('wealth.emergency_fund_account_breakdown')} footerActions={{ actions: [
      { label: t('common.close'), onPress: onClose, variant: 'secondary' },
    ] }}>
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
    </Sheet>
  )
}

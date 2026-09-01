import { View } from 'react-native'
import { Body, Caption, Input } from '@/shared/ui/components'
import { formatFinanceAmount } from '@/domains/finance/utils'
import type { SinkingFund } from '@/lib/types/finance'

export function SinkingFundTracker({ fund, required, funded, onFund }: { fund: SinkingFund; required: number; funded: number; onFund: (amount: number) => void }) {
  return <View accessible accessibilityLabel={fund.name}><Body>{fund.name}</Body><Caption>Required {formatFinanceAmount(required)} · Funded {formatFinanceAmount(funded)} · Remaining {formatFinanceAmount(Math.max(0, required - funded))}</Caption><Input accessibilityLabel={`Fund ${fund.name}`} keyboardType="decimal-pad" placeholder="0" onChangeText={value => { const amount = Number(value); if (Number.isFinite(amount)) onFund(amount) }} /></View>
}

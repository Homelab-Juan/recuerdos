import { View } from 'react-native'
import { Body, Caption } from '@/shared/ui/components'
import { formatFinanceAmount } from '@/domains/finance/utils'
import type { SinkingFund } from '@/lib/types/finance'

export function SinkingFundTimeline({ timeline }: { timeline: Array<{ monthKey: string; total: number; entries: Array<{ fund: SinkingFund; required: number; remaining: number; pastDue?: boolean }> }> }) {
  return <View>{timeline.map(month => <View key={month.monthKey} accessible accessibilityLabel={month.monthKey}><Body>{month.monthKey}</Body><Caption>{formatFinanceAmount(month.total)} · {month.entries.length} provisions</Caption>{month.entries.map(entry => <Caption key={`${month.monthKey}-${entry.fund.id}`}>{entry.fund.name}: {formatFinanceAmount(entry.remaining)}{entry.pastDue ? ' · past due' : ''}</Caption>)}</View>)}</View>
}

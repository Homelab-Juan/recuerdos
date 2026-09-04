import { useState } from 'react'
import { View, StyleSheet, ScrollView, Pressable } from 'react-native'
import { Badge, Body, Button, Caption, IconButton, Micro } from '@/shared/ui/components'
import { formatFinanceAmount, provisioningFlagFor } from '../utils'
import { useTheme } from '@/shared/ui/theme'
import { t, getLocale } from '@/i18n'
import type { AnnualProvisioning } from '../hooks/useAnnualProvisioning'
import { nextOccurrenceForRecurring } from '../utils'
import { ChevronDown, ChevronUp } from 'lucide-react-native'

export function AnnualProvisioningCard({ data, onTopUp }: { data: AnnualProvisioning; onTopUp?: (amount: number) => void }) {
  const { colors } = useTheme()
  const [expanded, setExpanded] = useState(true)
  const formatDay = (key: string) => new Intl.DateTimeFormat(getLocale() === 'es' ? 'es' : 'en', { day: 'numeric', month: 'short' }).format(new Date(`${key}T12:00:00`))
  const status = (value: string) => t(`finance.annual_status_${value}` as never)

  return (
    <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border }]}>
      <Pressable onPress={() => setExpanded((p) => !p)} style={styles.header} accessibilityRole="button" accessibilityLabel={t('finance.annual_provisioning')}>
        <View style={styles.headerTitleRow}>
          <Micro color="subtext">{t('finance.annual_provisioning').toUpperCase()}</Micro>
          <Body style={{ color: colors.primary, fontWeight: '800' }}>{formatFinanceAmount(data.heroQuota)}</Body>
        </View>
        <IconButton
          icon={expanded ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
          tone="neutral"
          onPress={() => setExpanded((p) => !p)}
          accessibilityLabel={expanded ? t('common.collapse') : t('common.expand')}
          style={styles.expandButton}
        />
      </Pressable>

      <Caption color="subtext">{t('finance.annual_provisioning_monthly')} · {formatFinanceAmount(data.averageQuota)} {t('finance.annual_provisioning_average')}</Caption>
      <Caption color="subtext">{t('finance.annual_target')}: {formatFinanceAmount(data.yearPlan.total)} → {formatFinanceAmount(data.targetQuota ?? data.averageQuota)}</Caption>

      {expanded ? (
        <>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.gridScroll}>
            {data.yearPlan.months.map((month) => (
              <View key={month.monthKey} style={[styles.month, { backgroundColor: colors.inputBg ?? colors.card }]}>
                <Caption color="subtext" style={{ fontSize: 11 }}>{month.monthKey.slice(5)}</Caption>
                <Body style={{ fontSize: 13, fontWeight: '600' }}>{formatFinanceAmount(month.total)}</Body>
              </View>
            ))}
          </ScrollView>

          <View style={styles.footer}>
            <Caption color="subtext">{t('finance.annual_provisioning_total')}</Caption>
            <Body style={{ fontWeight: '700' }}>{formatFinanceAmount(data.yearPlan.total)}</Body>
          </View>

          {data.obligations.length === 0 ? (
            <Caption color="subtext">{t('finance.annual_provisioning_empty')}</Caption>
          ) : (
            data.obligations.map(({ parent, children, cycle }) => {
              const flag = provisioningFlagFor(cycle)
              return (
                <View key={parent.id} style={[styles.obligation, { borderTopColor: colors.border }]}>
                  <View style={styles.obligationHeader}>
                    <View style={{ flex: 1, gap: 2 }}>
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                        <Body style={{ fontWeight: '700' }}>{parent.name}</Body>
                        {flag ? (
                          <>
                            <Badge tone={flag.tone} label={formatFinanceAmount(flag.gap)} />
                            {onTopUp ? <Button label={t('wealth.reserve_top_up')} variant="secondary" fullWidth={false} onPress={() => onTopUp(flag.gap)} /> : null}
                          </>
                        ) : null}
                      </View>
                      <Caption color="subtext">{t('finance.annual_provisioning_total')}: {formatFinanceAmount(children.reduce((sum, child) => sum + child.amount, 0))} · {status(cycle.state)}</Caption>
                      <Caption color="subtext">{t('finance.annual_next_due')}: {children[0] ? formatDay(children.map((child) => nextDayKey(child)).sort()[0]!) : '—'} · {t('finance.annual_shortfall')}: {formatFinanceAmount(cycle.shortfall)}</Caption>
                    </View>
                    <Body style={{ color: colors.primary, fontWeight: '700' }}>
                      {formatFinanceAmount(cycle.plannedMonthly)}
                    </Body>
                  </View>
                  {children.map((child) => (
                    <View key={child.id} style={styles.installment}>
                      <Caption color="subtext">{nextDayKey(child) ? formatDay(nextDayKey(child)) : child.frequency}</Caption>
                      <Caption style={{ fontWeight: '600' }}>{formatFinanceAmount(child.amount)}</Caption>
                    </View>
                  ))}
                </View>
              )
            })
          )}
        </>
      ) : null}
    </View>
  )
}

function nextDayKey(child: Parameters<typeof nextOccurrenceForRecurring>[0]): string {
  const date = nextOccurrenceForRecurring(child)
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

const styles = StyleSheet.create({
  card: { borderWidth: 1, borderRadius: 14, padding: 14, gap: 6, marginBottom: 12 },
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  headerTitleRow: { flexDirection: 'row', alignItems: 'center', gap: 8, flex: 1, justifyContent: 'space-between', paddingRight: 8 },
  expandButton: { width: 28, height: 28 },
  gridScroll: { flexDirection: 'row', gap: 6, paddingVertical: 4 },
  month: { width: 68, padding: 6, borderRadius: 8, gap: 2, alignItems: 'center' },
  footer: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 4 },
  obligation: { borderTopWidth: 1, marginTop: 8, paddingTop: 8, gap: 4 },
  obligationHeader: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  installment: { flexDirection: 'row', justifyContent: 'space-between', paddingLeft: 8 },
})

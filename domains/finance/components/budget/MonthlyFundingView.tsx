import { t } from '@/i18n';
import { Body } from '@/shared/ui/components';
import { useTheme } from '@/shared/ui/theme';
import { StyleSheet, View } from 'react-native';
import { formatFinanceAmount } from '../../utils';
import type { MonthlyPlanningModel } from '../../utils/monthlyPlanning';

export function MonthlyFundingView({ model }: { model: MonthlyPlanningModel }) {
  const { colors } = useTheme();
  return <View accessibilityRole="summary">
    <View style={[styles.summary, { borderColor: colors.border, backgroundColor: colors.card }]}>
      <View><Body color="subtext">{t('finance.monthly_required')}</Body><Body style={styles.total}>{formatFinanceAmount(model.totals.monthlyRequired)}</Body></View>
      <View><Body color="subtext">{t('finance.monthly_transfer_needed')}</Body><Body style={[styles.total, { color: colors.primary }]}>{formatFinanceAmount(model.totals.transferNeeded)}</Body></View>
    </View>
    {Object.entries(model.byAccount).map(([id, row]) => <View key={id} style={[styles.row, { borderColor: colors.border }]} accessibilityRole="summary" accessibilityLabel={t('finance.monthly_account_summary', { account: row.name, balance: formatFinanceAmount(row.currentBalance), required: formatFinanceAmount(row.monthlyRequired), transfer: formatFinanceAmount(row.transferNeeded) })}><View style={styles.name}><Body style={styles.accountName}>{row.name}</Body><Body color="subtext">{t('finance.current_balance')}: {formatFinanceAmount(row.currentBalance)}</Body></View><View accessible accessibilityLabel={t('finance.monthly_required_value', { amount: formatFinanceAmount(row.monthlyRequired) })}><Body color="subtext">{t('finance.monthly_required')}</Body><Body>{formatFinanceAmount(row.monthlyRequired)}</Body></View><View accessible accessibilityLabel={t('finance.send_to_account_value', { amount: formatFinanceAmount(row.transferNeeded) })}><Body color="subtext">{t('finance.send_to_account')}</Body><Body style={{ color: row.transferNeeded > 0 ? colors.primary : colors.success }}>{formatFinanceAmount(row.transferNeeded)}</Body></View></View>)}
    {model.unallocated.monthlyRequired > 0 ? <View style={[styles.unallocated, { borderColor: colors.border }]}><Body style={styles.accountName}>{t('finance.unallocated_planned')}</Body><Body>{formatFinanceAmount(model.unallocated.monthlyRequired)}</Body></View> : null}
  </View>;
}
const styles = StyleSheet.create({ summary: { borderWidth: 1, borderRadius: 12, padding: 14, marginBottom: 12, flexDirection: 'row', justifyContent: 'space-between', gap: 12 }, total: { fontSize: 18, fontWeight: '700', marginTop: 3 }, row: { borderBottomWidth: StyleSheet.hairlineWidth, paddingVertical: 12, gap: 8, flexDirection: 'row', flexWrap: 'wrap' }, name: { flex: 1, minWidth: 120 }, accountName: { fontWeight: '700' }, unallocated: { borderWidth: 1, borderRadius: 10, padding: 12, marginTop: 14 }, });

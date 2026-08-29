import { t } from '@/i18n';
import { Body } from '@/shared/ui/components';
import { useResponsiveLayout } from '@/shared/hooks';
import { useTheme } from '@/shared/ui/theme';
import { StyleSheet, View } from 'react-native';
import { formatFinanceAmount } from '../../utils';
import type { MonthlyPlanningModel, MonthlyPlannedItem } from '../../utils/monthlyPlanning';

export function BudgetCalendarView({ model }: { model: MonthlyPlanningModel }) {
  const { colors } = useTheme();
  const { compact } = useResponsiveLayout();
  const { year, month } = (() => { const [y, m] = model.monthKey.split('-').map(Number); return { year: y, month: m }; })();
  const daysInMonth = new Date(year, month, 0).getDate();
  const firstDay = new Date(year, month - 1, 1).getDay();
  const mondayOffset = (firstDay + 6) % 7;
  const byDay = new Map<string, MonthlyPlannedItem[]>();
  model.datedItems.forEach((item) => { if (item.dayKey) byDay.set(item.dayKey, [...(byDay.get(item.dayKey) ?? []), item]); });
  const renderItem = (item: MonthlyPlannedItem) => (
    <View key={item.id} style={[styles.item, { backgroundColor: item.kind === 'income' ? colors.success + '22' : colors.primary + '18' }]}>
      <Body numberOfLines={1} style={styles.itemLabel}>{item.label}</Body>
      <Body numberOfLines={1} style={{ color: item.kind === 'income' ? colors.success : colors.text }}>{formatFinanceAmount(item.amount)}</Body>
    </View>
  );
  const undated = model.undatedItems;
  return (
    <View accessibilityRole="summary">
      <View style={[styles.summary, { borderColor: colors.border, backgroundColor: colors.card }]}>
        <Body color="subtext">{t('finance.monthly_planned_total')}</Body>
        <Body style={styles.total}>{formatFinanceAmount(model.totals.monthlyRequired)}</Body>
      </View>
      <View style={styles.weekHeader}>{['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'].map((day) => <Body key={day} color="subtext" style={styles.weekDay}>{t(`finance.${day}`).slice(0, 3)}</Body>)}</View>
      {compact ? (
        <View>{Array.from({ length: daysInMonth }, (_, i) => { const dayKey = `${model.monthKey}-${String(i + 1).padStart(2, '0')}`; const items = byDay.get(dayKey) ?? []; return items.length ? <View key={dayKey} style={[styles.mobileDay, { borderColor: colors.border }]}><Body style={styles.dayNumber}>{i + 1}</Body><View style={styles.items}>{items.map(renderItem)}</View></View> : null; })}</View>
      ) : (
        <View style={styles.grid}>{Array.from({ length: mondayOffset }, (_, i) => <View key={`empty-${i}`} style={[styles.cell, { borderColor: colors.border }]} />)}{Array.from({ length: daysInMonth }, (_, i) => { const day = i + 1; const dayKey = `${model.monthKey}-${String(day).padStart(2, '0')}`; return <View key={dayKey} style={[styles.cell, { borderColor: colors.border }]}><Body style={styles.dayNumber}>{day}</Body>{(byDay.get(dayKey) ?? []).map(renderItem)}</View>; })}</View>
      )}
      {undated.length ? <View style={[styles.undated, { borderColor: colors.border }]}><Body style={styles.sectionTitle}>{t('finance.monthly_undated')}</Body>{undated.map(renderItem)}</View> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  summary: { borderWidth: 1, borderRadius: 12, padding: 12, marginBottom: 12, flexDirection: 'row', justifyContent: 'space-between' },
  total: { fontWeight: '700' }, weekHeader: { flexDirection: 'row' }, weekDay: { flex: 1, textAlign: 'center', fontSize: 11 }, grid: { flexDirection: 'row', flexWrap: 'wrap' }, cell: { width: '14.2857%', minHeight: 92, borderWidth: StyleSheet.hairlineWidth, padding: 4 }, mobileDay: { flexDirection: 'row', borderBottomWidth: StyleSheet.hairlineWidth, paddingVertical: 8 }, dayNumber: { width: 30, fontWeight: '700' }, items: { flex: 1 }, item: { borderRadius: 5, padding: 3, marginTop: 3 }, itemLabel: { fontSize: 11 }, undated: { borderWidth: 1, borderRadius: 12, padding: 10, marginTop: 14 }, sectionTitle: { fontWeight: '700', marginBottom: 6 },
});

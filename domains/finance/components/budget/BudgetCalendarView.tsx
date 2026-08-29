import { t } from '@/i18n';
import { useResponsiveLayout } from '@/shared/hooks';
import { Body } from '@/shared/ui/components';
import { useTheme } from '@/shared/ui/theme';
import { useMemo, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { formatFinanceAmount } from '../../utils';
import type { MonthlyPlanningModel, MonthlyPlannedItem } from '../../utils/monthlyPlanning';

export function BudgetCalendarView({ model }: { model: MonthlyPlanningModel }) {
  const { colors } = useTheme();
  const { compact } = useResponsiveLayout();
  const sourceMarker: Record<MonthlyPlannedItem['source'], string> = {
    recurring: t('finance.monthly_source_marker_recurring'),
    loan: t('finance.monthly_source_marker_loan'),
    budgetRule: t('finance.monthly_source_marker_budgetRule'),
  };
  const [selectedDayKey, setSelectedDayKey] = useState<string | null>(null);
  const [year, month] = model.monthKey.split('-').map(Number);
  const daysInMonth = new Date(year, month, 0).getDate();
  const mondayOffset = (new Date(year, month - 1, 1).getDay() + 6) % 7;
  const byDay = useMemo(() => {
    const result = new Map<string, MonthlyPlannedItem[]>();
    for (const item of model.datedItems) if (item.dayKey) result.set(item.dayKey, [...(result.get(item.dayKey) ?? []), item]);
    return result;
  }, [model.datedItems]);
  const selectedItems = selectedDayKey ? (byDay.get(selectedDayKey) ?? []) : [];
  const dayTotal = (items: MonthlyPlannedItem[]) => items.reduce((sum, item) => sum + (item.kind === 'expense' ? item.amount : 0), 0);
  const renderDay = (day: number) => {
    const dayKey = `${model.monthKey}-${String(day).padStart(2, '0')}`;
    const items = byDay.get(dayKey) ?? [];
    const markerSources = [...new Set(items.map((item) => item.source))];
    const sources = [...new Set(items.map((item) => t(`finance.monthly_source_${item.source}`)))].join(', ');
    return <Pressable key={dayKey} onPress={() => items.length && setSelectedDayKey(dayKey)} disabled={!items.length} accessibilityRole={items.length ? 'button' : 'text'} accessibilityLabel={items.length ? t('finance.monthly_day_summary', { day: String(day), count: String(items.length), amount: formatFinanceAmount(dayTotal(items)), sources }) : t('finance.monthly_day_empty', { day: String(day) })} style={[styles.cell, compact && styles.compactCell, { borderColor: colors.border, backgroundColor: colors.cardAlt ?? colors.card }, selectedDayKey === dayKey ? { borderColor: colors.primary, backgroundColor: colors.card } : null]}>
      <Body style={styles.dayNumber}>{day}</Body>
      {items.length ? <View style={styles.cellSummary}>
        <Body style={[styles.dayTotal, { color: colors.primary }]}>{formatFinanceAmount(dayTotal(items))}</Body>
        <Body color="subtext" style={styles.count}>{t('finance.monthly_payment_count', { count: String(items.length) })}</Body>
        <View style={styles.markers} accessibilityElementsHidden>
          {markerSources.map((source) => <View key={source} style={[styles.marker, { borderColor: colors.border, backgroundColor: colors.primary + '16' }]}><Body style={[styles.markerText, { color: colors.primary }]}>{sourceMarker[source]}</Body></View>)}
        </View>
      </View> : null}
    </Pressable>;
  };
  return <View accessibilityRole="summary">
    <View style={[styles.summary, { borderColor: colors.border, backgroundColor: colors.card }]}><Body color="subtext">{t('finance.monthly_planned_total')}</Body><Body style={styles.total}>{formatFinanceAmount(model.totals.monthlyRequired)}</Body></View>
    {!compact ? <View style={styles.weekHeader}>{['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'].map((day) => <Body key={day} color="subtext" style={styles.weekDay}>{t(`finance.${day}`).slice(0, 3)}</Body>)}</View> : null}
    {compact ? <View>{Array.from({ length: daysInMonth }, (_, i) => renderDay(i + 1))}</View> : <View style={styles.grid}>{Array.from({ length: mondayOffset }, (_, i) => <View key={`empty-${i}`} style={[styles.cell, { borderColor: colors.border }]} />)}{Array.from({ length: daysInMonth }, (_, i) => renderDay(i + 1))}</View>}
    {selectedDayKey && selectedItems.length ? <View style={[styles.detail, { borderColor: colors.border, backgroundColor: colors.card }]} accessibilityRole="summary" accessibilityLabel={t('finance.monthly_selected_day', { day: selectedDayKey, count: String(selectedItems.length) })}><Body style={styles.sectionTitle}>{selectedDayKey}: {t('finance.monthly_payments')}</Body>{selectedItems.map((item) => <View key={item.id} style={[styles.detailRow, { borderBottomColor: colors.border }]} accessibilityRole="text" accessibilityLabel={t('finance.monthly_payment_detail', { label: item.label, amount: formatFinanceAmount(item.amount), source: t(`finance.monthly_source_${item.source}`) })}><View style={styles.detailName}><Body style={styles.detailLabel}>{item.label}</Body><Body color="subtext">{t(`finance.monthly_source_${item.source}`)}</Body></View><Body style={styles.detailAmount}>{formatFinanceAmount(item.amount)}</Body></View>)}</View> : null}
    {model.undatedItems.length ? <View style={[styles.undated, { borderColor: colors.border }]}><Body style={styles.sectionTitle}>{t('finance.monthly_undated')}</Body>{model.undatedItems.map((item) => <View key={item.id} style={[styles.detailRow, { borderBottomColor: colors.border }]} accessibilityRole="text" accessibilityLabel={t('finance.monthly_payment_detail', { label: item.label, amount: formatFinanceAmount(item.amount), source: t(`finance.monthly_source_${item.source}`) })}><View style={styles.detailName}><Body>{item.label}</Body><Body color="subtext">{t(`finance.monthly_source_${item.source}`)}</Body></View><Body style={styles.detailAmount}>{formatFinanceAmount(item.amount)}</Body></View>)}</View> : null}
  </View>;
}

const styles = StyleSheet.create({
  summary: { borderWidth: 1, borderRadius: 12, padding: 12, marginBottom: 12, flexDirection: 'row', justifyContent: 'space-between' }, total: { fontWeight: '700' }, weekHeader: { flexDirection: 'row' }, weekDay: { flex: 1, textAlign: 'center', fontSize: 11 }, grid: { flexDirection: 'row', flexWrap: 'wrap' }, cell: { width: '14.2857%', minHeight: 88, borderWidth: StyleSheet.hairlineWidth, padding: 5 }, compactCell: { width: '100%' }, dayNumber: { fontWeight: '700' }, cellSummary: { gap: 2 }, dayTotal: { fontWeight: '700', marginTop: 7, fontSize: 11, flexShrink: 1 }, count: { fontSize: 10 }, markers: { flexDirection: 'row', flexWrap: 'wrap', gap: 3, marginTop: 3 }, marker: { minWidth: 17, height: 17, paddingHorizontal: 4, borderRadius: 9, borderWidth: StyleSheet.hairlineWidth, alignItems: 'center', justifyContent: 'center' }, markerText: { fontSize: 9, fontWeight: '700' }, detail: { borderWidth: 1, borderRadius: 12, padding: 12, marginTop: 14 }, undated: { borderWidth: 1, borderRadius: 12, padding: 12, marginTop: 14 }, sectionTitle: { fontWeight: '700', marginBottom: 8 }, detailRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 10, borderBottomWidth: StyleSheet.hairlineWidth }, detailName: { flex: 1, minWidth: 0 }, detailLabel: { flexShrink: 1 }, detailAmount: { fontWeight: '700', marginLeft: 12 },
});

import { getLocale, t } from '@/i18n';
import { Body } from '@/shared/ui/components';
import { DatePickerField } from '@/shared/ui/components/sheets/DatePickerField';
import { useTheme } from '@/shared/ui/theme';
import { dayKeyToDate, toDayKey } from '@/shared/utils/dateUtils';
import { useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

type FinanceDatePickerProps = {
  selectedDate: Date;
  onDateChange: (date: Date) => void;
  onPrevDay: () => void;
  onNextDay: () => void;
  onPrevMonth: () => void;
  onNextMonth: () => void;
  onGoToToday: () => void;
};

export function FinanceDatePicker({
  selectedDate,
  onDateChange,
  onPrevDay,
  onNextDay,
  onPrevMonth,
  onNextMonth,
  onGoToToday,
}: FinanceDatePickerProps) {
  const { colors } = useTheme();
  const [showDatePicker, setShowDatePicker] = useState(false);
  const locale = getLocale();

  const formattedDate = useMemo(() => new Intl.DateTimeFormat(locale, {
    day: 'numeric', month: 'long',
  }).format(selectedDate), [selectedDate, locale]);

  return (
    <>
      <View style={[styles.pill, { borderColor: colors.border, backgroundColor: colors.card }]}>
        <Pressable onPress={onPrevMonth} hitSlop={8} accessibilityRole="button" accessibilityLabel={t('finance.previous_month')} style={styles.arrowButton}>
          <Text style={[styles.arrowText, { color: colors.subtext }]}>{'\u00AB'}</Text>
        </Pressable>
        <Pressable onPress={onPrevDay} hitSlop={8} accessibilityRole="button" accessibilityLabel={t('finance.previous_day')} style={styles.arrowButton}>
          <Text style={[styles.arrowText, { color: colors.subtext }]}>{'\u2039'}</Text>
        </Pressable>
        <Pressable onPress={() => setShowDatePicker(true)} onLongPress={onGoToToday} style={styles.labelButton} accessibilityRole="button" accessibilityLabel={t('finance.choose_date')}>
          <Body style={styles.dateLabel}>{formattedDate}</Body>
        </Pressable>
        <Pressable onPress={onNextDay} hitSlop={8} accessibilityRole="button" accessibilityLabel={t('finance.next_day')} style={styles.arrowButton}>
          <Text style={[styles.arrowText, { color: colors.subtext }]}>{'\u203A'}</Text>
        </Pressable>
        <Pressable onPress={onNextMonth} hitSlop={8} accessibilityRole="button" accessibilityLabel={t('finance.next_month')} style={styles.arrowButton}>
          <Text style={[styles.arrowText, { color: colors.subtext }]}>{'\u00BB'}</Text>
        </Pressable>
      </View>
      <DatePickerField value={toDayKey(selectedDate)} onChange={(dayKey) => { setShowDatePicker(false); onDateChange(dayKeyToDate(dayKey)); }} open={showDatePicker} onOpenChange={setShowDatePicker} inline={false} />
    </>
  );
}

const styles = StyleSheet.create({
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    paddingVertical: 8,
    paddingHorizontal: 10,
    borderRadius: 999,
    borderWidth: 1,
    marginHorizontal: 16,
    marginBottom: 12,
  },
  arrowButton: {
    paddingHorizontal: 4,
    paddingVertical: 2,
    minWidth: 24,
    alignItems: 'center',
    justifyContent: 'center',
  },
  arrowText: {
    fontWeight: '700',
    fontSize: 14,
    lineHeight: 18,
  },
  labelButton: { paddingHorizontal: 8, paddingVertical: 2 },
  dateLabel: {
    fontWeight: '700',
  },
});

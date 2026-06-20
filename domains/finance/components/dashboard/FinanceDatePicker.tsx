import { getLocale } from '@/i18n';
import { Body } from '@/ui/components';
import { useTheme } from '@/ui/theme';
import { toDayKey } from '@/utils/dateUtils';
import DateTimePicker from '@react-native-community/datetimepicker';
import { useMemo, useState } from 'react';
import { Platform, Pressable, StyleSheet, Text, View } from 'react-native';

type FinanceDatePickerProps = {
  selectedDate: Date;
  onDateChange: (date: Date) => void;
  onPrevDay: () => void;
  onNextDay: () => void;
  onPrevMonth: () => void;
  onNextMonth: () => void;
  onGoToToday: () => void;
};

// "D de MMM" for the current year, "D de MMM/YY" for any other year.
// Example: "20 de junio" today, "20 de junio/25" last year.
function formatPillDate(date: Date, locale: string, currentYear: number): string {
  const formatted = new Intl.DateTimeFormat(locale, {
    day: 'numeric',
    month: 'long',
  }).format(date);
  if (date.getFullYear() === currentYear) {
    return formatted;
  }
  const yy = String(date.getFullYear()).slice(-2);
  return `${formatted}/${yy}`;
}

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

  const formattedDate = useMemo(
    () => formatPillDate(selectedDate, locale, new Date().getFullYear()),
    [selectedDate, locale],
  );

  return (
    <>
      <View style={[styles.pill, { borderColor: colors.border, backgroundColor: colors.card }]}>
        <Pressable
          onPress={onPrevMonth}
          hitSlop={8}
          accessibilityRole="button"
          accessibilityLabel="Mes anterior"
          style={styles.arrowButton}
        >
          <Text style={[styles.arrowText, { color: colors.subtext }]}>{'\u00AB'}</Text>
        </Pressable>
        <Pressable
          onPress={onPrevDay}
          hitSlop={8}
          accessibilityRole="button"
          accessibilityLabel="Día anterior"
          style={styles.arrowButton}
        >
          <Text style={[styles.arrowText, { color: colors.subtext }]}>{'\u2039'}</Text>
        </Pressable>
        <Pressable
          onPress={() => setShowDatePicker(true)}
          onLongPress={onGoToToday}
          style={styles.labelButton}
          accessibilityRole="button"
          accessibilityLabel="Elegir fecha"
        >
          <Body style={styles.dateLabel}>{formattedDate}</Body>
        </Pressable>
        <Pressable
          onPress={onNextDay}
          hitSlop={8}
          accessibilityRole="button"
          accessibilityLabel="Día siguiente"
          style={styles.arrowButton}
        >
          <Text style={[styles.arrowText, { color: colors.subtext }]}>{'\u203A'}</Text>
        </Pressable>
        <Pressable
          onPress={onNextMonth}
          hitSlop={8}
          accessibilityRole="button"
          accessibilityLabel="Mes siguiente"
          style={styles.arrowButton}
        >
          <Text style={[styles.arrowText, { color: colors.subtext }]}>{'\u00BB'}</Text>
        </Pressable>
      </View>

      {showDatePicker ? (
        <View style={[styles.pickerContainer, { borderColor: colors.border, backgroundColor: colors.card }]}>
          <DateTimePicker
            value={selectedDate}
            mode="date"
            display={Platform.OS === 'ios' ? 'inline' : 'default'}
            themeVariant="light"
            accentColor={colors.primary}
            style={styles.calendarPicker}
            onChange={(event, newDate) => {
              if (Platform.OS !== 'ios') setShowDatePicker(false);
              if (newDate && event.type !== 'dismissed') {
                onDateChange(newDate);
              }
            }}
          />
          {Platform.OS === 'ios' ? (
            <Pressable
              style={[styles.donePill, { borderColor: colors.border, backgroundColor: colors.background }]}
              onPress={() => setShowDatePicker(false)}
            >
              <Text style={{ color: colors.text, fontWeight: '700', fontSize: 14 }}>
                OK
              </Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}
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
  labelButton: {
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  dateLabel: {
    fontWeight: '700',
  },
  pickerContainer: {
    marginHorizontal: 16,
    marginTop: -4,
    marginBottom: 12,
    borderRadius: 16,
    borderWidth: 1,
    overflow: 'hidden',
    alignItems: 'center',
  },
  calendarPicker: {
    width: '100%',
  },
  donePill: {
    paddingVertical: 10,
    paddingHorizontal: 32,
    borderRadius: 20,
    borderWidth: 1,
    marginVertical: 12,
  },
});

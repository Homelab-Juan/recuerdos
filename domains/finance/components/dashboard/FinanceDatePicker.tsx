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

  const formattedDate = useMemo(() => {
    return new Intl.DateTimeFormat(locale, {
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    }).format(selectedDate);
  }, [selectedDate, locale]);

  return (
    <>
      <View style={[styles.container, { borderColor: colors.border, backgroundColor: colors.card }]}>
        <Pressable onPress={onPrevMonth} style={styles.arrowButton}>
          <Body color="subtext" style={styles.arrowText}>{'\u00AB'}</Body>
        </Pressable>
        <Pressable onPress={onPrevDay} style={styles.arrowButton}>
          <Body color="subtext" style={styles.arrowText}>{'\u2039'}</Body>
        </Pressable>
        <Pressable
          onPress={() => setShowDatePicker(true)}
          onLongPress={onGoToToday}
          style={styles.labelButton}
        >
          <Body style={styles.dateLabel}>{formattedDate}</Body>
        </Pressable>
        <Pressable onPress={onNextDay} style={styles.arrowButton}>
          <Body color="subtext" style={styles.arrowText}>{'\u203A'}</Body>
        </Pressable>
        <Pressable onPress={onNextMonth} style={styles.arrowButton}>
          <Body color="subtext" style={styles.arrowText}>{'\u00BB'}</Body>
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
  container: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 2,
    paddingVertical: 6,
    paddingHorizontal: 4,
    borderRadius: 20,
    borderWidth: 1,
    marginHorizontal: 16,
    marginBottom: 12,
  },
  arrowButton: {
    padding: 6,
  },
  arrowText: {
    fontWeight: '700',
  },
  labelButton: {
    paddingHorizontal: 8,
    paddingVertical: 4,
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

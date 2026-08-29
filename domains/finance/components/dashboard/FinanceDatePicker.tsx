import { getLocale } from '@/i18n';
import { Body } from '@/shared/ui/components';
import { useTheme } from '@/shared/ui/theme';
import { useMemo } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

type FinanceDatePickerProps = {
  monthKey: string;
  onPrevMonth: () => void;
  onNextMonth: () => void;
  onPrevYear: () => void;
  onNextYear: () => void;
};

export function FinanceDatePicker({
  monthKey,
  onPrevMonth,
  onNextMonth,
  onPrevYear,
  onNextYear,
}: FinanceDatePickerProps) {
  const { colors } = useTheme();
  const locale = getLocale();

  const formattedMonth = useMemo(() => {
    const date = new Date(`${monthKey}-01T12:00:00`);
    const month = new Intl.DateTimeFormat(locale, { month: 'long' }).format(date);
    const capitalizedMonth = month.charAt(0).toLocaleUpperCase(locale) + month.slice(1);
    return date.getFullYear() === new Date().getFullYear()
      ? capitalizedMonth
      : `${capitalizedMonth} ${date.getFullYear()}`;
  },
    [monthKey, locale],
  );

  return (
    <View style={[styles.pill, { borderColor: colors.border, backgroundColor: colors.card }]}>
      <Pressable
        onPress={onPrevYear}
        hitSlop={8}
        accessibilityRole="button"
        accessibilityLabel="Año anterior"
        style={styles.arrowButton}
      >
        <Text style={[styles.arrowText, { color: colors.subtext }]}>{'\u00AB'}</Text>
      </Pressable>
      <Pressable
        onPress={onPrevMonth}
        hitSlop={8}
        accessibilityRole="button"
        accessibilityLabel="Mes anterior"
        style={styles.arrowButton}
      >
        <Text style={[styles.arrowText, { color: colors.subtext }]}>{'\u2039'}</Text>
      </Pressable>
      <Body style={styles.monthLabel}>{formattedMonth}</Body>
      <Pressable
        onPress={onNextMonth}
        hitSlop={8}
        accessibilityRole="button"
        accessibilityLabel="Mes siguiente"
        style={styles.arrowButton}
      >
        <Text style={[styles.arrowText, { color: colors.subtext }]}>{'\u203A'}</Text>
      </Pressable>
      <Pressable
        onPress={onNextYear}
        hitSlop={8}
        accessibilityRole="button"
        accessibilityLabel="Año siguiente"
        style={styles.arrowButton}
      >
        <Text style={[styles.arrowText, { color: colors.subtext }]}>{'\u00BB'}</Text>
      </Pressable>
    </View>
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
  monthLabel: {
    fontWeight: '700',
  },
});

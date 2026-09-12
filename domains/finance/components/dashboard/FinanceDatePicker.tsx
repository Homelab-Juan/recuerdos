import { t } from '@/i18n';
import { Body } from '@/shared/ui/components';
import { useMemo } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { formatFinanceMonthLabel } from '../../utils';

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
  const formattedMonth = useMemo(() => {
    return formatFinanceMonthLabel(monthKey, 'picker');
  }, [monthKey]);

  return (
    <View className="border-border bg-card" style={styles.pill}>
      <Pressable onPress={onPrevYear} hitSlop={8} accessibilityRole="button" accessibilityLabel="Año anterior" style={styles.arrowButton}>
        <Text className="text-subtext" style={styles.arrowText}>{'\u00AB'}</Text>
      </Pressable>
      <Pressable onPress={onPrevMonth} hitSlop={8} accessibilityRole="button" accessibilityLabel={t('finance.previous_month')} style={styles.arrowButton}>
        <Text className="text-subtext" style={styles.arrowText}>{'\u2039'}</Text>
      </Pressable>
      <Body style={styles.monthLabel}>{formattedMonth}</Body>
      <Pressable onPress={onNextMonth} hitSlop={8} accessibilityRole="button" accessibilityLabel={t('finance.next_month')} style={styles.arrowButton}>
        <Text className="text-subtext" style={styles.arrowText}>{'\u203A'}</Text>
      </Pressable>
      <Pressable onPress={onNextYear} hitSlop={8} accessibilityRole="button" accessibilityLabel="Año siguiente" style={styles.arrowButton}>
        <Text className="text-subtext" style={styles.arrowText}>{'\u00BB'}</Text>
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

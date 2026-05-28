import { Body, Caption } from '@/ui/components';
import { useTheme } from '@/ui/theme';
import { Pressable, View } from 'react-native';

import { formatFinanceMonthLabel } from '../../utils';

type FinanceMonthNavigatorProps = {
  monthKey: string;
  onPrev: () => void;
  onNext: () => void;
};

export function FinanceMonthNavigator({ monthKey, onPrev, onNext }: FinanceMonthNavigatorProps) {
  const { colors } = useTheme();
  const label = formatFinanceMonthLabel(monthKey, 'short');

  return (
    <View style={[styles.container, { borderColor: colors.border }]}>
      <Pressable onPress={onPrev} style={styles.arrowButton}>
        <Body color="subtext" style={styles.arrowText}>‹</Body>
      </Pressable>
      <Caption style={styles.monthLabel}>{label}</Caption>
      <Pressable onPress={onNext} style={styles.arrowButton}>
        <Body color="subtext" style={styles.arrowText}>›</Body>
      </Pressable>
    </View>
  );
}

const styles = {
  container: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: 6,
    paddingVertical: 6,
    paddingHorizontal: 10,
    borderRadius: 20,
    borderWidth: 1,
  },
  arrowButton: {
    padding: 2,
  },
  arrowText: {
    fontWeight: '700' as const,
  },
  monthLabel: {
    fontWeight: '700' as const,
  },
};
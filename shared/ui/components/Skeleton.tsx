import { useTheme } from '@/shared/ui/theme';
import { StyleProp, StyleSheet, View, ViewStyle } from 'react-native';

type SkeletonProps = {
  width?: ViewStyle['width'];
  height?: number;
  radius?: number;
  style?: StyleProp<ViewStyle>;
};

export function Skeleton({ width = '100%', height = 16, radius = 8, style }: SkeletonProps) {
  const { colors } = useTheme();
  return (
    <View
      accessibilityRole="progressbar"
      style={[styles.base, { width, height, borderRadius: radius, backgroundColor: colors.border }, style]}
    />
  );
}

type ScreenSkeletonProps = {
  rows?: number;
  showHeader?: boolean;
};

/** Stable, themed first-load surface for screens that preload in the background. */
export function ScreenSkeleton({ rows = 4, showHeader = true }: ScreenSkeletonProps) {
  const { colors } = useTheme();
  return (
    <View style={[styles.screen, { backgroundColor: colors.background }]}>
      {showHeader ? (
        <View style={styles.header}>
          <Skeleton width="42%" height={24} radius={7} />
          <Skeleton width={88} height={34} radius={17} />
        </View>
      ) : null}
      <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border }]}>
        <Skeleton width="34%" height={12} radius={6} />
        <Skeleton width="58%" height={28} radius={7} style={styles.gap} />
        <View style={styles.statRow}>
          <Skeleton width="30%" height={42} radius={9} />
          <Skeleton width="30%" height={42} radius={9} />
          <Skeleton width="30%" height={42} radius={9} />
        </View>
      </View>
      {Array.from({ length: rows }, (_, index) => (
        <View key={index} style={[styles.row, { backgroundColor: colors.card, borderColor: colors.border }]}>
          <Skeleton width={42} height={42} radius={21} />
          <View style={styles.rowText}>
            <Skeleton width="72%" height={14} radius={7} />
            <Skeleton width="46%" height={11} radius={6} style={styles.gapSmall} />
          </View>
          <Skeleton width={54} height={14} radius={7} />
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  base: { opacity: 0.55 },
  screen: { flex: 1, padding: 16, gap: 12 },
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  card: { borderWidth: StyleSheet.hairlineWidth, borderRadius: 14, padding: 16, gap: 10 },
  statRow: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 8 },
  row: { minHeight: 68, borderWidth: StyleSheet.hairlineWidth, borderRadius: 14, padding: 12, flexDirection: 'row', alignItems: 'center', gap: 12 },
  rowText: { flex: 1 },
  gap: { marginTop: 4 },
  gapSmall: { marginTop: 6 },
});

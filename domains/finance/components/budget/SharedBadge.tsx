import { Users } from 'lucide-react-native';
import { StyleSheet, View } from 'react-native';

import { t } from '@/i18n';
import { useTheme } from '@/shared/ui/theme';

export type SharedBadgeProps = {
  compact?: boolean;
};

export function SharedBadge({ compact = false }: SharedBadgeProps) {
  const { colors } = useTheme();
  const size = compact ? 18 : 22;
  return (
    <View
      style={styles.badge}
      accessibilityRole="image"
      accessibilityLabel={t('finance.shared_badge')}
    >
      <Users size={size} color={colors.subtext} />
    </View>
  );
}

const styles = StyleSheet.create({
  badge: {
    alignSelf: 'center',
  },
});

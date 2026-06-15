import { StyleSheet, View } from 'react-native';

import { t } from '@/i18n';
import { Caption } from '@/ui/components';
import { useTheme } from '@/ui/theme';

export type SharedBadgeProps = {
  compact?: boolean;
};

export function SharedBadge({ compact = false }: SharedBadgeProps) {
  const { colors } = useTheme();
  return (
    <View
      style={[
        styles.badge,
        compact ? styles.badgeCompact : styles.badgeRegular,
        {
          backgroundColor: colors.primarySoft ?? colors.card,
          borderColor: colors.primary,
        },
      ]}
    >
      <Caption color="primary" style={styles.label}>
        {t('finance.shared_badge')}
      </Caption>
    </View>
  );
}

const styles = StyleSheet.create({
  badge: {
    alignSelf: 'flex-start',
    borderRadius: 8,
    borderWidth: 1,
  },
  badgeRegular: {
    paddingHorizontal: 6,
    paddingVertical: 2,
    marginLeft: 6,
  },
  badgeCompact: {
    paddingHorizontal: 4,
    paddingVertical: 1,
  },
  label: {
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 0.4,
  },
});

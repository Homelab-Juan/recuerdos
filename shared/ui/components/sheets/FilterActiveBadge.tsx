import { Caption } from '@/shared/ui/components/Typography';
import { useTheme } from '@/shared/ui/theme';
import { SlidersHorizontal } from 'lucide-react-native';
import React from 'react';
import { View } from 'react-native';

type FilterActiveBadgeProps = {
  count: number;
  compact?: boolean;
};

export function FilterActiveBadge({ count, compact }: FilterActiveBadgeProps) {
  const { colors } = useTheme();
  // REMAINDER (Task 02): `colors` below is kept only for icon `color` props and
  // the count text (`colors.onPrimary ?? '#fff'` fallback cannot be className;
  // Typography `color` prop has no on-primary slot).

  if (count === 0) {
    return (
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          gap: 4,
        }}
      >
        <SlidersHorizontal size={14} color={colors.subtext} />
        <Caption color="subtext" style={{ fontWeight: '600' }}>Filtros</Caption>
      </View>
    );
  }

  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 4,
      }}
    >
      <SlidersHorizontal size={14} color={colors.primary} />
      <Caption color="primary" style={{ fontWeight: '700' }}>Filtros</Caption>
      <View
        className="bg-action-delete"
        style={{
          minWidth: compact ? 18 : 20,
          height: compact ? 18 : 20,
          borderRadius: 999,
          paddingHorizontal: 6,
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <Caption style={{ color: colors.onPrimary ?? '#fff', fontWeight: '700', fontSize: 11 }}>{count}</Caption>
      </View>
    </View>
  );
}

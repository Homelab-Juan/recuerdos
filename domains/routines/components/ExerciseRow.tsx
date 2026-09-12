import type { Exercise } from '@/domains/routines/types/routine.types';
import { DataCard } from '@/shared/ui/components/DataCard';
import { useTheme } from '@/shared/ui/theme';
import { GripVertical, Pencil, Trash2 } from 'lucide-react-native';
import React from 'react';
import Animated, { useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated';

import { t } from '@/i18n';

type ExerciseRowProps = {
  exercise: Exercise;
  isDragging: boolean;
  showDivider: boolean;
  onEdit: () => void;
  onDelete: () => void;
};

export function ExerciseRow({ exercise, isDragging, showDivider, onEdit, onDelete }: ExerciseRowProps) {
  // useTheme remainder: lucide icon `color` and DataCard `style` (shared
  // primitive) take JS colors, not vars.
  const { colors } = useTheme();
  const scale = useSharedValue(1);

  React.useEffect(() => {
    scale.value = withSpring(isDragging ? 1.02 : 1, { damping: 25, stiffness: 200 });
  }, [isDragging, scale]);

  const animatedStyle = useAnimatedStyle(() => ({ transform: [{ scale: scale.value }] }));

  return (
    <Animated.View style={animatedStyle}>
      <DataCard
        density="compact"
        title={exercise.name}
        subtitle={`${exercise.sets} ${t('routines.sets_x_reps')} ${exercise.reps}${exercise.notes ? `\n${exercise.notes}` : ''}`}
        badge={exercise.trackSides ? { label: t('routines.sides_badge'), tone: 'primary' } : undefined}
        leading={<GripVertical size={18} color={colors.subtext} />}
        actions={[
          { icon: <Pencil size={16} />, tone: 'edit', onPress: onEdit, accessibilityLabel: t('common.edit') },
          { icon: <Trash2 size={16} />, tone: 'danger', onPress: onDelete, accessibilityLabel: t('common.delete') },
        ]}
        accessibilityLabel={exercise.name}
        style={showDivider ? { borderBottomColor: colors.border, borderBottomWidth: 1 } : undefined}
      />
    </Animated.View>
  );
}

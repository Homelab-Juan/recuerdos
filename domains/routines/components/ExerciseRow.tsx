import type { Exercise } from '@/domains/routines/types/routine.types';
import { Body, IconButton, TitleM } from '@/ui/components';
import { useTheme } from '@/ui/theme';
import { GripVertical, Pencil, Trash2 } from 'lucide-react-native';
import React from 'react';
import { View } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated';

type ExerciseRowProps = {
  exercise: Exercise;
  isDragging: boolean;
  showDivider: boolean;
  onEdit: () => void;
  onDelete: () => void;
};

export function ExerciseRow({ exercise, isDragging, showDivider, onEdit, onDelete }: ExerciseRowProps) {
  const { colors } = useTheme();
  const scale = useSharedValue(1);

  React.useEffect(() => {
    scale.value = withSpring(isDragging ? 1.02 : 1, { damping: 25, stiffness: 200 });
  }, [isDragging, scale]);

  const animatedStyle = useAnimatedStyle(() => ({ transform: [{ scale: scale.value }] }));

  return (
    <Animated.View style={animatedStyle}>
      <View
        style={{
          backgroundColor: isDragging ? colors.surfaceContainer ?? colors.card : colors.card,
          borderBottomWidth: showDivider ? 1 : 0,
          borderBottomColor: colors.border,
          paddingVertical: 6,
          paddingHorizontal: 8,
        }}
      >
        <View className="flex-row items-center gap-3">
          <GripVertical size={18} color={colors.subtext} />
          <View className="flex-1 gap-1">
            <View className="flex-row items-center gap-2">
              <TitleM numberOfLines={1}>{exercise.name}</TitleM>
              {exercise.trackSides ? (
                <View style={styles.sidesBadge}>
                  <Text style={styles.sidesBadgeText}>{t('routines.sides_badge')}</Text>
                </View>
              ) : null}
            </View>
            <Body color="subtext" numberOfLines={1}>
              {exercise.sets} {t('routines.sets_x_reps')} {exercise.reps}
              {exercise.notes ? ` • ${exercise.notes}` : ''}
            </Body>
          </View>
          <View className="flex-row gap-2">
            <IconButton icon={<Pencil size={16} />} onPress={onEdit} tone="edit" />
            <IconButton icon={<Trash2 size={16} />} onPress={onDelete} tone="danger" />
          </View>
        </View>
      </View>
    </Animated.View>
  );
}

import { t } from '@/i18n';
import { StyleSheet, Text } from 'react-native';

const styles = StyleSheet.create({
  sidesBadge: {
    borderWidth: 1.5,
    borderColor: '#0ea5e9',
    borderRadius: 999,
    backgroundColor: '#f0f9ff',
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  sidesBadgeText: {
    color: '#64748b',
    fontFamily: 'Georgia',
    fontWeight: '600',
    fontSize: 11,
  },
});

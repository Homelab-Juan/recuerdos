import { useTheme } from '@/ui/theme';
import { V } from '@/ui/theme/victorianTokens';
import { toDayKey } from '@/utils/dateUtils';
import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

type AchievementTier = 'none' | 'partial' | 'full';

function getAchievementTier(stepsReached: boolean, workoutDone: boolean): AchievementTier {
  if (stepsReached && workoutDone) return 'full';
  if (stepsReached || workoutDone) return 'partial';
  return 'none';
}

export type DayCardProps = {
  date: Date;
  isSelected: boolean;
  isToday: boolean;
  isFuture: boolean;
  stepsReached: boolean;
  workoutDone: boolean;
  onPress: (key: string) => void;
  onLongPress: () => void;
};

const CARD_WIDTH = 54;
const CARD_GAP = 7;
const CARD_HEIGHT = 58;
const BORDER_RADIUS = 8;

export const DayCard = React.memo(function DayCard({
  date,
  isSelected,
  isToday,
  isFuture,
  stepsReached,
  workoutDone,
  onPress,
  onLongPress,
}: DayCardProps) {
  const { colors, themeName } = useTheme();
  const isModern = themeName === 'modern';
  const dayKey = toDayKey(date);
  const tier = getAchievementTier(stepsReached, workoutDone);

  const isPast = !isFuture && !isToday;
  const opacity = isPast && !isSelected ? 0.62 : 1;
  const modernAccent = colors.primaryContainer ?? colors.primarySoft;

  const outerBorderColor = isSelected
    ? (isModern ? modernAccent : colors.primary)
    : colors.border;
  const midBorderColor = isSelected
    ? (isModern ? modernAccent : colors.primary)
    : colors.border;
  const innerBorderColor = isSelected
    ? (isModern ? modernAccent : colors.primary)
    : colors.border;

  const backgroundColor = isSelected ? colors.actionEdit : colors.card;
  const textColor = isSelected ? colors.text : colors.subtext;

  const victorianRings = tier === 'none' ? null : tier === 'partial' ? (
    <View
      pointerEvents="none"
      style={{
        ...StyleSheet.absoluteFillObject,
        borderWidth: 1,
        borderColor: midBorderColor,
        borderRadius: BORDER_RADIUS - 2,
        margin: 2,
      }}
    />
  ) : (
    <>
      <View
        pointerEvents="none"
        style={{
          ...StyleSheet.absoluteFillObject,
          borderWidth: 1,
          borderColor: midBorderColor,
          borderRadius: BORDER_RADIUS - 2,
          margin: 2,
        }}
      />
      <View
        pointerEvents="none"
        style={{
          ...StyleSheet.absoluteFillObject,
          borderWidth: 1,
          borderColor: innerBorderColor,
          borderRadius: BORDER_RADIUS - 4,
          margin: 4,
        }}
      />
      {(['topLeft', 'topRight', 'bottomLeft', 'bottomRight'] as const).map((pos) => (
        <View
          key={pos}
          pointerEvents="none"
          style={{
            position: 'absolute',
            width: 5,
            height: 5,
            borderRadius: 3,
            backgroundColor: V.goldDark,
            borderWidth: 1,
            borderColor: V.gold,
            opacity: 0.85,
            ...(pos === 'topLeft' ? { top: 2, left: 2 } : {}),
            ...(pos === 'topRight' ? { top: 2, right: 2 } : {}),
            ...(pos === 'bottomLeft' ? { bottom: 2, left: 2 } : {}),
            ...(pos === 'bottomRight' ? { bottom: 2, right: 2 } : {}),
          }}
        />
      ))}
    </>
  );

  const modernRings = workoutDone ? (
    <View
      pointerEvents="none"
      style={{
        ...StyleSheet.absoluteFillObject,
        borderWidth: 1,
        borderColor: modernAccent,
        borderRadius: BORDER_RADIUS - 2,
        margin: 2,
        opacity: 0.9,
      }}
    />
  ) : null;

  const rings = isModern ? modernRings : victorianRings;

  return (
    <Pressable
      onPress={() => onPress(dayKey)}
      onLongPress={onLongPress}
      style={{
        width: CARD_WIDTH,
        height: CARD_HEIGHT,
        marginRight: CARD_GAP,
        borderRadius: BORDER_RADIUS,
        borderWidth:
          isModern
            ? stepsReached
              ? Math.max(2, isSelected ? 2 : 1)
              : (isSelected ? 2 : 1)
            : tier === 'none'
              ? (isSelected ? 2 : 1)
              : 2,
        borderColor: outerBorderColor,
        backgroundColor,
        alignItems: 'center',
        justifyContent: 'center',
        opacity,
      }}
    >
      {rings}
      <Text style={{ color: textColor, fontSize: 12, fontFamily: 'Georgia' }}>
        {date.toLocaleDateString('es-ES', { weekday: 'short' })}
      </Text>
      <Text style={{ fontWeight: '700', fontSize: 16, color: textColor, fontFamily: 'Georgia' }}>
        {date.getDate()}
      </Text>
    </Pressable>
  );
});

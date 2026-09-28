import { useResponsiveLayout } from '@/shared/hooks';
import { useTheme } from '@/shared/ui/theme';
import { V } from '@/shared/ui/theme/victorianTokens';
import { toDayKey } from '@/shared/utils/dateUtils';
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
// Base card height — stepped up only under extreme accessibility scale.
// Width MUST remain fixed at CARD_WIDTH to keep FlatList snap stride stable.
const CARD_HEIGHT_DEFAULT = 58;
const CARD_HEIGHT_ACCESSIBILITY = 68;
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
  const { themeName } = useTheme();
  const { accessibilityMode } = useResponsiveLayout();
  const isModern = themeName !== 'cupcake';
  const dayKey = toDayKey(date);
  const tier = getAchievementTier(stepsReached, workoutDone);
  const cardHeight = accessibilityMode ? CARD_HEIGHT_ACCESSIBILITY : CARD_HEIGHT_DEFAULT;

  const isPast = !isFuture && !isToday;
  const opacity = isPast && !isSelected ? 0.62 : 1;

  const borderClass = isSelected
    ? (isModern ? 'border-primary-container' : 'border-primary')
    : 'border-border';
  const backgroundClass = isSelected ? 'bg-action-edit' : 'bg-card';
  const textClass = isSelected ? 'text-text' : 'text-subtext';

  const victorianRings = tier === 'none' ? null : tier === 'partial' ? (
    <View
      className={borderClass}
      style={{
        pointerEvents: 'none',
        ...StyleSheet.absoluteFill,
        borderWidth: 1,
        borderRadius: BORDER_RADIUS - 2,
        margin: 2,
      }}
    />
  ) : (
    <>
      <View
        className={borderClass}
        style={{
          pointerEvents: 'none',
          ...StyleSheet.absoluteFill,
          borderWidth: 1,
          borderRadius: BORDER_RADIUS - 2,
          margin: 2,
        }}
      />
      <View
        className={borderClass}
        style={{
          pointerEvents: 'none',
          ...StyleSheet.absoluteFill,
          borderWidth: 1,
          borderRadius: BORDER_RADIUS - 4,
          margin: 4,
        }}
      />
      {(['topLeft', 'topRight', 'bottomLeft', 'bottomRight'] as const).map((pos) => (
        <View
          key={pos}
          style={{
            pointerEvents: 'none',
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
      className="border-primary-container"
      style={{
        pointerEvents: 'none',
        ...StyleSheet.absoluteFill,
        borderWidth: 1,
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
      className={`${borderClass} ${backgroundClass} items-center justify-center`}
      style={{
        width: CARD_WIDTH,
        height: cardHeight,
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
      }}
    >
      {rings ? (
        <View style={[StyleSheet.absoluteFill, { opacity, pointerEvents: 'none' }]}>
          {rings}
        </View>
      ) : null}
      <Text
        numberOfLines={1}
        adjustsFontSizeToFit
        className={`${textClass} font-serif`}
        style={{ fontSize: 12, width: '100%', textAlign: 'center' }}
      >
        {date.toLocaleDateString('es-ES', { weekday: 'short' })}
      </Text>
      <Text
        numberOfLines={1}
        adjustsFontSizeToFit
        className={`${textClass} font-serif font-bold`}
        style={{ fontSize: 16, width: '100%', textAlign: 'center' }}
      >
        {date.getDate()}
      </Text>
    </Pressable>
  );
});

import { V } from '@/ui/theme/victorianTokens';
import React from 'react';
import { StyleSheet, View } from 'react-native';

export type DayOrnamentProps = {
  stepsReached: boolean;
  workoutDone: boolean;
  size?: number;
};

export function DayOrnament({ stepsReached, workoutDone, size = 20 }: DayOrnamentProps) {
  if (!stepsReached && !workoutDone) {
    return null;
  }

  if (stepsReached && !workoutDone) {
    return (
      <View
        style={[
          styles.ovalRing,
          {
            width: size,
            height: size * 1.2,
            borderRadius: 999,
          },
        ]}
      />
    );
  }

  if (workoutDone && !stepsReached) {
    return (
      <View
        style={[
          styles.diamond,
          {
            width: size * 0.7,
            height: size * 0.7,
          },
        ]}
      />
    );
  }

  return (
    <View
      style={[
        styles.superOuter,
        {
          width: size,
          height: size * 1.2,
          borderRadius: 999,
        },
      ]}
    >
      <View
        style={[
          styles.superDiamond,
          {
            width: size * 0.55,
            height: size * 0.55,
          },
        ]}
      />
      <View style={styles.superDot} />
    </View>
  );
}

const styles = StyleSheet.create({
  ovalRing: {
    borderWidth: 2,
    borderColor: V.gold,
    backgroundColor: 'transparent',
  },
  diamond: {
    transform: [{ rotate: '45deg' }],
    borderWidth: 2,
    borderColor: V.goldDark,
    backgroundColor: V.creamDark,
  },
  superOuter: {
    borderWidth: 2,
    borderColor: V.goldDark,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'transparent',
  },
  superDiamond: {
    transform: [{ rotate: '45deg' }],
    backgroundColor: V.goldDark,
    opacity: 0.7,
    borderWidth: 1,
    borderColor: V.gold,
  },
  superDot: {
    position: 'absolute',
    width: 4,
    height: 4,
    borderRadius: 2,
    backgroundColor: V.gold,
  },
});

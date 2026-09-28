import { Badge, Body, Input } from '@/shared/ui/components';
import { useTheme } from '@/shared/ui/theme';
import { V } from '@/shared/ui/theme/victorianTokens';
import { parseLocalizedDecimal } from '@/shared/utils/numberUtils';
import React, { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Text, View } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';

export type SetRowProps = {
  setNumber: number | null;
  showSetNumber?: boolean;
  initialReps: string;
  initialWeight: string;
  onLog: (reps: number, weight: number) => Promise<unknown>;
  sideLabel?: string;
  prevReps?: string;
  prevWeight?: string;
};

export function SetRow({
  setNumber,
  showSetNumber = true,
  initialReps,
  initialWeight,
  onLog,
  sideLabel,
  prevReps,
  prevWeight,
}: SetRowProps) {
  // useTheme remainder: ActivityIndicator `color` and reanimated
  // Animated.Text `color` take JS strings; `V.textMuted` ghost overlays
  // are static victorian tokens outside the CSS-var bridge.
  const { colors } = useTheme();
  const [reps, setReps] = useState(initialReps);
  const [weight, setWeight] = useState(initialWeight);
  const [saving, setSaving] = useState(false);
  const repsFocused = useRef(false);
  const weightFocused = useRef(false);
  const savedOpacity = useSharedValue(0);
  const errorOpacity = useSharedValue(0);

  useEffect(() => {
    if (!repsFocused.current) setReps(initialReps);
  }, [initialReps]);

  useEffect(() => {
    if (!weightFocused.current) setWeight(initialWeight);
  }, [initialWeight]);

  const flashSaved = () => {
    savedOpacity.value = withTiming(1, { duration: 80 }, () => {
      savedOpacity.value = withTiming(0, { duration: 700 });
    });
  };

  const flashError = () => {
    errorOpacity.value = withTiming(1, { duration: 80 }, () => {
      errorOpacity.value = withTiming(0, { duration: 1500 });
    });
  };

  const commit = async () => {
    const repsValue = parseInt(reps, 10);
    const weightValue = parseLocalizedDecimal(weight);
    if (!isNaN(repsValue) && !isNaN(weightValue)) {
      setSaving(true);
      try {
        await onLog(repsValue, weightValue);
        flashSaved();
      } catch {
        flashError();
      } finally {
        setSaving(false);
      }
    }
  };

  const savedStyle = useAnimatedStyle(() => ({ opacity: savedOpacity.value }));
  const errorStyle = useAnimatedStyle(() => ({ opacity: errorOpacity.value }));

  return (
    <View className="flex-row items-center gap-2 py-2">
      {showSetNumber ? (
        <View style={{ width: 34, alignItems: 'center', justifyContent: 'center' }}>
          <Body style={{ fontWeight: '700', fontSize: 18 }}>{setNumber !== null ? String(setNumber) : ''}</Body>
        </View>
      ) : null}
      {sideLabel ? (
        <View style={{ width: 34, alignItems: 'center', justifyContent: 'center' }}>
          <Badge label={sideLabel} tone="primary" />
        </View>
      ) : null}
      <View className="flex-1" style={{ position: 'relative' }}>
        <Input
          value={reps}
          onChangeText={setReps}
          onFocus={() => {
            repsFocused.current = true;
          }}
          onBlur={() => {
            repsFocused.current = false;
            void commit();
          }}
          keyboardType="number-pad"
          placeholder={prevReps ? '' : '—'}
          placeholderTextColor={V.textMuted}
          style={{ fontSize: 16, textAlign: 'center' }}
        />
        {!reps && prevReps ? (
          <View
            style={{
              pointerEvents: 'none',
              position: 'absolute',
              top: 0,
              bottom: 0,
              left: 0,
              right: 0,
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <Text className="font-serif" style={{ fontSize: 16, color: V.textMuted }}>{prevReps}</Text>
          </View>
        ) : null}
      </View>
      <View className="flex-1" style={{ position: 'relative' }}>
        <Input
          value={weight}
          onChangeText={setWeight}
          onFocus={() => {
            weightFocused.current = true;
          }}
          onBlur={() => {
            weightFocused.current = false;
            void commit();
          }}
          keyboardType="decimal-pad"
          placeholder={prevWeight ? '' : '—'}
          placeholderTextColor={V.textMuted}
          style={{ fontSize: 16, textAlign: 'center' }}
        />
        {!weight && prevWeight ? (
          <View
            style={{
              pointerEvents: 'none',
              position: 'absolute',
              top: 0,
              bottom: 0,
              left: 0,
              right: 0,
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <Text className="font-serif" style={{ fontSize: 16, color: V.textMuted }}>{prevWeight}</Text>
          </View>
        ) : null}
      </View>
      <View style={{ width: 24, alignItems: 'center' }}>
        {saving ? (
          <ActivityIndicator size="small" color={colors.subtext} />
        ) : (
          <>
            <Animated.Text style={[{ position: 'absolute', color: colors.success, fontWeight: '700' }, savedStyle]}>✓</Animated.Text>
            <Animated.Text style={[{ position: 'absolute', color: colors.danger, fontWeight: '700' }, errorStyle]}>✗</Animated.Text>
          </>
        )}
      </View>
    </View>
  );
}

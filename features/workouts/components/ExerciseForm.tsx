import { useKeyboardAction } from '@/components/ui/KeyboardToolbar';
import { t } from '@/src/i18n';
import { Body, Input } from '@/ui/components';
import { Stack } from '@/ui/layout';
import { useTheme } from '@/ui/theme';
import { V } from '@/ui/theme/victorianTokens';
import React, { useState } from 'react';
import { Keyboard, Pressable, StyleSheet, Switch, Text, View } from 'react-native';

export type ExerciseFormValues = {
  name: string;
  sets: string;
  reps: string;
  trackSides: boolean;
  notes: string;
};

export const DEFAULT_EXERCISE_VALUES: ExerciseFormValues = {
  name: '',
  sets: '3',
  reps: '10',
  trackSides: false,
  notes: '',
};

type ExerciseFormProps = {
  initialValues?: ExerciseFormValues;
  submitLabel: string;
  onSubmit: (values: ExerciseFormValues) => void;
  onCancel?: () => void;
  autoFocusName?: boolean;
};

export function ExerciseForm({
  initialValues = DEFAULT_EXERCISE_VALUES,
  submitLabel,
  onSubmit,
  onCancel,
  autoFocusName = false,
}: ExerciseFormProps) {
  const { colors, tokens } = useTheme();
  const [name, setName] = useState(initialValues.name);
  const [sets, setSets] = useState(initialValues.sets);
  const [reps, setReps] = useState(initialValues.reps);
  const [trackSides, setTrackSides] = useState(initialValues.trackSides);
  const [notes, setNotes] = useState(initialValues.notes);

  const submit = () => onSubmit({ name, sets, reps, trackSides, notes });

  useKeyboardAction(t('common.save'), () => {
    Keyboard.dismiss();
    submit();
  });

  return (
    <Stack space={12}>
      <Input
        value={name}
        onChangeText={setName}
        placeholder={t('exercise_form.exercise_name_placeholder')}
        returnKeyType="done"
        onSubmitEditing={submit}
        autoFocus={autoFocusName}
        style={{ borderColor: V.gold, backgroundColor: V.cream }}
      />

      <View className="flex-row gap-3">
        <View className="flex-1">
          <Input
            label={t('exercise_form.sets')}
            value={sets}
            onChangeText={setSets}
            keyboardType="number-pad"
            style={{ borderColor: V.gold, backgroundColor: V.cream }}
          />
        </View>
        <View className="flex-1">
          <Input
            label={t('exercise_form.reps')}
            value={reps}
            onChangeText={setReps}
            keyboardType="number-pad"
            style={{ borderColor: V.gold, backgroundColor: V.cream }}
          />
        </View>
      </View>

      <View
        className="min-h-12 flex-row items-center justify-between rounded-xl border px-3 py-3"
        style={{ borderColor: V.gold, backgroundColor: V.cream }}
      >
        <View style={{ flex: 1, minWidth: 0, paddingRight: tokens.spacing[12] }}>
          <Body>{t('exercise_form.track_sides')}</Body>
        </View>
        <View style={{ marginLeft: tokens.spacing[8] }}>
          <Switch
            value={trackSides}
            onValueChange={setTrackSides}
            trackColor={{ false: V.creamDark, true: V.goldDark }}
            thumbColor={V.creamLight}
          />
        </View>
      </View>

      <Input
        value={notes}
        onChangeText={setNotes}
        placeholder={t('exercise_form.notes_optional')}
        multiline
        numberOfLines={3}
        style={{ minHeight: 88, textAlignVertical: 'top', paddingTop: 12, borderColor: V.gold, backgroundColor: V.cream }}
      />

      <View className="flex-row gap-3">
        <Pressable
          onPress={submit}
          disabled={!name.trim()}
          className={`min-h-11 items-center justify-center px-4 ${onCancel ? 'flex-1' : 'w-full'}`}
          style={[styles.buttonOuter, !name.trim() ? { opacity: 0.6 } : undefined]}
        >
          <View pointerEvents="none" style={styles.buttonMid} />
          <View pointerEvents="none" style={styles.buttonInner} />
          <Text style={styles.buttonLabel}>{submitLabel}</Text>
        </Pressable>
        {onCancel ? (
          <Pressable onPress={onCancel} className="min-h-11 flex-1 items-center justify-center px-4" style={styles.buttonOuter}>
            <View pointerEvents="none" style={styles.buttonMid} />
            <View pointerEvents="none" style={styles.buttonInner} />
            <Text style={styles.buttonLabel}>{t('common.cancel')}</Text>
          </Pressable>
        ) : null}
      </View>
    </Stack>
  );
}

const styles = StyleSheet.create({
  buttonOuter: {
    borderWidth: 2,
    borderColor: V.goldDark,
    borderRadius: 12,
    backgroundColor: '#E0F2F1',
    position: 'relative',
    overflow: 'hidden',
  },
  buttonMid: {
    position: 'absolute',
    top: 2,
    right: 2,
    bottom: 2,
    left: 2,
    borderWidth: 1,
    borderColor: 'rgba(0,0,0,0.12)',
    borderRadius: 10,
  },
  buttonInner: {
    position: 'absolute',
    top: 4,
    right: 4,
    bottom: 4,
    left: 4,
    borderWidth: 1,
    borderColor: 'rgba(0,0,0,0.07)',
    borderRadius: 8,
  },
  buttonLabel: {
    color: V.text,
    fontFamily: 'Georgia',
    fontWeight: '600',
  },
});

import { useKeyboardAction } from '@/components/ui/KeyboardToolbar';
import { t } from '@/src/i18n';
import { Body, Button, Input } from '@/ui/components';
import { Stack } from '@/ui/layout';
import { useTheme } from '@/ui/theme';
import React, { useState } from 'react';
import { Keyboard, Switch, View } from 'react-native';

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
      />

      <View className="flex-row gap-3">
        <View className="flex-1">
          <Input
            label={t('exercise_form.sets')}
            value={sets}
            onChangeText={setSets}
            keyboardType="number-pad"
          />
        </View>
        <View className="flex-1">
          <Input
            label={t('exercise_form.reps')}
            value={reps}
            onChangeText={setReps}
            keyboardType="number-pad"
          />
        </View>
      </View>

      <View
        className="min-h-12 flex-row items-center justify-between rounded-xl border px-3 py-3"
        style={{ borderColor: colors.border, backgroundColor: colors.card }}
      >
        <View style={{ flex: 1, minWidth: 0, paddingRight: tokens.spacing[12] }}>
          <Body>{t('exercise_form.track_sides')}</Body>
        </View>
        <View style={{ marginLeft: tokens.spacing[8] }}>
          <Switch
            value={trackSides}
            onValueChange={setTrackSides}
            trackColor={{ false: colors.border, true: colors.primary }}
            thumbColor={colors.card}
          />
        </View>
      </View>

      <Input
        value={notes}
        onChangeText={setNotes}
        placeholder={t('exercise_form.notes_optional')}
        multiline
        numberOfLines={3}
        style={{ minHeight: 88, textAlignVertical: 'top', paddingTop: 12 }}
      />

      <View className="flex-row gap-3">
        <Button
          label={submitLabel}
          onPress={submit}
          disabled={!name.trim()}
          fullWidth={!onCancel}
          className={onCancel ? 'flex-1' : ''}
        />
        {onCancel ? (
          <Button label={t('common.cancel')} variant="ghost" onPress={onCancel} fullWidth={false} />
        ) : null}
      </View>
    </Stack>
  );
}

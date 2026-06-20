import { useKeyboardAction } from '@/ui/components/KeyboardToolbar';
import { t } from '@/i18n';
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
  /**
   * Optional submit label. When renderFooter is true the form does NOT
   * render its own submit/cancel buttons (the parent Sheet supplies them).
   */
  submitLabel?: string;
  onSubmit: (values: ExerciseFormValues) => void;
  /**
   * @deprecated The cancel button is now rendered by the parent Sheet
   * footer. This prop is ignored; kept for backward-compat with old
   * call sites that passed a cancel handler.
   */
  onCancel?: () => void;
  /**
   * When true, the form does NOT render its own footer buttons. The parent
   * Sheet supplies them via SheetFooterActions.
   */
  renderFooter?: boolean;
  autoFocusName?: boolean;
};

export function ExerciseForm({
  initialValues = DEFAULT_EXERCISE_VALUES,
  submitLabel,
  onSubmit,
  onCancel: _onCancel,
  renderFooter = true,
  autoFocusName = false,
}: ExerciseFormProps) {
  const { tokens, colors } = useTheme();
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
        style={{ borderColor: colors.border, backgroundColor: colors.card }}
      />

      <View className="flex-row gap-3">
        <View className="flex-1">
          <Input
            label={t('exercise_form.sets')}
            value={sets}
            onChangeText={setSets}
            keyboardType="number-pad"
            style={{ borderColor: colors.border, backgroundColor: colors.card }}
          />
        </View>
        <View className="flex-1">
          <Input
            label={t('exercise_form.reps')}
            value={reps}
            onChangeText={setReps}
            keyboardType="number-pad"
            style={{ borderColor: colors.border, backgroundColor: colors.card }}
          />
        </View>
      </View>

      <View
        className="min-h-12 flex-row flex-wrap items-center justify-between rounded-xl border px-3 py-3"
        style={{ borderColor: colors.border, backgroundColor: colors.card, rowGap: 8, columnGap: 12 }}
      >
        <View style={{ minWidth: '60%', flexGrow: 1, flexShrink: 1, paddingRight: tokens.spacing[12] }}>
          <Body>{t('exercise_form.track_sides')}</Body>
        </View>
        <View style={{ marginLeft: 'auto' }}>
          <Switch
            value={trackSides}
            onValueChange={setTrackSides}
            trackColor={{ false: colors.surfaceContainer ?? colors.card, true: colors.primarySoft }}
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
        style={{ minHeight: 88, textAlignVertical: 'top', paddingTop: 12, borderColor: colors.border, backgroundColor: colors.card }}
      />

      {renderFooter ? (
        <View className="flex-row gap-3">
          {_onCancel ? (
            <>
              <Button
                label={submitLabel ?? t('common.save')}
                onPress={submit}
                disabled={!name.trim()}
                fullWidth={false}
                className="flex-1"
                variant="edit"
              />
              <Button
                label={t('common.cancel')}
                onPress={_onCancel}
                fullWidth={false}
                className="flex-1"
                variant="secondary"
              />
            </>
          ) : (
            <Button label={submitLabel ?? t('common.save')} onPress={submit} disabled={!name.trim()} variant="edit" />
          )}
        </View>
      ) : null}
    </Stack>
  );
}
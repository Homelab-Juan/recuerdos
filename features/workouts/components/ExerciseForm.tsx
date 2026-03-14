import { useKeyboardAction } from '@/components/ui/KeyboardToolbar';
import { t } from '@/src/i18n';
import React, { useState } from 'react';
import {
    Keyboard,
    StyleSheet,
    Switch,
    Text,
    TextInput,
    TouchableOpacity,
    View,
} from 'react-native';

// ─── ExerciseForm ─────────────────────────────────────────────────────────────
//
// Shared form for both adding a new exercise and editing an existing one.
// The caller supplies initial values, the submit button label, and optional
// cancel handler; this component owns the per-field state.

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

export function ExerciseForm({
  initialValues = DEFAULT_EXERCISE_VALUES,
  submitLabel,
  onSubmit,
  onCancel,
  autoFocusName = false,
}: {
  initialValues?: ExerciseFormValues;
  submitLabel: string;
  onSubmit: (values: ExerciseFormValues) => void;
  onCancel?: () => void;
  autoFocusName?: boolean;
}) {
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
    <>
      <TextInput
        style={styles.input}
        value={name}
        onChangeText={setName}
        placeholder={t('exercise_form.exercise_name_placeholder')}
        returnKeyType="done"
        onSubmitEditing={submit}
        autoFocus={autoFocusName}
      />
      <View style={styles.row}>
        <Text style={styles.label}>{t('exercise_form.sets')}</Text>
        <TextInput
          style={[styles.input, styles.numInput]}
          value={sets}
          onChangeText={setSets}
          keyboardType="number-pad"
        />
        <Text style={styles.label}>{t('exercise_form.reps')}</Text>
        <TextInput
          style={[styles.input, styles.numInput]}
          value={reps}
          onChangeText={setReps}
          keyboardType="number-pad"
        />
      </View>
      <View style={styles.toggleRow}>
        <View style={styles.toggleLabelCol}>
          <Text style={styles.toggleLabel}>{t('exercise_form.track_sides')}</Text>
        </View>
        <Switch
          value={trackSides}
          onValueChange={setTrackSides}
          trackColor={{ true: '#4F46E5' }}
          thumbColor={trackSides ? '#fff' : '#f4f3f4'}
        />
      </View>
      <TextInput
        style={[styles.input, styles.notesInput]}
        value={notes}
        onChangeText={setNotes}
        placeholder={t('exercise_form.notes_optional')}
        multiline
        numberOfLines={2}
      />
      <View style={styles.btnRow}>
        <TouchableOpacity
          style={[styles.saveBtn, !name.trim() && styles.saveBtnDisabled, onCancel ? { flex: 1 } : undefined]}
          onPress={submit}
          disabled={!name.trim()}
        >
          <Text style={styles.saveBtnText}>{submitLabel}</Text>
        </TouchableOpacity>
        {onCancel && (
          <TouchableOpacity style={styles.cancelBtn} onPress={onCancel}>
            <Text style={styles.cancelBtnText}>{t('common.cancel')}</Text>
          </TouchableOpacity>
        )}
      </View>
    </>
  );
}

// ─── Styles (mirror Routines.tsx field styles to keep visual parity) ──────────

const styles = StyleSheet.create({
  input: {
    borderWidth: 1,
    borderColor: '#ddd',
    borderRadius: 8,
    padding: 10,
    fontSize: 15,
    marginBottom: 10,
    backgroundColor: '#fff',
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 10,
  },
  label: {
    fontSize: 14,
    color: '#555',
  },
  numInput: {
    width: 56,
    textAlign: 'center',
  },
  toggleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 10,
    minHeight: 36,
  },
  toggleLabelCol: {
    flex: 1,
    paddingRight: 8,
  },
  toggleLabel: {
    fontSize: 14,
    color: '#333',
  },
  notesInput: {
    minHeight: 56,
    textAlignVertical: 'top',
  },
  btnRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  saveBtn: {
    backgroundColor: '#4F46E5',
    borderRadius: 8,
    paddingVertical: 10,
    paddingHorizontal: 16,
    alignItems: 'center',
  },
  saveBtnDisabled: {
    opacity: 0.4,
  },
  saveBtnText: {
    color: '#fff',
    fontWeight: '600',
    fontSize: 15,
  },
  cancelBtn: {
    paddingVertical: 10,
    paddingHorizontal: 12,
  },
  cancelBtnText: {
    color: '#555',
    fontSize: 15,
  },
});

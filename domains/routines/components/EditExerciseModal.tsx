import type { Exercise } from '@/domains/routines/types/routine.types';
import type { ExerciseFormValues } from '@/domains/workouts/components/ExerciseForm';
import { ExerciseForm } from '@/domains/workouts/components/ExerciseForm';
import { t } from '@/i18n';
import { Sheet } from '@/ui/components/sheets/Sheet';
import React from 'react';

type EditExerciseModalProps = {
  visible: boolean;
  exercise: Exercise | null;
  onSave: (values: ExerciseFormValues) => void;
  onClose: () => void;
};

export function EditExerciseModal({ visible, exercise, onSave, onClose }: EditExerciseModalProps) {
  if (!exercise) return null;

  return (
    <Sheet
      visible={visible}
      onClose={onClose}
      mode="edit"
      title={t('common.edit')}
      footerActions={{
        cancel: { onPress: onClose },
        save: {
          onPress: () => onSave({
            name: exercise.name,
            sets: String(exercise.sets),
            reps: String(exercise.reps),
            trackSides: exercise.trackSides ?? false,
            notes: exercise.notes ?? '',
          }),
          label: t('common.save'),
        },
      }}
    >
      <ExerciseForm
        key={exercise._id}
        initialValues={{
          name: exercise.name,
          sets: String(exercise.sets),
          reps: String(exercise.reps),
          trackSides: exercise.trackSides ?? false,
          notes: exercise.notes ?? '',
        }}
        onSubmit={onSave}
        autoFocusName
        renderFooter={false}
      />
    </Sheet>
  );
}

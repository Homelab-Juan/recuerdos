import type { Exercise } from '@/domains/routines/types/routine.types';
import type { ExerciseFormValues } from '@/domains/workouts/components/ExerciseForm';
import { ExerciseForm } from '@/domains/workouts/components/ExerciseForm';
import { t } from '@/i18n';
import { Modal, TitleM } from '@/ui/components';
import { Stack } from '@/ui/layout';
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
    <Modal visible={visible} onClose={onClose}>
      <Stack space={12}>
        <TitleM>{t('common.edit')}</TitleM>
        <ExerciseForm
          key={exercise._id}
          initialValues={{
            name: exercise.name,
            sets: String(exercise.sets),
            reps: String(exercise.reps),
            trackSides: exercise.trackSides ?? false,
            notes: exercise.notes ?? '',
          }}
          submitLabel={t('common.save')}
          onSubmit={onSave}
          onCancel={onClose}
          autoFocusName
        />
      </Stack>
    </Modal>
  );
}

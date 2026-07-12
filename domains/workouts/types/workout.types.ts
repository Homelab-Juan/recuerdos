import type { ExerciseId, RoutineId } from '@/lib/types/branded';

export type Log = {
  exerciseId: ExerciseId;
  setNumber: number;
  reps: number;
  weight: number;
  side?: 'left' | 'right';
};

export type Exercise = {
  id: ExerciseId;
  name: string;
  sets: number;
  reps: number;
  trackSides?: boolean;
  notes?: string;
};

export type NoteDoc = {
  exerciseId: ExerciseId;
  notes: string;
};

export type Routine = {
  id: RoutineId;
  name: string;
};

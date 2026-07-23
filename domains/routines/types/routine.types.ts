import type { ExerciseId, RoutineId } from '@/lib/types/branded';

export type Routine = {
  id: RoutineId;
  name: string;
};

export type Exercise = {
  id: ExerciseId;
  name: string;
  sets: number;
  reps: number;
  order: number;
  routineId: RoutineId;
  trackSides?: boolean;
  notes?: string;
};

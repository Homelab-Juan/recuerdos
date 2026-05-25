import type { Id } from '@/lib/convex/queries';

export type Routine = {
  _id: Id<'fitness_routines'>;
  name: string;
};

export type Exercise = {
  _id: Id<'fitness_exercises'>;
  name: string;
  sets: number;
  reps: number;
  order: number;
  routineId: Id<'fitness_routines'>;
  trackSides?: boolean;
  notes?: string;
};

import type { Id } from '@/lib/convex/queries';

export type Log = {
  exerciseId: Id<'fitness_exercises'>;
  setNumber: number;
  reps: number;
  weight: number;
  side?: 'left' | 'right';
};

export type Exercise = {
  _id: Id<'fitness_exercises'>;
  name: string;
  sets: number;
  reps: number;
  trackSides?: boolean;
  notes?: string;
};

export type NoteDoc = {
  exerciseId: Id<'fitness_exercises'>;
  notes: string;
};

export type Routine = {
  _id: Id<'fitness_routines'>;
  name: string;
};

import type { Id } from '@/lib/convex/queries';

export type Log = {
  exerciseId: Id<'exercises'>;
  setNumber: number;
  reps: number;
  weight: number;
  side?: 'left' | 'right';
};

export type Exercise = {
  _id: Id<'exercises'>;
  name: string;
  sets: number;
  reps: number;
  trackSides?: boolean;
  notes?: string;
};

export type NoteDoc = {
  exerciseId: Id<'exercises'>;
  notes: string;
};

export type Routine = {
  _id: Id<'routines'>;
  name: string;
};

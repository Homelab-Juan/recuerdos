import type { Id } from '@/lib/convex/queries';

export type Routine = {
  _id: Id<'routines'>;
  name: string;
};

export type Exercise = {
  _id: Id<'exercises'>;
  name: string;
  sets: number;
  reps: number;
  order: number;
  routineId: Id<'routines'>;
  trackSides?: boolean;
  notes?: string;
};

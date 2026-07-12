import type { ExerciseId, RoutineId, UserId } from "./branded";

export interface Routine {
  id: RoutineId;
  userId: UserId;
  name: string;
  exercises: ExerciseRef[];
  isDeleted: boolean;
  deletedAt?: number;
  createdAt: number;
  updatedAt: number;
}

export interface ExerciseRef {
  exerciseId: ExerciseId;
  name: string;
  sets: number;
  reps: number;
  order: number;
  trackSides?: boolean;
  notes?: string;
}

export interface CalendarAssignment {
  id: string;
  userId: UserId;
  dayKey: string;
  routineId: RoutineId;
  createdAt: number;
  updatedAt: number;
}

export interface WorkoutLog {
  id: string;
  userId: UserId;
  exerciseId: ExerciseId;
  dayKey: string;
  setNumber: number;
  reps: number;
  weight: number;
  side?: "left" | "right";
  createdAt: number;
  updatedAt: number;
}

export interface ExerciseNote {
  id: string;
  userId: UserId;
  exerciseId: ExerciseId;
  dayKey: string;
  notes: string;
  createdAt: number;
  updatedAt: number;
}

export interface Workout {
  id: string;
  userId: UserId;
  externalId: string;
  dayKey: string;
  startedAt: number;
  endedAt: number;
  durationSeconds: number;
  name: string;
  healthKitData?: Record<string, unknown>;
  userMeta?: Record<string, unknown>;
  source?: string;
  isDeleted: boolean;
  deletedAt?: number;
  createdAt: number;
  updatedAt: number;
}

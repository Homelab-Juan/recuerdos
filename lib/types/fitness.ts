import type { ExerciseId, RoutineId, UserId } from "./branded";

export interface Routine {
  id: RoutineId;
  userId: UserId;
  name: string;
  exercises: ExerciseRef[];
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
  createdAt: number;
  updatedAt: number;
}

// Flat detail shape the WorkoutDetailModal renders. The local `fitness_workouts`
// row stores `healthKitData` / `userMeta` as JSON columns; this type flattens
// the nested fields into the same names the modal reads (mirroring the old
// `convex/workout/workouts.getWorkoutDetail` return shape).
export interface WorkoutDetail {
  id: string;
  userId: UserId;
  externalId: string;
  dayKey: string;
  startedAt: number;
  endedAt: number;
  durationSeconds: number;
  name: string;
  activeEnergyKJ?: number;
  avgHeartRate?: number;
  maxHeartRate?: number;
  minHeartRate?: number;
  userMetaUrl?: string;
  userMetaLugar?: string;
}

// Re-export all public APIs from the workout module

// Routines
export {
  listAll,
  createRoutine,
  renameRoutine,
  deleteRoutine,
  getExercises,
  addExercise,
  updateExercise,
  deleteExercise,
  reorderExercises,
} from "./routines";

// Calendar
export {
  getAssignmentForDay,
  getAssignmentsForRange,
  getTodayContext,
  assignRoutine,
  unassignDay,
} from "./calendar";

// Workout logs
export {
  logSet,
  getSessionData,
  getLogsForDay,
  getVolumeForRange,
  upsertExerciseNote,
  getNotesForDay,
  getPreviousNotesForExercises,
  getPreviousLogsForExercises,
} from "./workoutLogs";

// Workouts (synced from HealthKit)
export {
  getWorkoutsForUser,
  getWorkoutDetail,
  updateWorkoutUserMetadata,
  deleteWorkout,
} from "./workouts";

// Re-export all public APIs from the health module

// Steps
export { logSteps, setMonthlyStepsGoal, listStepsHistory, updateStepsEntry } from "./steps";

// Calories
export { listCaloriesHistory } from "./calories";

// Weight
export { listWeightHistory, updateWeightEntry, saveSetup } from "./weight";

// Measurements
export {
  logMeasurements,
  createHealthMeasurement,
  updateMeasurementEntry,
  updateHealthMeasurement,
  deleteHealthMeasurement,
  listMeasurementHistory,
  listHealthMeasurements,
} from "./measurements";

// Medication
export {
  logInjection,
  logInjectionDayEffects,
  logSideEffects,
  getActiveInjectionCycleDay,
  getInjectionCycle,
  listInjectionCycles,
  updateInjectionEntry,
  deleteInjectionDayEffects,
} from "./medication";

// Side Effects
export { listSideEffectsHistory, updateSideEffectsEntry } from "./sideEffects";

// Dashboard
export { getSetupState, getDashboard, getActivityFeed, getReferenceData } from "./dashboard";

// Workouts
export {
  getWorkoutsForUser,
  getWorkoutDetail,
  updateWorkoutUserMetadata,
  deleteWorkout,
} from "./workouts";

// Utilities and migrations
export { updateEntryDayKey, deleteHistoryEntry } from "./utils";
export { migrateLegacyHealthMeasurements, migrateLegacySideEffectsToCycleChildren } from "./migrations";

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
export { getSetupState, getDashboard, getActivityFeed } from "./dashboard";

// Workouts
export {
  getWorkoutsForUser,
  getWorkoutDetail,
  updateWorkoutUserMetadata,
  deleteWorkout,
} from "./workouts";

// Utilities and migrations
export { updateEntryDayKey, deleteHistoryEntry } from "./utils";
export { getReferenceData } from "./dashboard";
export { migrateLegacyHealthMeasurements, migrateLegacySideEffectsToCycleChildren } from "./migrations";

// Event utilities (for internal use)
export type {
  InjectionPayload,
  HealthMeasurementType,
  HealthMeasurementValues,
  HealthMeasurementPayload,
  SideEffectEntry,
  HistorySideEffectRow,
  MedicationOption,
  TrackerType,
  TrackerDoc,
} from "./eventUtils";

export {
  eventIsWeight,
  eventIsSteps,
  eventIsMeasurements,
  eventIsHealthMeasurement,
  eventIsInjection,
  readInjectionPayload,
  readAnyInjectionPayload,
  readHealthMeasurementPayload,
  readAnySideEffects,
  readHealthSideEffects,
  sanitizeSideEffects,
  coerceMedication,
  getTrackersByType,
  getUserHealthTrackers,
  getMeasurementTrackerOrThrow,
  readMeasurementValues,
  eventToSideEffectRow,
  INJECTION_CYCLE_LENGTH,
  MAX_TRACKER_ROWS,
  MAX_TRACKER_EVENT_ROWS,
  MEDICATION_OPTIONS,
  SIDE_EFFECT_OPTIONS,
  MEASUREMENT_FIELDS,
} from "./eventUtils";

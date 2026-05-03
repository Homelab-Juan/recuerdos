// Internal utilities for cross-domain use (import from health/internal, not health/index)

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
} from "./eventUtils";

export {
  INJECTION_CYCLE_LENGTH,
  MAX_TRACKER_ROWS,
  MAX_TRACKER_EVENT_ROWS,
  MEDICATION_OPTIONS,
  SIDE_EFFECT_OPTIONS,
  MEASUREMENT_FIELDS,
} from "../shared/constants";

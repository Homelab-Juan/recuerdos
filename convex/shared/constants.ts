// Central constants for Convex backend

// Query limits
export const MAX_SCOPED_QUERY_ROWS = 300;
export const MAX_LIST_TRANSACTIONS = 300;
export const MAX_TRACKER_ROWS = 100;
export const MAX_TRACKER_EVENT_ROWS = 300;
export const MAX_GOALS = 200;

// Health domain
export const MAX_TRACKER_ROWS_HEALTH = 100;
export const MAX_TRACKER_EVENT_ROWS_HEALTH = 300;
export const INJECTION_CYCLE_LENGTH = 28;
export const MEASUREMENT_FIELDS = ["body_fat", "waist", "hips", "chest", "arms", "thighs", "calves", "neck"] as const;
export const SIDE_EFFECT_OPTIONS = ["nausea", "fatigue", "headache", "constipation", "diarrhea", "bloating", "none"] as const;
export const MEDICATION_OPTIONS = ["mounjaro", "ozempic", "wegovy", "zepbound", "semaglutide", "tirzepatide", "none"] as const;

// Finance domain
export const TRANSACTION_KINDS = ["income", "expense", "transfer", "initial_balance"] as const;
export const AMOUNT_TOLERANCE = 0.01;

// Ingestion
export const INGESTION_WEIGHT_MAX = 500;
export const INGESTION_CALORIES_MAX = 100000;

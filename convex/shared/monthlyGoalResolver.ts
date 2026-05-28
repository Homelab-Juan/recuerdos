// ── Types ─────────────────────────────────────────────────
export type StepsTrackerConfig = {
  defaultDailyGoalSteps?: number;
  monthlyGoals?: Record<
    string,
    { goal: number; updatedAt: number }
  >;
};

// ── Validation ────────────────────────────────────────────
const MIN_DAILY_STEPS_GOAL = 1;
const MAX_DAILY_STEPS_GOAL = 100000;

export function validateStepsGoal(value: number): void {
  if (!Number.isFinite(value) || value < MIN_DAILY_STEPS_GOAL || value > MAX_DAILY_STEPS_GOAL) {
    throw new Error(`steps goal must be ${MIN_DAILY_STEPS_GOAL}–${MAX_DAILY_STEPS_GOAL}`);
  }
}

export function validateMonthKey(monthKey: string): void {
  if (!/^\d{4}-\d{2}$/.test(monthKey)) {
    throw new Error("invalid monthKey format (expected YYYY-MM)");
  }
}

// ── Pure resolution ───────────────────────────────────────
// All monthKey values derive from dayKey.substring(0,7).
// dayKeys use UTC (toDayKey), so month boundaries are UTC-consistent.
export function resolveMonthlyGoal(
  config: StepsTrackerConfig,
  monthKey: string
): number | undefined {
  // 1. Explicit month override
  const override = config.monthlyGoals?.[monthKey];
  if (override && typeof override.goal === "number" && override.goal > 0) {
    return Math.round(override.goal);
  }
  // 2. Fallback to stable default
  if (typeof config.defaultDailyGoalSteps === "number" && config.defaultDailyGoalSteps > 0) {
    return Math.round(config.defaultDailyGoalSteps);
  }
  return undefined;
}

// ── Migration helper ──────────────────────────────────────
// Reads legacy fields ONCE, produces canonical shape. NOT
// called by resolveMonthlyGoal — only in init/migration paths.
export function normalizeLegacyStepsConfig(
  raw: Record<string, unknown>
): StepsTrackerConfig {
  const legacyGoal =
    typeof raw.monthlyGoalDailySteps === "number"
      ? raw.monthlyGoalDailySteps
      : typeof raw.goalDaily === "number"
        ? raw.goalDaily
        : undefined;

  // Preserve existing monthlyGoals if present, otherwise empty
  const existingMonthlyGoals = (
    raw.monthlyGoals as StepsTrackerConfig["monthlyGoals"]
  ) ?? {};

  return {
    defaultDailyGoalSteps:
      typeof legacyGoal === "number" && legacyGoal > 0
        ? Math.round(legacyGoal)
        : undefined,
    monthlyGoals: existingMonthlyGoals,
  };
}

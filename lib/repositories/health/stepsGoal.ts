import type { UserId } from '@/lib/types/branded'
import type { HealthEvent, HealthTracker } from '@/lib/types/health'
import { eventRepository } from './eventRepository'
import { trackerRepository } from './trackerRepository'

/**
 * Health-owned steps-goal facade (domain-coupling facade).
 *
 * Single owner for steps-tracker persistence access plus the legacy
 * steps-config shape. Fitness hooks (`domains/workouts`) go through these
 * functions instead of importing health repositories directly.
 * The config shape is unchanged — normalization is moved verbatim.
 */

export function normalizeLegacyStepsConfig(config: Record<string, unknown> = {}): {
  defaultDailyGoalSteps?: number
  monthlyGoals?: Record<string, { goal: number; updatedAt?: number }>
} {
  const defaultDailyGoalSteps =
    typeof config.defaultDailyGoalSteps === 'number'
      ? config.defaultDailyGoalSteps
      : typeof config.goalDaily === 'number'
        ? config.goalDaily
        : typeof config.monthlyGoalDailySteps === 'number'
          ? config.monthlyGoalDailySteps
          : undefined

  const monthlyGoals =
    config.monthlyGoals && typeof config.monthlyGoals === 'object'
      ? (config.monthlyGoals as Record<string, { goal: number; updatedAt?: number }>)
      : undefined

  return { defaultDailyGoalSteps, monthlyGoals }
}

export function resolveMonthlyGoal(
  config: ReturnType<typeof normalizeLegacyStepsConfig>,
  monthKey: string,
): number | undefined {
  const override = config.monthlyGoals?.[monthKey]
  if (override && typeof override.goal === 'number' && override.goal > 0) {
    return override.goal
  }
  return config.defaultDailyGoalSteps
}

export async function getStepsTracker(userId: UserId): Promise<HealthTracker | null> {
  return (await trackerRepository.list(userId, { type: 'steps' }))[0] ?? null
}

export async function getStepsEvents(
  userId: UserId,
  trackerId: string,
  limit: number,
): Promise<HealthEvent[]> {
  return eventRepository.listByTracker(userId, trackerId, { limit })
}

export async function saveStepsGoal(args: {
  userId: UserId
  tracker: HealthTracker | null
  monthKey: string
  goal: number
}): Promise<void> {
  const now = Date.now()
  const monthlyGoals = {
    ...(args.tracker?.config?.monthlyGoals as Record<string, { goal: number; updatedAt?: number }> | undefined),
    [args.monthKey]: { goal: args.goal, updatedAt: now },
  }
  if (args.tracker) {
    await trackerRepository.update(args.tracker.id, {
      config: { ...args.tracker.config, monthlyGoals },
    })
  } else {
    await trackerRepository.create({
      userId: args.userId,
      type: 'steps',
      name: 'Steps',
      enabled: true,
      sortOrder: 0,
      config: {
        unit: 'steps',
        defaultDailyGoalSteps: args.goal,
        monthlyGoals,
      },
    })
  }
}

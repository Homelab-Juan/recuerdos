import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { UserId } from '@/lib/types/branded'
import {
  getStepsEvents,
  getStepsTracker,
  normalizeLegacyStepsConfig,
  resolveMonthlyGoal,
  saveStepsGoal,
} from './stepsGoal'
import { eventRepository } from './eventRepository'
import { trackerRepository } from './trackerRepository'

vi.mock('./eventRepository', () => ({
  eventRepository: { listByTracker: vi.fn() },
}))

vi.mock('./trackerRepository', () => ({
  trackerRepository: { list: vi.fn(), update: vi.fn(), create: vi.fn() },
}))

const userId = 'user-1' as UserId

describe('normalizeLegacyStepsConfig', () => {
  it('prefers defaultDailyGoalSteps, then goalDaily, then monthlyGoalDailySteps', () => {
    expect(normalizeLegacyStepsConfig({ defaultDailyGoalSteps: 8000 }).defaultDailyGoalSteps).toBe(8000)
    expect(normalizeLegacyStepsConfig({ goalDaily: 7000 }).defaultDailyGoalSteps).toBe(7000)
    expect(normalizeLegacyStepsConfig({ monthlyGoalDailySteps: 6000 }).defaultDailyGoalSteps).toBe(6000)
    expect(normalizeLegacyStepsConfig({}).defaultDailyGoalSteps).toBe(undefined)
  })
})

describe('resolveMonthlyGoal', () => {
  it('prefers a positive monthly override over the default', () => {
    const config = normalizeLegacyStepsConfig({
      defaultDailyGoalSteps: 8000,
      monthlyGoals: { '2026-09': { goal: 10000 } },
    })
    expect(resolveMonthlyGoal(config, '2026-09')).toBe(10000)
    expect(resolveMonthlyGoal(config, '2026-08')).toBe(8000)
  })
})

describe('getStepsTracker / getStepsEvents', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('returns the first steps tracker, or null when none exists', async () => {
    vi.mocked(trackerRepository.list).mockResolvedValueOnce([{ id: 't1' }] as never)
    await expect(getStepsTracker(userId)).resolves.toMatchObject({ id: 't1' })
    expect(trackerRepository.list).toHaveBeenCalledWith(userId, { type: 'steps' })
    vi.mocked(trackerRepository.list).mockResolvedValueOnce([])
    await expect(getStepsTracker(userId)).resolves.toBe(null)
  })

  it('lists events for the tracker with the given limit', async () => {
    vi.mocked(eventRepository.listByTracker).mockResolvedValueOnce([{ id: 'e1' }] as never)
    await expect(getStepsEvents(userId, 't1', 90)).resolves.toEqual([{ id: 'e1' }])
    expect(eventRepository.listByTracker).toHaveBeenCalledWith(userId, 't1', { limit: 90 })
  })
})

describe('saveStepsGoal', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('updates the existing tracker config preserving other keys', async () => {
    const tracker = { id: 't1', config: { unit: 'steps', other: 1 } } as never
    await saveStepsGoal({ userId, tracker, monthKey: '2026-09', goal: 9000 })
    expect(trackerRepository.update).toHaveBeenCalledWith('t1', {
      config: {
        unit: 'steps',
        other: 1,
        monthlyGoals: { '2026-09': { goal: 9000, updatedAt: expect.any(Number) } },
      },
    })
    expect(trackerRepository.create).not.toHaveBeenCalled()
  })

  it('creates a steps tracker when none exists', async () => {
    await saveStepsGoal({ userId, tracker: null, monthKey: '2026-09', goal: 9000 })
    expect(trackerRepository.create).toHaveBeenCalledWith({
      userId,
      type: 'steps',
      name: 'Steps',
      enabled: true,
      sortOrder: 0,
      config: {
        unit: 'steps',
        defaultDailyGoalSteps: 9000,
        monthlyGoals: { '2026-09': { goal: 9000, updatedAt: expect.any(Number) } },
      },
    })
    expect(trackerRepository.update).not.toHaveBeenCalled()
  })
})

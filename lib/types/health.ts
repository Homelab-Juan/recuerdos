import type { UserId } from './branded'

export type TrackerType = 'weight' | 'steps' | 'calories' | 'medication' | 'measurement'

export interface HealthTracker {
  id: string
  userId: UserId
  type: TrackerType
  name: string
  enabled: boolean
  sortOrder: number
  config?: Record<string, unknown>
  lastEventAt?: number
  archivedAt?: number
  createdAt: number
  updatedAt: number
}

export interface HealthEvent {
  id: string
  userId: UserId
  trackerId: string
  trackerType: TrackerType
  occurredAt: number
  dayKey: string
  parentEventId?: string
  cycleDay?: number
  cycleLength?: number
  data: HealthEventData
  source?: string
  deletedAt?: number
  createdAt: number
  updatedAt: number
}

export type HealthEventData =
  | WeightEventData
  | StepsEventData
  | CaloriesEventData
  | MeasurementsEventData
  | HealthInjectionEventData
  | HealthMeasurementEventData

export interface WeightEventData { entryType: 'weight'; weight: number; note?: string }
export interface StepsEventData { entryType: 'steps'; steps: number; note?: string }
export interface CaloriesEventData { entryType: 'calories'; calories: number; note?: string }
export interface MeasurementsEventData { entryType: 'measurements'; body_fat?: number; waist?: number; hips?: number; chest?: number; arms?: number; thighs?: number; calves?: number; neck?: number; note?: string }
export interface HealthInjectionEventData { entryType: 'health'; subType: 'injection' | 'injection_day_effects'; payload: Record<string, unknown> }
export interface HealthMeasurementEventData { entryType: 'health'; subType: 'measurement' | 'blood_pressure' | 'blood_glucose'; payload: Record<string, unknown> }

export interface HealthTrackerItem {
  id: string
  userId: UserId
  trackerId: string
  trackerType: TrackerType
  parentId?: string
  name: string
  status: 'active' | 'archived'
  attributes?: Record<string, unknown>
  tags?: string[]
  archivedAt?: number
  deletedAt?: number
  createdAt: number
  updatedAt: number
}

import type { UserId } from '@/lib/types/branded'

export interface ListOptions {
  userId: UserId
  limit?: number
  offset?: number
  since?: number
}

export interface WriteResult<T> {
  data: T
  queued: boolean
  recordId?: string
}

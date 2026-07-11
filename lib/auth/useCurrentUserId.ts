import { useQuery } from 'convex/react'
import { api } from '@/lib/convex/queries'
import type { UserId } from '@/lib/types/branded'

/**
 * Phase 1: reads from Convex (auth is not being migrated yet).
 * Returns the authenticated user's ID as a branded UserId.
 */
export function useCurrentUserId(): UserId | null {
  const viewer = useQuery(api.users.viewer)
  return (viewer?._id as UserId | undefined) ?? null
}

import { resolveErrorMessage } from '@/shared/utils/resolveErrorMessage'
import { useCallback, useEffect, useMemo, useState } from 'react'

import { t } from '@/i18n'
import { useCurrentUserId } from '@/lib/auth'
import { useWriteCount } from '@/lib/repositories/writeCounter'
import { grantRepository } from '@/lib/repositories/finance/grantRepository'
import type { Id } from '@/lib/convex/queries'
import { useFriends, useUserPublicProfiles } from '@/domains/social/hooks/useFriends'

import { useEntityVisibility, type FinanceGrantListItem, type FriendVisibilityInfo } from './useFinanceSharing'

export type ShareEntityResourceType = 'account' | 'budget' | 'category' | 'store'

export type FriendRow = {
  friendUserId: Id<'users'>
  name: string | null
  nickname: string | null
  image: string | null
}

export type UseShareEntityModalReturn = {
  selectedFriendId: Id<'users'> | null
  setSelectedFriendId: (id: Id<'users'> | null) => void
  friends: FriendRow[]
  activeGrants: FinanceGrantListItem[]
  granteeNames: Record<string, string | null>
  isLoading: boolean
  isSubmitting: boolean
  revokingGrantId: Id<'share_grants'> | null
  validationError: string | null
  actionError: string | null
  submitGrant: () => Promise<boolean>
  revokeGrant: (grantId: Id<'share_grants'>) => Promise<void>
  clearMessages: () => void
  reset: () => void
  entityVisibility: FriendVisibilityInfo[]
  friendVisibilityMap: Record<string, FriendVisibilityInfo>
}

function extractErrorMessage(error: unknown, fallback: string): string {
  if (error instanceof Error && error.message.trim().length > 0) {
    return resolveErrorMessage(error)
  }
  return fallback
}

/**
 * useShareEntityModal — the ONE share modal hook for every finance shareable
 * entity (accounts, budgets, categories, stores). Grants are read/written
 * through the local grant repository; the friend picker stays on the
 * social-owned facade (no local social tables).
 */
export function useShareEntityModal({
  resourceType,
  entityId,
  visible,
}: {
  resourceType: ShareEntityResourceType
  entityId: string
  visible: boolean
}): UseShareEntityModalReturn {
  const userId = useCurrentUserId()
  const writeCount = useWriteCount(['share_grants'])
  const [selectedFriendId, setSelectedFriendId] = useState<Id<'users'> | null>(null)
  const [validationError, setValidationError] = useState<string | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [revokingGrantId, setRevokingGrantId] = useState<Id<'share_grants'> | null>(null)

  // Friend picker lives in the social-owned facade (no local social tables)
  const { rawFriends, friendIds, friendProfiles, friends } = useFriends(visible)

  // Grants read from local repo
  const [activeGrants, setActiveGrants] = useState<FinanceGrantListItem[]>([])
  const [isGrantsLoading, setIsGrantsLoading] = useState(false)

  useEffect(() => {
    if (!visible) {
      setActiveGrants([])
      setIsGrantsLoading(false)
      return
    }
    setIsGrantsLoading(true)
    grantRepository.listGrantsForEntity(resourceType, entityId).then((data) => {
      setActiveGrants(data as unknown as FinanceGrantListItem[])
      setIsGrantsLoading(false)
    }).catch(() => {
      setActiveGrants([])
      setIsGrantsLoading(false)
    })
  }, [resourceType, entityId, visible, writeCount])

  const {
    entityVisibility,
    friendVisibilityMap,
    isLoading: isVisibilityLoading,
  } = useEntityVisibility(resourceType, entityId, visible)

  const granteeIds = useMemo(
    () => activeGrants.map((g) => g.granteeId),
    [activeGrants],
  )

  const granteeProfiles = useUserPublicProfiles(granteeIds, visible)

  const granteeNames = useMemo<Record<string, string | null>>(() => {
    const names: Record<string, string | null> = {}
    for (const g of activeGrants) {
      const profile = granteeProfiles?.[g.granteeId]
      names[g.granteeId] = profile?.name ?? null
    }
    return names
  }, [activeGrants, granteeProfiles])

  const isLoading = rawFriends === undefined || isVisibilityLoading || isGrantsLoading
  const isFriendProfilesLoading = visible && friendIds.length > 0 && friendProfiles === undefined

  const reset = useCallback(() => {
    setSelectedFriendId(null)
    setValidationError(null)
    setActionError(null)
    setRevokingGrantId(null)
  }, [])

  const clearMessages = useCallback(() => {
    setValidationError(null)
    setActionError(null)
  }, [])

  useEffect(() => {
    if (!visible) {
      reset()
    }
  }, [reset, visible])

  useEffect(() => {
    if (visible) {
      reset()
    }
  }, [entityId, reset, visible])

  const submitGrant = useCallback(async () => {
    if (!selectedFriendId || !userId) {
      setValidationError(t('finance.share_grantee_required'))
      return false
    }

    setIsSubmitting(true)
    setValidationError(null)
    setActionError(null)

    try {
      await grantRepository.createGrant({
        ownerId: userId,
        granteeId: selectedFriendId,
        domain: 'finance',
        resourceType,
        resourceId: entityId,
      })
      setSelectedFriendId(null)
      // Refresh grants list
      const data = await grantRepository.listGrantsForEntity(resourceType, entityId)
      setActiveGrants(data as unknown as FinanceGrantListItem[])
      return true
    } catch (error) {
      setActionError(extractErrorMessage(error, t('finance.share_grant_failed')))
      return false
    } finally {
      setIsSubmitting(false)
    }
  }, [resourceType, entityId, selectedFriendId, userId])

  const revokeGrant = useCallback(
    async (grantId: Id<'share_grants'>) => {
      setActionError(null)
      setRevokingGrantId(grantId)

      try {
        await grantRepository.revokeGrant(grantId as string)
        // Refresh grants list
        const data = await grantRepository.listGrantsForEntity(resourceType, entityId)
        setActiveGrants(data as unknown as FinanceGrantListItem[])
      } catch (error) {
        setActionError(extractErrorMessage(error, t('finance.share_revoke_failed')))
      } finally {
        setRevokingGrantId(null)
      }
    },
    [resourceType, entityId],
  )

  return {
    selectedFriendId,
    setSelectedFriendId,
    friends,
    activeGrants,
    granteeNames,
    isLoading: isLoading || isFriendProfilesLoading,
    isSubmitting,
    revokingGrantId,
    validationError,
    actionError,
    submitGrant,
    revokeGrant,
    clearMessages,
    reset,
    entityVisibility,
    friendVisibilityMap,
  }
}

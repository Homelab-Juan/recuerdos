import { useWriteCount } from '@/lib/repositories/writeCounter'
import { useState, useEffect, useMemo, useCallback, useRef } from 'react'

import { useCurrentUserId } from '@/lib/auth'
import { accountRepository } from '@/lib/repositories/finance/accountRepository'
import { grantRepository } from '@/lib/repositories/finance/grantRepository'
import type { Id } from '@/lib/convex/queries'

import type { FinanceAccount } from '../types/finance.types'

export type FinanceResourceType = 'account' | 'category' | 'store' | 'budget'

export type FinanceGrantListItem = {
  grantId: Id<'share_grants'>
  ownerId: Id<'users'>
  granteeId: Id<'users'>
  resourceType: FinanceResourceType
  resourceId: string
  createdAt: number
}

export function useVisibleAccounts() {
  const userId = useCurrentUserId()
  const writeCount = useWriteCount(['share_grants', 'finance_accounts'])
  const [accounts, setAccounts] = useState<FinanceAccount[]>([])
  const [isLoading, setIsLoading] = useState(true)
  const [isRefreshing, setIsRefreshing] = useState(false)
  const [error, setError] = useState<unknown>()
  const requestId = useRef(0)
  const hasLoaded = useRef(false)

  const load = useCallback(async () => {
    const currentRequest = ++requestId.current
    if (!userId) return
    setIsLoading(!hasLoaded.current)
    setIsRefreshing(hasLoaded.current)
    setError(undefined)
    try {
      const data = await accountRepository.list(userId)
      if (currentRequest === requestId.current) {
        setAccounts(data as unknown as FinanceAccount[])
        hasLoaded.current = true
      }
    } catch (e) {
      if (currentRequest === requestId.current) setError(e)
    } finally {
      if (currentRequest === requestId.current) {
        setIsLoading(false)
        setIsRefreshing(false)
      }
    }
  }, [userId])

  useEffect(() => { load() }, [load, writeCount])

  return { accounts, isLoading, isRefreshing, error }
}

export function useSharedAccounts() {
  const userId = useCurrentUserId()
  const writeCount = useWriteCount(['share_grants', 'finance_accounts'])
  const [accounts, setAccounts] = useState<FinanceAccount[]>([])
  const [isLoading, setIsLoading] = useState(true)

  const load = useCallback(async () => {
    if (!userId) return
    setIsLoading(true)
    try {
      const data = await accountRepository.list(userId)
      setAccounts(data as unknown as FinanceAccount[])
    } catch {
      setAccounts([])
    } finally {
      setIsLoading(false)
    }
  }, [userId])

  useEffect(() => { load() }, [load, writeCount])

  return { accounts, isLoading }
}

export function useGrantsForAccount(accountId: Id<'finance_accounts'>) {
  const writeCount = useWriteCount(['share_grants'])
  const [grants, setGrants] = useState<FinanceGrantListItem[]>([])
  const [isLoading, setIsLoading] = useState(false)

  useEffect(() => {
    if (!accountId) {
      setGrants([])
      setIsLoading(false)
      return
    }
    setIsLoading(true)
    grantRepository.listGrantsForEntity('account', accountId).then((data) => {
      setGrants(data as unknown as FinanceGrantListItem[])
      setIsLoading(false)
    }).catch(() => {
      setGrants([])
      setIsLoading(false)
    })
  }, [accountId, writeCount])

  return { grants, isLoading }
}

export function useMyIssuedGrants() {
  const userId = useCurrentUserId()
  const writeCount = useWriteCount(['share_grants'])
  const [grants, setGrants] = useState<FinanceGrantListItem[]>([])
  const [isLoading, setIsLoading] = useState(false)

  useEffect(() => {
    if (!userId) {
      setGrants([])
      setIsLoading(false)
      return
    }
    setIsLoading(true)
    grantRepository.listMyGrants(userId).then((data) => {
      setGrants(data as unknown as FinanceGrantListItem[])
      setIsLoading(false)
    }).catch(() => {
      setGrants([])
      setIsLoading(false)
    })
  }, [userId, writeCount])

  return { grants, isLoading }
}

// ── Entity visibility (which friends this entity is shared with) ────────

export type CascadeSourceInfo = {
  grantId: Id<'share_grants'>
  rootEntityType: string
  rootEntityId: string
  rootEntityName: string
}

export type FriendVisibilityInfo = {
  friendUserId: Id<'users'>
  hasDirectGrant: boolean
  directGrantId?: Id<'share_grants'>
  cascadeSources: CascadeSourceInfo[]
  effectiveAccess: boolean
}

type EntityType = FinanceResourceType

export function useEntityVisibility(
  entityType: EntityType,
  entityId: string | undefined,
  visible: boolean,
) {
  const writeCount = useWriteCount(['share_grants'])
  const [grants, setGrants] = useState<FinanceGrantListItem[]>([])
  const [isLoading, setIsLoading] = useState(false)

  useEffect(() => {
    if (!visible || !entityId) {
      setGrants([])
      setIsLoading(false)
      return
    }
    setIsLoading(true)
    grantRepository.listGrantsForEntity(entityType, entityId).then((data) => {
      setGrants(data as unknown as FinanceGrantListItem[])
      setIsLoading(false)
    }).catch(() => {
      setGrants([])
      setIsLoading(false)
    })
  }, [entityType, entityId, visible, writeCount])

  const friendVisibilityMap = useMemo(() => {
    const map: Record<string, FriendVisibilityInfo> = {}
    for (const grant of grants) {
      map[grant.granteeId] = {
        friendUserId: grant.granteeId,
        hasDirectGrant: true,
        directGrantId: grant.grantId,
        cascadeSources: [],
        effectiveAccess: true,
      }
    }
    return map
  }, [grants])

  return {
    entityVisibility: Object.values(friendVisibilityMap) as FriendVisibilityInfo[],
    friendVisibilityMap,
    isLoading,
  }
}

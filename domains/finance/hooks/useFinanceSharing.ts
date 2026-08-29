import { useWriteCount } from '@/lib/repositories/writeCounter'
import { useState, useEffect, useMemo, useCallback } from 'react'

import { useCurrentUserId } from '@/lib/auth'
import { useQueryRuntime, type QueryPrewarmJob } from '@/lib/queryRuntime'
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

export function createVisibleAccountsPrewarmJob(userId: string): QueryPrewarmJob<FinanceAccount[]> {
  return {
    key: `user:${userId}:finance.visible-accounts:v1`,
    loader: () => accountRepository.list(userId) as unknown as Promise<FinanceAccount[]>,
    options: { userId, scopes: ['finance_accounts', 'share_grants'] },
  }
}

export function useVisibleAccounts() {
  const userId = useCurrentUserId()
  const warmJob = useMemo(() => userId ? createVisibleAccountsPrewarmJob(userId) : undefined, [userId])
  const runtimeKey = warmJob?.key ?? 'finance.visible-accounts:anonymous:v1'
  const load = useCallback(() => warmJob?.loader() ?? Promise.resolve([] as FinanceAccount[]), [warmJob])
  const runtimeOptions = useMemo(() => warmJob?.options ?? ({
    userId: userId ?? undefined,
    scopes: ['finance_accounts', 'share_grants'],
  }), [userId, warmJob])
  const snapshot = useQueryRuntime<FinanceAccount[]>(runtimeKey, load, runtimeOptions)

  return {
    accounts: snapshot?.data ?? [],
    isLoading: snapshot?.data === undefined && (snapshot === undefined || snapshot.isRefreshing),
    isRefreshing: snapshot?.isRefreshing ?? false,
    error: snapshot?.error,
  }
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

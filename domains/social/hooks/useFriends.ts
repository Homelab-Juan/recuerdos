import { useMemo } from 'react'
import { api, type Id } from '@/lib/convex/queries'
import { useCachedQuery } from '@/shared/hooks/useCachedQuery'

/**
 * Social-owned friend-picker facade (domain-coupling facade).
 *
 * Single owner for the friend list plus public-profile queries. Finance
 * share sheets (`domains/finance/hooks/useShare*Modal`) go through these
 * hooks instead of calling `api.social.*` / `api.users.*` directly.
 * Social stays Convex-backed (no local social tables); query shapes are
 * unchanged, only the call sites move behind this module.
 */

export type FriendPickerFriend = {
  friendUserId: Id<'users'>
  name: string | null
  nickname: string | null
  image: string | null
}

export function useFriends(visible: boolean): {
  rawFriends:
    | typeof api.social.friendships.listFriends['_returnType']
    | undefined
  friendIds: Id<'users'>[]
  friendProfiles:
    | typeof api.users.getUsersPublicProfiles['_returnType']
    | undefined
  friends: FriendPickerFriend[]
} {
  const rawFriends = useCachedQuery(api.social.friendships.listFriends, visible ? {} : 'skip')

  const friendIds = useMemo(
    () => (rawFriends ?? []).map((f) => f.friendUserId),
    [rawFriends],
  )

  const friendProfiles = useUserPublicProfiles(friendIds, visible)

  const friends = useMemo<FriendPickerFriend[]>(() => {
    if (!rawFriends) return []
    return rawFriends.map((f) => ({
      friendUserId: f.friendUserId,
      name: friendProfiles?.[f.friendUserId]?.name ?? null,
      nickname: f.profile?.nickname ?? null,
      image: friendProfiles?.[f.friendUserId]?.image ?? null,
    }))
  }, [rawFriends, friendProfiles])

  return { rawFriends, friendIds, friendProfiles, friends }
}

export function useUserPublicProfiles(
  userIds: Id<'users'>[],
  visible: boolean,
): typeof api.users.getUsersPublicProfiles['_returnType'] | undefined {
  return useCachedQuery(
    api.users.getUsersPublicProfiles,
    visible && userIds.length > 0 ? { userIds } : 'skip',
  )
}

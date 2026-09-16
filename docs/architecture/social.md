---
domain: social
status: draft
last_reviewed: 2026-09-08
owner: juan
related: [./sync.md, ./finance.md]
---

# Social

## 1. What it does (3-5 line summary)

Social is the app's friendship hub: users copy and exchange raw Convex user IDs, send friend requests, accept or reject incoming requests, watch outgoing requests, and remove friends. Friendships are the identity backbone for finance sharing — every finance share sheet picks its grantee from the friend list. Unlike every other data domain, social has no local persistence: it reads and writes Convex directly, with only a short-lived key-value query cache as an offline story.

## 2. Module map

| Path | Responsibility |
|---|---|
| `app/social/index.tsx` | Thin route entry: renders `SocialHubScreen`. |
| `app/social/_layout.tsx` | Route shell: `ProtectedRoute` + `RouteErrorBoundary` (labelled `t('social.title')`) + `Slot`; same pattern as `app/hogar/_layout.tsx`. |
| `domains/social/SocialHubScreen.tsx` | Screen orchestrator: loading/invite frames + `AddFriendCard` + `FriendsListCard` + `PendingRequestsCard`, all fed by `useSocialHub`. |
| `domains/social/hooks/useSocialHub.ts` | Sole data hook: 3 reactive friend/request queries + profile/normalize queries via `useCachedQuery`, 4 mutations via `useConvexMutation`, clipboard copy, confirm-gated remove; formats all row labels. |
| `domains/social/hooks/index.ts`, `domains/social/components/index.ts`, `domains/social/index.ts` | Barrel re-exports. |
| `domains/social/components/AddFriendCard.tsx` | My-ID display + copy button, target-ID input, send button with error/success states. |
| `domains/social/components/FriendsListCard.tsx` | Friend rows (`DataCard` + avatar + `friend_since` subtitle + trash action); name → nickname → raw userId fallback. |
| `domains/social/components/PendingRequestsCard.tsx` | Incoming rows (accept + confirm-gated reject) and read-only outgoing rows; expiry/created labels. |
| `convex/social/friendRequests.ts` | 4 mutations: `sendFriendRequest` (self-check, friendship-check, lock-guarded dedupe, 7-day TTL, lock insert), `acceptFriendRequest` (recipient-only, idempotent, inserts canonical `social_friends` row), `rejectFriendRequest`, `removeFriend` (either side, canonical pair lookup). |
| `convex/social/friendships.ts` | 3 queries: `listFriends` (two 100-row index scans + profile join + client sort), `listPendingIncomingRequests`, `listPendingOutgoingRequests` (both 100-row caps on status indexes). |
| `convex/shared/social/friendshipLookups.ts` | `loadFriendship` / `loadFriendRequestLockByPair` / `loadPendingRequestByPair` (canonical-pair, LOOKUP_LIMIT 2, throw on duplicates); `friendPairToken`. |
| `convex/shared/social/helpers.ts` | `canonicalFriendPair` (string-order low/high) + `isResolvedGrant` / `isBilateralResolvedGrant` / `isGroupResolvedGrant` / group-membership guards for `social_share_grants` / `social_group_grants` tables that do not exist in schema. |
| `convex/shared/social/types.ts`, `convex/shared/social/validators.ts` | `ResolvedGrant` (bilateral vs group, capabilities, entity/entity-root refs) + Convex validators; same non-existent-table caveat. |
| `convex/shared/social/index.ts` | Barrel re-export. |
| `convex/users.ts` | `viewer` (clipboard my-ID source), `normalizeUserId` (`db.normalizeId`, pasted-ID validation), `getUsersPublicProfiles` (name/email/image map for friend + grantee display). |
| `convex/schema.ts` (`social_*`, `share_grants`) | `social_friends` (`by_userLow`/`by_userHigh`/`by_pair`), `social_friend_requests` (+ `inviteToken`, `by_inviteToken`, `by_toUser_status`, `by_fromUser_status`), `social_friend_request_locks` (`by_pair`, `by_pairToken`), `social_friend_profiles` (`by_owner_friend`); flat bilateral `share_grants` (owner/grantee/domain/resourceType/resourceId). |
| `lib/db/schema/finance.ts` (`shareGrants`) | Local `share_grants` mirror (the only social-adjacent SQLite table; lives in the finance schema file). |
| `lib/repositories/finance/grantRepository.ts` | Local grant CRUD + `enqueueWrite` per write with Strategy 16-A `resourceId` resolution; `getVisibleAccount/Category/Store/BudgetIds` used by finance reads. |
| `lib/sync/tableMap.ts` | `share_grants → convexId` entry (no `social_*` table has an entry — friendships/requests never enter the queue). |
| `convex/sync/strategies.ts`, `convex/sync/grants.ts`, `convex/sync/watermark.ts` | `share_grants` pull scoping (`owner_or_grantee`), grant list loading, watermark fanout to grantees. |
| `convex/sync/applyChanges.ts` (`share_grants` branch) | Server-side grant insert/update/delete with ownership checks + grantee watermark bumps. |
| `convex/shared/sharing/grants.ts` | Unified-sharing core: `listGrantsForGrantee/ByOwner/ForResource`, `findGrant`, idempotent `createGrant`, hard-delete `deleteGrant`; header states no contracts/traversal/groups/capabilities. |
| `convex/finance/access.ts`, `convex/finance/sharedAccess.ts`, `convex/finance/visibilityLoader.ts`, `convex/finance/sharedSnapshotRoot.ts`, `convex/finance/grants.ts` | Server finance-sharing readers + `bumpWatermarksForResource` fanout. |
| `domains/finance/hooks/useShareAccountModal.ts`, `useShareBudgetModal.ts`, `useShareCategoryModal.ts`, `useShareStoreModal.ts`, `useFinanceSharing.ts`, `domains/finance/components/forms/ShareEntitySheet.tsx` | Finance share sheets: friend picker reads `api.social.friendships.listFriends` (each file comments "Social queries still on Convex (no local social tables)"), grants read/write locally via `grantRepository`. |
| `components/layout/Header.tsx` (`HeaderSocialButton`) | Global 👥 header button → `router.push('/social')`. |
| `components/layout/AppShell.tsx` | `<Stack.Screen name="social" />`; `GlobalTabBar` hidden on `/social` (social is a header destination, not a tab). |
| `shared/hooks/useCachedQuery.ts` | Convex `useQuery` + kvStore cache (15-min default TTL): the only offline story social reads have. |
| `lib/convex/mutations.ts` | `useConvexMutation` re-export (plain Convex mutation; `useSocialHub` uses no optimistic updates). |
| `i18n/en.ts` + `i18n/es.ts` | `social.*` hub strings, `social_*` server error codes (incl. group/invite codes with no UI), `tabs.social`, `accessibility.open_social`. |
| `convex/tests/friendship.mutations.test.ts` | 8 tests: self-request, same-direction dedupe, concurrent-send dedupe, opposite-direction block, canonical ordering, concurrent-accept single row, repeated-accept idempotency, either-side removal. |
| `test-setup.ts` | `SOCIAL_INVITE_TOKEN_SECRET` default (no producer/consumer found outside tests). |

What is deliberately absent: no `lib/db/schema/social*.ts`; no `lib/repositories/social/`; no `enqueueWrite`/`sync_id_map` usage; no `TABLE_MAP` or sync-strategy entries for any `social_*` table; no `hasLocalData` probe; no `useSyncStatus` coverage; no `domains/social/types|utils|constants`.

## 3. Data flow

```mermaid
flowchart LR
    Btn[Header 👥 button] --> Route[app/social/index.tsx]
    Route --> Screen[SocialHubScreen]
    Screen --> Hook[useSocialHub]
    Hook -->|useCachedQuery: listFriends + pendingIncoming + pendingOutgoing + normalizeUserId + getUsersPublicProfiles| Convex[(Convex direct)]
    Hook -->|useConvexMutation: send / accept / reject / removeFriend| Convex
    Convex -->|reactive query updates| Hook
    Hook -->|friendRows / incomingRows / outgoingRows| Cards[AddFriendCard / FriendsListCard / PendingRequestsCard]
    Hook -->|expo-clipboard| Clip[Copy my userId]
    Finance[Finance share sheets] -->|listFriends via useCachedQuery| Convex
    Finance -->|createGrant / revokeGrant| LocalGrants[(SQLite share_grants)]
    LocalGrants -->|enqueueWrite| Engine[SyncEngine.drain]
    Engine -->|applyChanges share_grants branch| Convex
    Convex -->|watermark fanout + owner_or_grantee pull| Engine
```

Explain the diagram: nothing writes first locally because there is no local social layer — `useSocialHub` calls Convex mutations directly and reads via reactive Convex queries with a 15-minute kvStore cache (`useCachedQuery`); the UI updates when the server round-trips, not on local write. Friend-request lifecycle is lock-guarded server-side: `sendFriendRequest` dedupes same-direction sends (returns `{created: false}`) and rejects opposite-direction sends while pending; accept inserts one canonical `(userLow, userHigh)` friendship row and clears the lock; all writes are recipient/owner-checked (`no_access` otherwise). Finance sharing is split-brain by design: the friend picker reads Convex directly (commented "no local social tables" in all four share hooks) while the grant itself is a normal local-first write (`grantRepository` → SQLite → `enqueueWrite` → `SyncEngine` → `applyChanges`, `owner_or_grantee` pull, watermark fanout). Conflict behavior for friendships is server-serialized mutations (concurrent accepts collapse to one row, tested); grants inherit sync's server-wins behavior. There is no tombstone/delete propagation for friendships — `removeFriend` hard-deletes and the other side learns via their reactive `listFriends` query, not via sync.

## 4. Dependencies

- **Depends on:** [sync](./sync.md) only for the grant half (`enqueueWrite`, `TABLE_MAP` `share_grants` entry, `owner_or_grantee` pull strategy, `applyChanges` ownership checks, watermark fanout); app shell (`ProtectedRoute`, `RouteErrorBoundary`, `AppShell` stack entry, header button, `useTheme` tokens, `Screen`/`Stack`/`ThemedCard`/`DataCard` primitives, `useViewer`, `useConfirm`, `useCachedQuery`, `useConvexMutation`, `resolveErrorMessage`, `expo-clipboard`, `expo-router` params); `convex/users.ts` identity/profile queries; `i18n` strings.
- **Depended on by:** [finance](./finance.md) (all four share modals + `ShareEntitySheet` read `listFriends` for the grantee picker and `getUsersPublicProfiles` for grantee names; `grantRepository` visibility helpers gate finance reads; server `access.ts`/`sharedAccess.ts`/`grants.ts` resolve grant-scoped reads and fan out watermarks). No fitness/health/hogar/home imports of social were found.
- **External dependencies:** Convex backend (friendship mutations/queries, `users.*` queries); `expo-clipboard`. No on-device contacts API, no push-notification wiring, no third-party library.

## 5. Actual state

- **Done and stable:** Convex-direct friendship lifecycle with lock-guarded dedupe, canonical pair ordering, recipient-only accept/reject, either-side removal, and 8 mutation tests incl. concurrent-send/concurrent-accept coverage; reactive friend + pending-in/out lists with profile join; clipboard ID exchange with `normalizeId` validation; confirm-gated remove/reject; finance share sheets consuming the live friend list with local-first grants, Strategy 16-A `resourceId` resolution, server ownership checks, and watermark fanout; header entry + stack screen with tab bar correctly hidden.
- **Half-done / known tech debt:** user IDs are raw Convex `_id`s pasted as text (no QR, no deep-link, no username); `listFriends` caps at 100 rows per side with silent truncation and throws on duplicate pairs; friend display falls back to raw user IDs (pending cards always show raw IDs); pasted-ID validation conflates invalid with empty (same `friend_id_required` error); grant creation is UI-gated to friends but no server-side friendship check was confirmed among files read.
- **Ghost code (exists but unused, or unclear if used):** invite-link redemption scaffolding (`inviteToken` route param, `inviteRedemptionMessage` state, `processedInviteTokenRef`, `invite_redeeming`/`invite_redeemed` strings, `by_inviteToken` index, `SOCIAL_INVITE_TOKEN_SECRET`); `social_friend_profiles` write path (nickname/muted/archived read, never written); `social_share_grants`/`social_group_grants` + capabilities/group-membership type system vs the flat-`share_grants` reality; `loadPendingRequestByPair` (no caller found); `by_fromUser` index (queries use `by_fromUser_status`); group/invite `social_*` i18n error codes with no triggering mutation.

## 6. Open questions / things that don't add up

[RESOLVED] 1. Dead invite-link flow (most serious): `useSocialHub` reads an `inviteToken` route param and renders `inviteRedemptionMessage`, but the message state is `useState(null)` with no setter wired, `processedInviteTokenRef` is immediately `void`ed, no invite-redemption mutation exists, and the only `by_inviteToken` reader is the test helper. `markResolvedRequest` even overwrites `inviteToken` with `resolved:<requestId>`. Was a link-based flow removed mid-build, and are `invite_redeeming`/`invite_redeemed`, the index, and `SOCIAL_INVITE_TOKEN_SECRET` safe to delete? — Confirmed dead remnant of the deleted group-invite system: commit 5c8f5f41 built signed group invites (`groups.ts`/`revocations.ts`/`inviteTokens.ts`, since removed) and 824182a2 deleted the backend, leaving the unwired `useSocialHub.ts:33,39,43-44` scaffolding, the index with only a test-helper reader (`friendship.mutations.test.ts:63`), and the secret referenced solely in `test-setup.ts:3` — safe to delete pending a final grep-confirm.
[FLAG] 2. `expired` is display-only: the status union, `markResolvedRequest`'s `"expired"` branch, `expiresAt`, and the UI expiry label all exist — but no writer ever sets `expired`, no cron sweeps stale requests (crons cover only finance jobs), and both list queries filter `status == pending`. Do 7-day-"expired" requests stay actionable pending forever? — Yes: no writer sets `expired` since 824182a2 deleted the schedulable `expireFriendRequest` internalMutation (which had no cron caller), `convex/crons.ts:1-33` covers finance jobs only, and send/accept/reject check status — not `expiresAt` — so the TTL is unenforced, stale requests stay pending and actionable forever, and they permanently block opposite-direction sends via `friendRequests.ts:80`.
[RESOLVED] 3. Who writes `social_friend_profiles`? No insert/patch on the table was found outside schema/sync-adjacent reads; `listFriends` joins it for nickname/muted/archived, so those fields are always null/false. Leftover from a removed nicknames feature, or a mutation that was never built? — A mutation that was never built: zero inserts/patches on the table exist anywhere outside `schema.ts:212-218`, so the `friendships.ts:12-39` join always yields null/false — a harmless dead read path, not a regression.
[RESOLVED] 4. `social_share_grants` / `social_group_grants` + `ResolvedGrant` capabilities vs `share_grants`: `helpers.ts`/`types.ts`/`validators.ts` describe bilateral/group grants with capabilities and group memberships (`invited`/`accepted`/`removed`), while `grants.ts` (the actually-imported core) says "No contracts, traversal, groups, or capabilities" and the schema has only flat `share_grants`. Is the types/validators layer aspirational scaffolding from a retired redesign, and does anything import it? — Nothing imports the guards or validators (only definitions in `helpers.ts:69-142`/`validators.ts:1-27` plus the barrel re-export in `index.ts:1-4`), while `schema.ts:220-224` and `sharing/grants.ts:7-13` document flat `share_grants` as canonical — retired-redesign scaffolding, safe to delete.
[RESOLVED] 5. `loadPendingRequestByPair` is exported from `friendshipLookups.ts` but `friendRequests.ts` reimplements its logic inline (lock load + `loadRequestById` + status check). Dead helper or missed reuse? — Dead helper: zero callers repo-wide, and `friendRequests.ts:62-83` inlines the same lock-load plus status check with an added direction check — harmless either way.
[FLAG] 6. `listFriends` takes 100 rows from each of `by_userLow`/`by_userHigh` then throws `Duplicate friendship row detected` on pair collision. Past 100 friendships on one side, friends silently vanish; and is the throw reachable in production (two rows, same pair, split across the two scans can only happen with duplicate rows — which the `by_pair` index does not prevent)? — Both hazards are real: `friendships.ts:49-60` silently truncates past 100 rows per side, and the `friendships.ts:68-70` throw fails the entire `listFriends` query on duplicates, which the non-unique `by_pair` index (`schema.ts:185`) cannot prevent under a concurrent-insert race — one bad row blanks the whole hub.
[RESOLVED — by design, see AGENTS.md Architecture] 7. Local-first exception: social is the only domain with zero SQLite tables, zero repositories, zero `enqueueWrite`, zero `hasLocalData` probe, and zero `useSyncStatus` coverage. Writes need a live Convex connection and reads degrade to a 15-minute kvStore cache. Is that an accepted carve-out (identity graph must be server-authoritative) or tech debt — e.g. can a user accept a request offline? — Accepted carve-out by design: the friendship/identity graph is server-authoritative (concurrent accepts collapse to one row server-side; no offline queue, no sync-table entries). Accepting a request offline is not supported — it requires a live Convex round-trip, with only the 15-minute kvStore read cache as offline cover. Do not "fix" social into the local-first repository/SQLite/sync path.
[FLAG] 8. `getUsersPublicProfiles` returns `email` alongside name/image; the hub only renders name/image. Is email exposure to every friend (and every grantee-profile lookup in finance sheets) intentional? — Apparently not a display need: the query returns email to any authenticated caller for arbitrary user IDs with no friendship check (`convex/users.ts:27-42`), while zero UI readers use `.email` — the hub (`useSocialHub.ts:71-81`) and all four share hooks read name/image only — so it is unused PII exposure.
[RESOLVED] 9. `submitFriendRequest` shows `friend_id_required` both for empty input and for unresolvable pasted IDs (`normalizeUserId` → null). Should invalid IDs get their own error, and does `normalizeId` accept anything beyond `users`-table IDs? — Conflation confirmed at `useSocialHub.ts:110-118` (both empty and unresolvable input set `friend_id_required`), and `normalizeUserId` is just `db.normalizeId("users", …)` (`convex/users.ts:18-25`), so only well-formed `users`-table IDs resolve — cosmetic UX gap, no correctness risk.
[FLAG] 10. `removeFriend` hard-deletes with no watermark/grant cleanup: finance `share_grants` issued to the ex-friend survive (revocation is manual per resource), and the ex-friend learns only via reactive query refresh. Intended (grants outlive friendship) or missing cascade/prompt? — Missing cleanup: `removeFriend` (`friendRequests.ts:201-222`) deletes only the friendship row with no grant touch, and neither the `applyChanges` `share_grants` branch nor finance access performs any friendship check — so an ex-friend silently keeps shared finance access until manual per-resource revocation.
[RESOLVED] 11. Opposite-direction block UX: if B tries to friend A while A's request is pending, the server throws `social_request_already_pending` with no hint that accepting A's request is the resolution. The UI never surfaces this case (send box only). Acceptable, or should the error map to a "you have an incoming request" message? — Confirmed mechanics: the opposite-direction send throws `social_request_already_pending` (`friendRequests.ts:80`) and the UI surfaces the raw code via `extractMessage` in the send box with no incoming-request hint — a minor UX gap, not a correctness bug.
[RESOLVED] 12. Doc-layout mismatch (not code, carried from sync/finance/fitness/health/hogar audits): the kickoff file references `docs/architecture/_TEMPLATE.md` and `docs/architecture/OVERVIEW.md`, but the repo holds `docs/_TEMPLATE.md` and `docs/OVERVIEW.md` (whose domain links point at `./finance.md` etc., paths that only resolve inside `docs/architecture/`). The `OVERVIEW.md` link update was skipped per the task's tighter scope (only `docs/architecture/` + checklist). Canonical layout still needs a decision. — Stale: the kickoff (`docs/tasks/audit-architecture-kickoff.md:5,20,25`) references `docs/_TEMPLATE.md` and `docs/OVERVIEW.md` — the correct paths — and `docs/OVERVIEW.md` links `./architecture/*.md`, which resolve correctly from `docs/`; no layout decision remains.

## 7. Features

### Core

- Open the Social hub from the global header button — `components/layout/Header.tsx` (`HeaderSocialButton`).
- View own Convex user ID in the add-friend card — `domains/social/components/AddFriendCard.tsx` via `domains/social/SocialHubScreen.tsx`.
- Copy own user ID to the clipboard — `domains/social/components/AddFriendCard.tsx` via `useSocialHub.copyMyUserId`.
- Send a friend request by pasting a user ID — `domains/social/components/AddFriendCard.tsx` via `useSocialHub.submitFriendRequest`.
- Browse the friends list with name/avatar and friend-since date — `domains/social/components/FriendsListCard.tsx` via `domains/social/SocialHubScreen.tsx`.
- Remove a friend with a confirmation dialog — `domains/social/components/FriendsListCard.tsx` via `useSocialHub.removeFriend`.
- Browse incoming pending requests with sender plus created/expiry dates — `domains/social/components/PendingRequestsCard.tsx` via `domains/social/SocialHubScreen.tsx`.
- Accept an incoming friend request — `domains/social/components/PendingRequestsCard.tsx` via `useSocialHub.acceptRequest`.
- Reject an incoming friend request with a confirmation dialog — `domains/social/components/PendingRequestsCard.tsx` via `useSocialHub.rejectRequest`.
- Track outgoing pending requests with recipient plus created/expiry dates (read-only) — `domains/social/components/PendingRequestsCard.tsx` via `domains/social/SocialHubScreen.tsx`.

### Secondary/edge

- See an already-pending notice when resending a duplicate request — `domains/social/components/AddFriendCard.tsx` via `useSocialHub.submitFriendRequest`.
- Pick a friend as grantee when sharing a finance account/budget/category/store — `domains/finance/components/forms/ShareEntitySheet.tsx` via `useShareAccountModal` / `useShareBudgetModal` / `useShareCategoryModal` / `useShareStoreModal`.

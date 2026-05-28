# Phase 1 Friendship Frontend

## Phase

Phase 1 friendship frontend layer.

## Scope

Frontend-only social friendship UI:

- Route shell: `app/social/index.tsx`
- Domain social screen and state orchestration: `domains/social/*`
- App-shell wiring for navigation access and stack registration: `app/_layout.tsx`
- Domain route metadata and i18n strings for the new social surfaces.
- Documentation continuity update in `docs/implementation/current-state.md`.

No backend API redesign, no schema changes, no groups, no grants, no resolver UI, and no notification/feed systems.

## Completed

- Added a thin social route wrapper in `app/social/index.tsx` using `ProtectedRoute` and `RouteErrorBoundary`.
- Added a mobile-first social hub screen in `domains/social/screen.tsx`.
- Added social domain orchestration hook `domains/social/hooks/useSocialHub.ts` that:
  - reads friendship data from `listFriends`, `listPendingIncomingRequests`, and `listPendingOutgoingRequests` through `useCachedQuery`
  - handles `sendFriendRequest`, `acceptFriendRequest`, and `rejectFriendRequest` through domain-local mutation handlers
  - exposes explicit loading and action-error states with no optimistic local list mutation assumptions.
- Added reusable social domain UI components:
  - `AddFriendCard`
  - `PendingRequestsCard`
  - `FriendsListCard`
- Added social route access in app shell navigation (sidebar + stack registration) without changing domain boundaries.
- Added i18n keys in `i18n/es.ts` and `i18n/en.ts` for all social friendship UI states.
- Added social domain route metadata in `domains/index.ts`.

## State Flow

- Query state is centralized in `useSocialHub` and consumed by presentational cards.
- Add-friend flow:
  1. User enters a raw user ID.
  2. Hook executes `sendFriendRequest`.
  3. UI renders explicit success/error feedback from server result.
- Pending incoming flow:
  1. Hook reads pending incoming requests.
  2. User accepts/rejects via explicit buttons.
  3. Hook executes mutation and reports explicit per-action loading/error state.
- Pending outgoing flow is read-only in this phase and explicitly displayed separately.
- Friends list flow reads server-projected friend rows and renders explicit empty/loading states.

## UI Boundaries

- Route files remain thin and orchestration-only.
- Domain logic remains in `domains/social/hooks/useSocialHub.ts`.
- Shared UI primitives (`ThemedCard`, `Input`, `Button`, `EmptyState`, typography/layout components) are reused.
- Full theme support is preserved via `useTheme()` usage in all new UI-rendering components.
- No group, grant, or resolver behavior was introduced in the frontend surface.

## Validated

- Read architecture and implementation continuity docs before implementation.
- Lint validation: `npm run lint` passed.
- TypeScript/editor validation on touched social/frontend files via workspace diagnostics passed.
- Full workspace `tsc --noEmit` still reports pre-existing unrelated type errors outside this phase.
- Invariant checklist reviewed against this phase:
  - friendship state separation preserved
  - no retrofit of sharing flags into owner queries
  - no feed or notification patterns introduced
  - no group/grant/resolver UI introduced.

## Risks

- Add-friend currently requires manual raw user ID entry because no invite-link/discovery UI exists in Phase 1.
- Friendship and request cards currently display user IDs because richer profile identity projections are not yet part of the friendship read model.
- Mutation errors are surfaced directly from backend messages; future UX pass may map known backend errors to localized friendly text variants.

## Future Integration Concerns

- When invite-link flow arrives (Phase 4), the add-friend input path should coexist with or be replaced by token redemption UX without changing friendship invariants.
- When richer user identity read projections are available, replace raw ID display fields while preserving ownership and source-of-truth boundaries.
- Keep social hub isolated from grants/resolver UIs until Phase 2+ backend layers are fully implemented and documented.

## Next

Proceed to Phase 2 grant and access-resolution implementation, then expose explicit resolver-aware read surfaces before introducing any sharing UI.

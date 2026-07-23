# Task 16 — Decide social domain scope

**Spec section:** Local-First Architecture Spec §3.4, §10  
**Files modified:** `docs/fixes-local-first/README.md`, `docs/fixes-local-first/task-16-social-scope.md`  
**Files created:** none  
**Done when:** A decision is recorded and the codebase reflects it.

## Problem

The social domain (`domains/social/hooks/useSocialHub.ts`) still reads/writes entirely through Convex. The original spec noted social as "lower priority" and "read-only from Convex in Phase 1".

For now keep social on convex, we'll revise this later on.

## Options

### Option A — Migrate social to local-first

Create:

- `lib/db/schema/social.ts` with tables for friends, friend requests, profiles.
- `lib/repositories/social/friendRepository.ts`, `friendRequestRepository.ts`, `profileRepository.ts`.
- `convex/sync/index.ts` cases for social tables.
- Migrate `useSocialHub.ts` to use local repositories.

Pros: full offline support. Cons: large scope; social data is inherently multi-user and conflict-prone.

### Option B — Keep social on Convex, document as out-of-scope

Leave `useSocialHub.ts` unchanged. Update `docs/fixes-local-first/README.md` and the audit doc to state that social remains a Convex-only domain.

Pros: minimal work. Cons: social does not work offline.

### Option C — Hybrid: cache social reads locally, write through Convex

Use `useCachedQuery` for reads but also write a local copy for offline viewing. Writes still require Convex.

## Recommendation

**Option B for now.** Social is not part of the core local-first use case (personal finance/health tracking). Document it as a known limitation and revisit after the core domains are fully migrated.

## Acceptance criteria

1. A decision is recorded in `docs/fixes-local-first/README.md`.
2. If Option B, no code changes are needed for social.
3. If Option A or C, a follow-up plan is created.

## Notes for agent

- This is a decision task, not a code task. Use `ask_user` if the user has not already indicated their preference.
- The share modals (Task 15) depend on social data. If Option B is chosen, they will continue to read friends/profiles from Convex.

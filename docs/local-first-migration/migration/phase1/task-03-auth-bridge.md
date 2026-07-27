## Task 03 — Create auth bridge

**Spec section:** 9
**Files created:** `lib/auth/useCurrentUserId.ts`, `lib/auth/index.ts`
**Files modified:** none
**Done when:** `npx tsc --noEmit` passes. Hook returns `UserId | null`.
**Depends on:** Task 02

### Prompt

Create `lib/auth/useCurrentUserId.ts`:

```typescript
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
```

Also create `lib/auth/index.ts`:

```typescript
export { useCurrentUserId } from './useCurrentUserId'
```

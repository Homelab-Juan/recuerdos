# Task 09 — Remove remaining `Id<'health_events'>` usage from health UI

**Spec section:** Local-First Architecture Spec §2, §12  
**Files modified:** `domains/health/HealthHistoryScreen.tsx`, `domains/health/hooks/useInjectionCycle.ts`, `domains/health/components/history/*.tsx`  
**Files created:** none  
**Done when:** No health UI file imports `Id` from `@/lib/convex/queries`.

## Problem

`HealthHistoryScreen.tsx` and related components still use Convex IDs:

```ts
import { api, type Id } from '@/lib/convex/queries';

const [editingWeight, setEditingWeight] = React.useState<null | { id: Id<'health_events'>; ... }>(null);
```

Domain types should use branded types from `lib/types/health.ts` instead.

## Invariants

- Domain UI never imports `Id<'...'>` from Convex.
- Health event IDs use the domain type `HealthEventId` (or `string` if not yet branded).

## Steps

### Step 1 — Add branded type if missing

In `lib/types/health.ts`, ensure:

```ts
export type HealthEventId = Brand<string, 'HealthEventId'>
```

### Step 2 — Replace Id<'health_events'> with HealthEventId

In `HealthHistoryScreen.tsx`, `useInjectionCycle.ts`, and any history components, replace:

```ts
import { type Id } from '@/lib/convex/queries'
Id<'health_events'>
```

with:

```ts
import type { HealthEventId } from '@/lib/types/health'
HealthEventId
```

### Step 3 — Verify no Convex ID imports remain

Run:

```bash
grep -rn "Id<'health_events'>" domains/health/
grep -rn "from '@/lib/convex/queries'" domains/health/
```

## Acceptance criteria

1. No `Id<'health_events'>` usage remains in `domains/health/`.
2. `npx tsc --noEmit` passes.
3. Health history UI still works.

## Notes for agent

- The branded type is structurally compatible with string at runtime, so this is mostly a type-level cleanup.
- If `HealthEventId` does not exist yet, add it to `lib/types/health.ts` and export it from `lib/types/index.ts`.

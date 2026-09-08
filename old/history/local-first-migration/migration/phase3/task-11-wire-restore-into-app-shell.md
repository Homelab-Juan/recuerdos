# Task 11 — Wire restore into `AppShell`

## Goal
Create `useRestore()` — the orchestrator that kicks off a full pull on a
new device, owns stage transitions (connecting → downloading → finalizing →
done | failed), and exposes `{ stage, onRetry, needsRestore }` to the
view layer. Wire AppShell to render `<RestoreScreen>` instead of the
normal stack while a restore is in flight or has failed.

## Context
After Task 09, we have `restoreState` in `sync_meta`. After Task 10, we
have the `RestoreScreen` UI. This task ties them together.

`useRestore()` runs **once per mount**, only when:
- the user is authenticated (`useAuthState().isAuthenticated === true`), AND
- `needsRestore()` from `restoreState.ts` returns `true`.

It sets `restoreState = 'pending'`, calls
`getSyncEngine()?.pullAll()` (added below), and on success writes
`restoreState = 'done'`. On error it writes `'failed'`.

`SyncEngine` needs a tiny extension to expose a **full pull** (no
`sync_meta.lastPulledAt` boundary). Add `pullAll(stageCallbacks?)`.

## Invariants
- A normal sync (foreground tick, immediate push post-write) NEVER
  triggers the restore flow. Restores are gated by `restoreState`.
- After `'done'` is written, normal syncengagement starts on the next
  foreground tick.
- The restore flow does NOT push (we have nothing local to push on a new
  device). Pull-only.
- AppShell continues to render ProtectedRoute descendant tree when
  `stage === 'done'` — the gate is purely "before" the protected tree.

## Steps

**Step 1a:** Add `pullAll()` to `SyncEngine`. In
`lib/sync/SyncEngine.ts`, add a public method:

```typescript
async pullAll(onStage?: (stage: RestoreStage) => void): Promise<void> {
  // Reset lastPulledAt so the full sync starts from scratch.
  // We do this in-place so that pull() can keep its incremental update
  // logic without branching.
  const db = await getDb()
  const existing = await db
    .select()
    .from(syncMeta)
    .where(eq(syncMeta.key, 'lastPulledAt'))
    .get()
  if (existing) {
    await db.update(syncMeta)
      .set({ value: '0' })
      .where(eq(syncMeta.key, 'lastPulledAt'))
  } else {
    await db.insert(syncMeta).values({ key: 'lastPulledAt', value: '0' })
  }

  onStage?.('downloading')
  await this.pull()

  onStage?.('finalizing')
  // No-op reserved for future post-processing. Kept as a stage so the
  // UI shows progress.
}
```

The `RestoreStage` type must come from the shared location
(`lib/sync/restoreState.ts`) defined in Step 1b — not redefined here.
Import it:

```typescript
// At the top of SyncEngine.ts, alongside existing imports:
import type { RestoreStage } from './restoreState'
```

**Step 1b:** Lift the `RestoreStage` type into `lib/sync/restoreState.ts`
(single source of truth) and update `RestoreScreen` to import it:

**Sub-step 1b-i:** Add the type to `lib/sync/restoreState.ts`. Insert at
the top of the file (above `getRestoreState`):

```typescript
/**
 * Stages surfaced by `useRestore()` and consumed by `RestoreScreen`.
 *   - 'idle'      reserved for future preflight hooks
 *   - 'connecting' before the WebSocket / HTTPS connection opens
 *   - 'downloading' actively pulling from the cloud replica
 *   - 'finalizing'  applying rows locally; UI shows "almost done"
 *   - 'failed'      sync_engine dropped the restore; show Retry
 */
export type RestoreStage =
  | 'idle'
  | 'connecting'
  | 'downloading'
  | 'finalizing'
  | 'failed'
```

**Sub-step 1b-ii:** Update `domains/settings/components/RestoreScreen.tsx`:

In `domains/settings/components/RestoreScreen.tsx`, **delete the local
type declaration**:

```typescript
// REMOVE these lines from RestoreScreen.tsx:
export type RestoreStage = 'connecting' | 'downloading' | 'finalizing' | 'failed'
```

Replace with a top-of-file import:

```typescript
import type { RestoreStage } from '@/lib/sync/restoreState'
```

Note the `RestoreStage` union in `restoreState.ts` includes `'idle'`,
but `RestoreScreen` should NOT special-case an `'idle'` stage. Leave
the screen's `RestoreStage` prop type as-is (re-imported from
`@/lib/sync/restoreState`); the screen still expects
`'connecting' | 'downloading' | 'finalizing' | 'failed'` operationally
because the orchestrator never reaches the screen with `'idle'`. If a
future task feeds `'idle'` to the orchestrator, add a dedicated
`<RestoreIdle />` render path in `RestoreScreen` and update the union
in `restoreState.ts` accordingly — Phase 3 does not.

The rest of `RestoreScreen.tsx` is unchanged.

**Step 2:** Add a `useRestore()` hook in
`domains/settings/hooks/useRestore.ts`:

```typescript
import { useState, useEffect, useCallback, useRef } from 'react'
import { useAuthState } from '@/lib/auth'
import {
  getRestoreState,
  markRestoreDone,
  markRestoreFailed,
  markRestorePending,
  needsRestore,
  type RestoreStage,
} from '@/lib/sync/restoreState'
import { getSyncEngine } from '@/lib/sync/SyncEngine'

export interface RestoreController {
  status: 'idle' | 'pending' | 'done' | 'failed'
  stage: RestoreStage | null
  /** Manually re-trigger the restore (used by the Retry button). */
  retry: () => void
}

async function runRestore(setStage: (s: RestoreStage) => void): Promise<void> {
  try {
    await markRestorePending()
    setStage('connecting')
    const engine = getSyncEngine()
    if (!engine) {
      // No engine yet — fail gracefully and let the user retry.
      await markRestoreFailed()
      setStage('failed')
      return
    }
    setStage('downloading')
    await engine.pullAll(setStage)
    await markRestoreDone()
    setStage('finalizing')
    // Tiny delay so the UI shows "almost done" briefly.
    await new Promise(r => setTimeout(r, 250))
  } catch {
    await markRestoreFailed()
    setStage('failed')
  }
}

export function useRestore(): RestoreController {
  const { isLoaded, isAuthenticated } = useAuthState()
  const [status, setStatus] = useState<'idle' | 'pending' | 'done' | 'failed'>('idle')
  const [stage, setStage] = useState<RestoreStage | null>(null)
  const triggeredRef = useRef(false)

  // Initial detection
  useEffect(() => {
    if (!isLoaded || !isAuthenticated) return
    if (triggeredRef.current) return
    void (async () => {
      const current = await getRestoreState()
      const required = await needsRestore()
      if (!required) {
        setStatus('done')
        return
      }
      triggeredRef.current = true
      setStatus('pending')
      await runRestore(setStage)
      setStatus('done')
    })()
  }, [isLoaded, isAuthenticated])

  const retry = useCallback(() => {
    triggeredRef.current = false
    setStatus('pending')
    void runRestore(setStage)
      .then(() => setStatus('done'))
      .catch(() => {
        /* runRestore already wrote 'failed' */
      })
  }, [])

  return { status, stage, retry }
}
```

**Step 3:** Add a barrel entry:

```typescript
// domains/settings/hooks/index.ts (create if missing)
export { useRestore } from './useRestore'
export { useSyncStatus } from './useSyncStatus'
export type { RestoreController } from './useRestore'
```

**Step 4:** Update `components/layout/AppShell.tsx` to render
`RestoreScreen` when the gate is open. Insert after `<View className="flex-1">`
and before `<StackNavigator ... />`:

```tsx
const { status: restoreStatus, stage: restoreStage, retry: restoreRetry } = useRestore()

if (isAuthenticated && restoreStatus !== 'done') {
  return (
    <View className="flex-1" style={{ backgroundColor: themeDef.colors.background }}>
      {useWallpaper && <WallpaperBackground />}
      <RestoreScreen
        stage={restoreStage ?? 'connecting'}
        {...(restoreStatus === 'failed' && restoreRetry
          ? { onRetry: restoreRetry }
          : {})}
      />
    </View>
  )
}
```

Then add the imports:

```typescript
import { useRestore } from '@/domains/settings/hooks/useRestore'
import { RestoreScreen } from '@/domains/settings/components/RestoreScreen'
```

Keep the rest of AppShell unchanged. The `useTheme()` call is already
present.

**Step 5:** Typecheck + lint:

```bash
npx tsc --noEmit
npm run lint
npm run check-domains
```

**Step 6:** Manual smoke test:

1. Clear SQLite: delete `expo-sqlite` storage on device/simulator.
2. Sign in.
3. Expect: connect → download → finalize → main UI.
4. Manually mark `sync_meta.restoreState = 'failed'` in SQLite, reload.
5. Expect: RestoreScreen with "Restore failed" + Retry button. Press
   Retry → restore runs.

**Step 7:** Commit:

```bash
git add lib/sync/SyncEngine.ts \
        lib/sync/restoreState.ts \
        domains/settings/hooks/useRestore.ts \
        domains/settings/hooks/index.ts \
        domains/settings/components/RestoreScreen.tsx \
        components/layout/AppShell.tsx
git commit -m "phase 3: task-11 — orchestrator useRestore + RestoreStage lifted to restoreState"
```

## Files to create
- `domains/settings/hooks/useRestore.ts`
- `domains/settings/hooks/index.ts` (if absent)

## Files to modify
- `lib/sync/SyncEngine.ts` — public `pullAll(onStage?)` method
- `lib/sync/restoreState.ts` — single-source `RestoreStage` type
- `domains/settings/components/RestoreScreen.tsx` — import
  `RestoreStage` from `@/lib/sync/restoreState` (drop local definition)
- `components/layout/AppShell.tsx` — gate normal UI behind restore

## Acceptance criteria
- `RestoreStage` is defined exactly once, in `lib/sync/restoreState.ts`
- `RestoreScreen` does NOT have a local `RestoreStage` declaration —
  it imports from `@/lib/sync/restoreState`
- On a fresh install with a signed-in user, the main UI is blocked
  until the full pull completes
- After `markRestoreDone` is written to `sync_meta`, the gate closes
  and the normal app mounts
- After `markRestoreFailed`, the Retry button appears and a press
  re-runs the pull
- Normal sync (foreground tick, write-then-push) does NOT re-enter
  the restore flow
- `npx tsc --noEmit` passes
- `npm run lint` and `npm run check-domains` pass

## Notes for agent
- The `RestoreStage` type lives in `lib/sync/restoreState.ts` (single
  source of truth). `RestoreScreen`, `useRestore`, and `SyncEngine`
  all import it from there. Do not redefine the union elsewhere.
- `RestoreScreen`'s `stage` prop type is the same imported
  `RestoreStage`. If the screen encounters an unexpected value (e.g.
  `'idle'`), it should fall through to the `failed` fallback or
  render nothing — do not crash.
- `pullAll` resets `lastPulledAt` to `'0'` then calls `pull()`. The
  pull's own incremental `lastPulledAt` updates inside `pull()` correctly
  advance this token back to the actual timestamp — no manual cleanup
  needed.
- Do NOT add a `pushAll` or full push. The new-device device has nothing
  to push.

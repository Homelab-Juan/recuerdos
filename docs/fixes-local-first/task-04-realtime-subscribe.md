# Task 04 — Implement real-time sync subscription in `ConvexSyncProvider`

**Spec section:** Local-First Architecture Spec §6.2  
**Files modified:** `lib/sync/providers/ConvexSyncProvider.ts`, `lib/sync/SyncEngine.ts`  
**Files created:** none  
**Done when:** Remote changes are pushed to the client in near real-time without relying solely on the polling interval.

## Problem

`ConvexSyncProvider.subscribe` is currently a no-op:

```ts
subscribe(_callback: (changes: SyncChange[]) => void): () => void {
  return () => {}
}
```

This means the only way the client learns about remote changes is the 30-second polling loop. The spec envisioned a Convex subscription for real-time updates.

## Invariants

- Real-time updates must not duplicate work done by the polling loop.
- The subscription must be cleaned up when the sync engine stops.
- The subscription must not cause infinite sync loops.

## Steps

### Step 1 — Choose a Convex subscription mechanism

Options:

1. **Convex `onUpdate` on a query that watches all synced tables.** This is reactive but expensive (it re-executes on every write to any watched table).
2. **Convex `action` with a long-poll or server-sent events.** Not natively supported by Convex.
3. **Use Convex's built-in WebSocket and call `sync()` on connection state changes.** Simplest: when the WebSocket reconnects, trigger a sync.

Recommended approach for Phase 3/Fixes: option 3. On `connectionState` change to `connected`, trigger a sync. This is cheap and covers the common case of the app coming back online.

### Step 2 — Implement `subscribe` using connection state

In `ConvexSyncProvider.ts`:

```ts
import { convexClient } from '@/lib/convex/client'

subscribe(callback: () => void): () => void {
  const unsubscribe = convexClient.onConnectionStateChange((state) => {
    if (state === 'connected') {
      callback()
    }
  })
  return unsubscribe
}
```

Note: the `SyncProvider.subscribe` signature may need to change from `(changes: SyncChange[]) => void` to `() => void` if we only signal "sync now".

### Step 3 — Update `SyncEngine` to use the subscription

In `SyncEngine.start`:

```ts
this.provider.subscribe(() => {
  if (this.provider.isOnline()) {
    this.sync()
  }
})
```

### Step 4 — Update `SyncProvider.ts` interface

Change:

```ts
subscribe(callback: (changes: SyncChange[]) => void): () => void
```

to:

```ts
subscribe(callback: () => void): () => void
```

Update all implementations (only `ConvexSyncProvider` currently).

## Acceptance criteria

1. `ConvexSyncProvider.subscribe` is no longer a no-op.
2. `SyncEngine` subscribes to provider events and triggers sync.
3. `npx tsc --noEmit` passes.
4. Existing sync tests still pass.

## Notes for agent

- `convexClient.onConnectionStateChange` may not exist in the installed Convex SDK version. If not, use `convexClient.connectionState()` polling or a WebSocket event listener.
- If changing the `SyncProvider` interface is too invasive, keep the old signature and ignore the `changes` argument inside `ConvexSyncProvider.subscribe`.
- This task is lower priority than data-integrity fixes; it can be deferred if time is short.

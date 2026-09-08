## Task 12 — Create ConvexSyncProvider + SyncEngine

**Spec section:** 6.2, 6.3
**Files created:** `lib/sync/providers/ConvexSyncProvider.ts`, `lib/sync/SyncEngine.ts`
**Files modified:** none
**Done when:** TypeScript passes. SyncEngine.start/stop compiles.
**Depends on:** Task 07, Task 11

### Prompt

Create the sync engine implementation.

**`lib/sync/providers/ConvexSyncProvider.ts`**

Implementation of `SyncProvider` interface. Uses `convexClient` from `@/lib/convex/client` directly (import the singleton).

```typescript
import { convexClient } from '@/lib/convex/client'
import { api } from '@/convex/_generated/api'
import type { SyncProvider, SyncChange, RemoteRecord } from '../SyncProvider'

export class ConvexSyncProvider implements SyncProvider {
  async push(changes: SyncChange[]): Promise<{ accepted: string[]; rejected: string[] }> {
    const result = await convexClient.mutation(api.sync.applyChanges, { changes })
    return result
  }

  async pull(since: number): Promise<RemoteRecord[]> {
    const result = await convexClient.query(api.sync.getChangesSince, { since })
    return result as RemoteRecord[]
  }

  subscribe(callback: (records: RemoteRecord[]) => void): () => void {
    // Phase 1: polling-based. Convex's onUpdate subscription API
    // is not stable across versions. Use a simple interval approach
    // (the SyncEngine already polls via start(intervalMs)).
    // Return a no-op unsubscribe.
    return () => {}
  }

  authenticate(): Promise<void> {
    // Handled by ConvexAuthProvider
    return Promise.resolve()
  }

  isOnline(): boolean {
    return convexClient.connectionState().isWebSocketConnected
  }
}
```

**`lib/sync/SyncEngine.ts`**

As specified in spec section 6.3. Key constants and methods:

```typescript
const BATCH_SIZE = 50
const RETRY_LIMIT = 3
const RETRY_BACKOFF_MS = [1000, 5000, 30000]
```

- `start(intervalMs)` — starts `setInterval`, immediately syncs if online, subscribes to realtime
- `stop()` — clears interval
- `sync()` — calls push then pull (only if not already syncing and online)
- `push()` — reads pending from `syncQueue`, calls `provider.push()`, updates statuses (accepted → 'synced', rejected → retry or 'conflict')
- `pull()` — reads `lastPulledAt` from `syncMeta`, calls `provider.pull(since)`, applies records via `applyPulledRecords`, updates `lastPulledAt`
- `applyPulledRecords(records)` — for each record: extract `convexId` from `recordId`, check if a local row with this `convexId` exists. If yes, skip or update. If no, insert with generated UUID + `convexId` mapping.

Dependencies: `syncQueue`, `syncMeta` from `@/lib/db/schema`, `getDb` from `@/lib/db/driver`, `generateId` from `./idGenerator`, `eq`, `inArray` from `drizzle-orm`.

## Task 07 — Create sync infrastructure files

**Spec section:** 6.4, 6.5, 6.1
**Files created:** `lib/sync/idGenerator.ts`, `lib/sync/queue.ts`, `lib/sync/SyncProvider.ts`, `lib/sync/index.ts`
**Files modified:** none
**Done when:** TypeScript passes. `generateId()` returns UUIDs. `enqueueWrite` compiles. `SyncProvider` interface is defined.
**Depends on:** Task 01, Task 04

### Prompt

Create three files under `lib/sync/`.

**`lib/sync/idGenerator.ts`**

```typescript
import 'react-native-get-random-values'
import { v4 as uuidv4 } from 'uuid'

export function generateId(): string {
  return uuidv4()
}
```

**`lib/sync/queue.ts`**

As specified in spec section 6.4. Import `syncQueue`, `syncMeta` from `@/lib/db/schema`, `getDb` from `@/lib/db/driver`, `generateId` from `./idGenerator`. Export `enqueueWrite` (takes `{ operation, tableName, recordId, payload }`) and `getClientId` (private helper, cached in `syncMeta`).

```typescript
import { syncQueue, syncMeta } from '@/lib/db/schema'
import { getDb } from '@/lib/db/driver'
import { generateId } from './idGenerator'
import { eq } from 'drizzle-orm'

interface EnqueueOptions {
  operation: 'insert' | 'update' | 'delete'
  tableName: string
  recordId: string
  payload: Record<string, unknown>
}

export async function enqueueWrite(opts: EnqueueOptions): Promise<void> {
  const db = await getDb()
  const clientId = await getClientId()

  await db.insert(syncQueue).values({
    id: generateId(),
    clientId,
    operation: opts.operation,
    tableName: opts.tableName,
    recordId: opts.recordId,
    payload: opts.payload,
    clientTimestamp: Date.now(),
    status: 'pending',
    retryCount: 0,
    createdAt: Date.now(),
  })
}

async function getClientId(): Promise<string> {
  const db = await getDb()
  const existing = await db.select()
    .from(syncMeta)
    .where(eq(syncMeta.key, 'clientId'))
    .get()

  if (existing) return existing.value

  const id = generateId()
  await db.insert(syncMeta).values({ key: 'clientId', value: id })
  return id
}
```

**`lib/sync/SyncProvider.ts`**

As specified in spec section 6.1. Export interfaces:

- `SyncChange` — `{ tableName, recordId, operation, payload, clientId, clientTimestamp }`
- `SyncResult` — `{ pushed, pulled, conflicts }`
- `RemoteRecord` — `{ tableName, recordId, convexId, payload, serverTimestamp }`
- `SyncProvider` — interface with `push`, `pull`, `subscribe`, `authenticate`, `isOnline`

**`lib/sync/index.ts`**

```typescript
export { generateId } from './idGenerator'
export { enqueueWrite } from './queue'
export type { SyncChange, SyncResult, RemoteRecord, SyncProvider } from './SyncProvider'
```

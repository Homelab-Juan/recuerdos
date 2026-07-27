## Task 13 — Wire SyncEngine in layout + initial sync

**Spec section:** 10.13, 10.14
**Files created:** `lib/sync/useSyncEngine.ts`, `lib/db/migrate.ts`
**Files modified:** `app/_layout.tsx`
**Done when:** App boots. SyncEngine starts on mount. On first launch with auth, initial sync pulls data.
**Depends on:** Task 05, Task 06, Task 12

### Prompt

Wire the SyncEngine into the app lifecycle and add database initialization.

**Step 1: Create `lib/db/migrate.ts`**

Use `useMigrations` from `drizzle-orm/expo-sqlite` (the official Expo pattern for running Drizzle migrations). Read the generated migration SQL and bundle it:

```typescript
import { useMigrations } from 'drizzle-orm/expo-sqlite'
import * as ExpoSQLite from 'expo-sqlite'
import { drizzle } from 'drizzle-orm/expo-sqlite'
import * as schema from './schema'

let dbInitialized = false

export async function initializeDatabase(): Promise<void> {
  if (dbInitialized) return

  const sqlite = ExpoSQLite.openDatabaseSync('bitacora.db')
  sqlite.execSync('PRAGMA journal_mode = WAL;')

  const db = drizzle(sqlite, { schema })
  
  // For Phase 1, run CREATE TABLE IF NOT EXISTS directly.
  // The drizzle-orm/expo-sqlite useMigrations pattern requires
  // importing migration files as assets, which is complex.
  // Instead, create tables directly from the schema:
  await db.run(
    `CREATE TABLE IF NOT EXISTS finance_accounts (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      name TEXT NOT NULL,
      type TEXT NOT NULL,
      currency TEXT NOT NULL,
      initial_balance REAL NOT NULL,
      current_balance REAL NOT NULL,
      is_deleted INTEGER NOT NULL DEFAULT 0,
      parent_account_id TEXT,
      credit_limit REAL,
      payment_day INTEGER,
      reset_day INTEGER,
      installment_months INTEGER,
      interest_rate REAL,
      closing_time TEXT,
      timezone TEXT,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      synced_at INTEGER,
      convex_id TEXT
    )`
  )
  // ... similar CREATE TABLE IF NOT EXISTS for all other tables
  
  dbInitialized = true
}
```

For the full SQL, read the migration file generated in Task 06 from `lib/db/migrations/` and convert each `CREATE TABLE` to `CREATE TABLE IF NOT EXISTS`.

**Step 2: Create `lib/sync/useSyncEngine.ts`**

```typescript
import { useEffect, useRef } from 'react'
import { SyncEngine } from './SyncEngine'
import { ConvexSyncProvider } from './providers/ConvexSyncProvider'
import { convexClient } from '@/lib/convex/client'
import { useCurrentUserId } from '@/lib/auth/useCurrentUserId'

export function useSyncEngine() {
  const userId = useCurrentUserId()
  const engineRef = useRef<SyncEngine | null>(null)

  useEffect(() => {
    if (!userId) return

    const provider = new ConvexSyncProvider(convexClient)
    const engine = new SyncEngine(provider)
    engineRef.current = engine
    engine.start(30_000)

    return () => {
      engine.stop()
      engineRef.current = null
    }
  }, [userId])
}
```

**Step 3: Update `app/_layout.tsx`**

Add the `useSyncEngine()` hook and `initializeDatabase()` call inside `RootLayout`. Import both:

```typescript
import { useEffect } from 'react'
import { initializeDatabase } from '@/lib/db/migrate'
import { useSyncEngine } from '@/lib/sync/useSyncEngine'
```

Inside `RootLayout`, add:

```typescript
useEffect(() => {
  initializeDatabase().catch(err => {
    console.error('[db] initialize failed', err)
  })
}, [])

useSyncEngine()
```

Keep all existing providers and the AppShell unchanged. The sync engine starts in the background after auth is ready.

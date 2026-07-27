## Task 05 — Create DB driver layer

**Spec section:** 3.1
**Files created:** `lib/db/driver.ts`, `lib/db/drivers/expo-sqlite.ts`, `lib/db/drivers/wa-sqlite.ts`
**Files modified:** none
**Done when:** TypeScript passes. Platform dispatcher chooses the right driver.
**Depends on:** Task 04

### Prompt

Create the platform-adapting database driver layer.

**`lib/db/drivers/expo-sqlite.ts`**

```typescript
import * as ExpoSQLite from 'expo-sqlite'
import { drizzle } from 'drizzle-orm/expo-sqlite'
import * as schema from '../schema'

let _db: ReturnType<typeof drizzle> | null = null

export function getExpoSqliteDb() {
  if (!_db) {
    const sqlite = ExpoSQLite.openDatabaseSync('bitacora.db')
    _db = drizzle(sqlite, { schema })
  }
  return _db
}
```

**`lib/db/drivers/wa-sqlite.ts`**

Phase 1 stub — web support is degraded. Just throw a clear error:

```typescript
export async function getWaSqliteDb(): Promise<never> {
  throw new Error('wa-sqlite not available in Phase 1. Web reads still use Convex.')
}
```

**`lib/db/driver.ts`**

```typescript
import { Platform } from 'react-native'

export async function getDb() {
  if (Platform.OS === 'web') {
    const { getWaSqliteDb } = await import('./drivers/wa-sqlite')
    return getWaSqliteDb()
  } else {
    const { getExpoSqliteDb } = await import('./drivers/expo-sqlite')
    return getExpoSqliteDb()
  }
}
```

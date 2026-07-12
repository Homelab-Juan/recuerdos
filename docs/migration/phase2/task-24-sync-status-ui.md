# Task 24 — `useSyncStatus` hook + offline queue UI in settings

## Goal
Create a `useSyncStatus` hook that exposes sync queue state (pending, conflict counts, last synced time) and wire it into the Settings screen to show a simple offline queue indicator.

## Context
- `sync_queue` table in SQLite has `status` column: `'pending'`, `'synced'`, `'conflict'`
- Settings screen is at `domains/settings/SettingsScreen.tsx`
- Use a simple polling approach (every 5s) — no need for an event-driven subscription
- The SyncStatus interface drops `isSyncing` for now. A real-time spinner can be added later if needed. The polling approach (every 5s querying sync_queue) is sufficient for the settings screen.

## Steps

**Step 1:** Create `domains/settings/hooks/useSyncStatus.ts`:

```typescript
import { useState, useEffect, useCallback, useRef } from 'react'
import { getDb } from '@/lib/db/driver'
import { syncQueue } from '@/lib/db/schema'
import { eq } from 'drizzle-orm'

export interface SyncStatus {
  pendingCount: number
  conflictCount: number
  lastSyncedAt: number | null
}

export function useSyncStatus(): SyncStatus {
  const [status, setStatus] = useState<SyncStatus>({
    pendingCount: 0,
    conflictCount: 0,
    lastSyncedAt: null,
  })
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null)

  const refresh = useCallback(async () => {
    try {
      const db = await getDb()
      const pending = await db
        .select()
        .from(syncQueue)
        .where(eq(syncQueue.status, 'pending'))
        .all()
      const conflict = await db
        .select()
        .from(syncQueue)
        .where(eq(syncQueue.status, 'conflict'))
        .all()
      const lastSynced = await db
        .select()
        .from(syncQueue)
        .where(eq(syncQueue.status, 'synced'))
        .orderBy(syncQueue.createdAt, 'desc')
        .limit(1)
        .all()

      setStatus({
        pendingCount: pending.length,
        conflictCount: conflict.length,
        lastSyncedAt: lastSynced.length > 0 ? lastSynced[0].createdAt : null,
      })
    } catch {
      // DB not ready yet — silently ignore
    }
  }, [])

  useEffect(() => {
    refresh()
    timerRef.current = setInterval(refresh, 5000)
    return () => {
      if (timerRef.current) clearInterval(timerRef.current)
    }
  }, [refresh])

  return status
}
```

**Step 2:** Create `domains/settings/components/SyncStatusIndicator.tsx`:

```tsx
import { useSyncStatus } from '../hooks/useSyncStatus'
import { Body, Caption } from '@/shared/ui/components'
import { View } from 'react-native'
import { useTranslation } from 'react-i18next'

export function SyncStatusIndicator() {
  const { pendingCount, conflictCount } = useSyncStatus()
  const { t } = useTranslation()

  if (pendingCount === 0 && conflictCount === 0) return null

  return (
    <View style={{ paddingHorizontal: 16, paddingVertical: 8 }}>
      {pendingCount > 0 && (
        <Body>{pendingCount} {t('sync.pendingWrites')}</Body>
      )}
      {conflictCount > 0 && (
        <Body color="danger">{conflictCount} {t('sync.conflicts')}</Body>
      )}
    </View>
  )
}
```

**Step 3:** Add i18n keys in `i18n/es.ts`:
```typescript
sync: {
  pendingWrites: 'escrituras pendientes',
  conflicts: 'conflictos',
}
```

Add matching keys in `i18n/en.ts`:
```typescript
sync: {
  pendingWrites: 'pending writes',
  conflicts: 'conflicts',
}
```

**Step 4:** Wire into Settings screen — find `domains/settings/SettingsScreen.tsx` (or equivalent) and add `<SyncStatusIndicator />` at the top of the content area.

## Files to create
- `domains/settings/hooks/useSyncStatus.ts`
- `domains/settings/components/SyncStatusIndicator.tsx`

## Files to modify
- `domains/settings/SettingsScreen.tsx` — render SyncStatusIndicator
- `i18n/es.ts` — add sync keys
- `i18n/en.ts` — add sync keys

## Acceptance criteria
- Settings screen shows "3 escrituras pendientes" when there are 3 unsynced writes
- Counter updates every 5 seconds
- No error when sync_queue table doesn't exist yet (graceful handling)
- `npx tsc --noEmit` passes

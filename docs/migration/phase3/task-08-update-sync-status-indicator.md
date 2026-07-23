# Task 08 — Update `SyncStatusIndicator`

## Goal
Render the new `useSyncStatus` fields (`isSyncing`, `queueAge`,
`lastPulledAt`) in the settings screen so the user has actionable
information about sync health.

## Context
The current indicator (`domains/settings/components/SyncStatusIndicator.tsx`)
renders nothing when nothing is pending or in conflict, and renders text
lines for pending and conflicting counts. After Phase 3 Block B, the hook
also reports:

- `isSyncing` — boolean sourced from `SyncEngine`
- `queueAge` — ms since oldest pending; >60 s means "stuck"
- `lastPulledAt` — last successful pull

The indicator becomes the first place a user notices the sync is hung or
that they need to manually pull on a new device.

## Invariants
- The component remains a pure render of `useSyncStatus`. It does not
  call `engine.sync()` or any side-effect function.
- The i18n keys are added to **both** `i18n/es.ts` and `i18n/en.ts`. No
  hardcoded user-facing strings.
- Indicator never blocks interaction with the settings screen — it is
  informational only.

## Steps

**Step 1:** Add i18n keys to `i18n/es.ts` (source of truth). Add inside
the appropriate namespace (do not invent new top-level namespaces):

```typescript
// Inside the existing `sync.*` namespace, add:
'sync.syncingNow': 'Sincronizando…',
'sync.stuckQueue': 'Cola de sincronización estancada (> 60 s)',
'sync.lastPulled': 'Última descarga: {date}',
'sync.neverPulled': 'Aún no se ha descargado nada',
```

**Step 2:** Add matching keys to `i18n/en.ts`:

```typescript
'sync.syncingNow': 'Syncing…',
'sync.stuckQueue': 'Sync queue stuck (> 60 s)',
'sync.lastPulled': 'Last download: {date}',
'sync.neverPulled': 'No data downloaded yet',
```

**Step 3:** Rewrite
`domains/settings/components/SyncStatusIndicator.tsx`:

```tsx
import { useSyncStatus } from '../hooks/useSyncStatus'
import { getSyncEngine } from '@/lib/sync/SyncEngine'
import { Body, Caption } from '@/shared/ui/components'
import { View } from 'react-native'
import { t } from '@/i18n'

const STUCK_THRESHOLD_MS = 60_000

function formatLastPulled(at: number): string {
  // Render as local string. Keep it short: locale's default time + date.
  return new Date(at).toLocaleString()
}

export function SyncStatusIndicator() {
  const { pendingCount, conflictCount, queueAge, lastPulledAt } = useSyncStatus()
  const isSyncing = getSyncEngine()?.isSyncing ?? false

  // Nothing to show.
  if (
    !isSyncing &&
    pendingCount === 0 &&
    conflictCount === 0 &&
    queueAge === null &&
    lastPulledAt !== null
  ) {
    return null
  }

  return (
    <View style={{ paddingHorizontal: 16, paddingVertical: 8, gap: 4 }}>
      {isSyncing && <Body>{t('sync.syncingNow')}</Body>}

      {pendingCount > 0 && (
        <Body>
          {pendingCount} {t('sync.pendingWrites')}
        </Body>
      )}

      {queueAge !== null && queueAge > STUCK_THRESHOLD_MS && (
        <Body color="warning">{t('sync.stuckQueue')}</Body>
      )}

      {conflictCount > 0 && (
        <Body color="danger">
          {conflictCount} {t('sync.conflicts')}
        </Body>
      )}

      {lastPulledAt === null ? (
        <Caption color="subtext">{t('sync.neverPulled')}</Caption>
      ) : (
        <Caption color="subtext">
          {t('sync.lastPulled', { date: formatLastPulled(lastPulledAt) })}
        </Caption>
      )}
    </View>
  )
}
```

Notes:
- `Body` does not currently accept `color="warning"` — verify the shared
  tone palette and add the variant in `shared/ui/components/Body.tsx` if
  missing. If adding is out of scope for this task, fall back to
  `color="subtext"` and add a TODO.
- `t('sync.lastPulled', { date: ... })` uses the i18n placeholder
  convention. If the project uses a different placeholder style (e.g.
  `{date}` vs `%s`), match the existing helpers — read `i18n/index.ts`
  and the existing `t()` usages to confirm the syntax.

**Step 4:** If a `Body` `color="warning"` variant does not exist, extend
the shared component. This is a small additive change. Open
`shared/ui/components/Body.tsx` (or wherever `Body` is defined) and add
the warning tone. If the project instead uses `style={{ color: … }}`
overrides, use:

```tsx
<Body style={{ color: '...' }}>{t('sync.stuckQueue')}</Body>
```

Use the theme's warning color from `useTheme()` for consistency:

```tsx
const { colors } = useTheme()
...
<Body style={{ color: colors.warning }}>{t('sync.stuckQueue')}</Body>
```

But this requires `useTheme` inside a tiny inline rewrite — keep the
import-only change if the shared component already supports it.

**Step 5:** Typecheck:

```bash
npx tsc --noEmit
```

**Step 6:** Render-test the indicator on the settings screen. Boot the
app, sign in, navigate to `/settings/user`, verify:

- "Syncing…" appears briefly on first mount
- After sync completes, "Last download: …" appears
- With a pending queue (manually insert a row), the pending count shows

**Step 7:** Commit:

```bash
git add i18n/es.ts i18n/en.ts domains/settings/components/SyncStatusIndicator.tsx \
        shared/ui/components/Body.tsx 2>/dev/null || true
git commit -m "phase 3: task-08 — SyncStatusIndicator renders isSyncing/queueAge/lastPulledAt"
```

(The `|| true` on `Body.tsx` is because that file may have been a no-op
edit. Don't fail the commit if the shared component already has the
required variant.)

## Files to create
None.

## Files to modify
- `i18n/es.ts` — add four `sync.*` keys
- `i18n/en.ts` — add matching four
- `domains/settings/components/SyncStatusIndicator.tsx` — render new fields
- `shared/ui/components/Body.tsx` (only if a warning color is missing —
  conditional, see Step 4)

## Acceptance criteria
- The indicator renders "Syncing…" while `getSyncEngine()?.isSyncing === true`
- "Stuck queue" appears when `queueAge > 60_000`
- "No data downloaded yet" appears when `lastPulledAt === null` (the
  first launch state)
- "Last download: …" appears after the first successful pull
- Pending and conflict counts render exactly as before
- `npx tsc --noEmit` passes
- All four i18n keys present in both `es.ts` and `en.ts`

## Notes for agent
- The `colors.warning` token may already exist in the theme. Check
  `shared/ui/theme/themes.ts` first; if absent, ask the user before
  extending the design system.
- `getSyncEngine()` may return `null` during very early mounts (before
  `useSyncEngine` has run). The `?? false` default keeps SSR-friendly
  null-safety.
- Do NOT add a "Retry" button to this indicator. Sync retry is owned by
  the engine; the user can leave and return to foreground the app to
  trigger `AppState === 'active'`.

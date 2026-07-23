# Task 10 — `RestoreScreen` UI

## Goal
A blocking full-screen "Restoring" UI shown to the user on first launch
(or after retry from a failed restore). Renders an indeterminate progress
indicator, current step ("Connecting…", "Downloading data…"), and a Retry
button when the restore has failed.

## Context
- The screen is rendered by the AppShell at task 11 when
  `useRestore().status === 'pending' | 'failed'` and
  `useAuthState().isAuthenticated === true`.
- It does NOT call `engine.sync()` itself; instead it invokes a
  `useRestore()` hook that owns the lifecycle (added in Task 11).
- It must be internationalized via `t('sync.restore.*')`. All key strings
  added to both `i18n/es.ts` and `i18n/en.ts`.

## Invariants
- This component is purely presentational. No side effects, no
  `useEffect(…, [])` that kicks off work — the orchestrator hook from
  Task 11 owns the lifecycle.
- If `isLoaded` is false (auth not yet resolved), show the existing
  loading spinner, NOT the RestoreScreen — auth still has priority.
- The screen never lets the user navigate. It does not mount the bottom
  nav.

## Steps

**Step 1:** Add i18n keys to `i18n/es.ts`:

```typescript
// Add under the `sync.*` namespace:
'sync.restore.title': 'Restaurando tus datos',
'sync.restore.connecting': 'Conectando con el servidor…',
'sync.restore.downloading': 'Descargando tus datos…',
'sync.restore.finalizing': 'Casi listo…',
'sync.restore.failed': 'No se pudo restaurar',
'sync.restore.retry': 'Reintentar',
```

**Step 2:** Add matching keys to `i18n/en.ts`:

```typescript
'sync.restore.title': 'Restoring your data',
'sync.restore.connecting': 'Connecting to server…',
'sync.restore.downloading': 'Downloading your data…',
'sync.restore.finalizing': 'Almost done…',
'sync.restore.failed': 'Restore failed',
'sync.restore.retry': 'Retry',
```

**Step 3:** Create
`domains/settings/components/RestoreScreen.tsx`. (Even though it lives in
`domains/settings/components/` it is reused in AppShell; keep it small
and theme-aware.)

```tsx
import { Body, Button, TitleL } from '@/shared/ui/components'
import { Screen } from '@/shared/ui/layout'
import { ActivityIndicator, View } from 'react-native'
import { t } from '@/i18n'

export type RestoreStage = 'connecting' | 'downloading' | 'finalizing' | 'failed'

export interface RestoreScreenProps {
  /** Current stage shown to the user. */
  stage: RestoreStage
  /** Optional: total bytes pulled so far (for a percent indicator in a future iteration). */
  pulledCount?: number
  /** Called when user presses Retry. Only relevant when `stage === 'failed'`. */
  onRetry?: () => void
}

export function RestoreScreen({ stage, onRetry }: RestoreScreenProps) {
  return (
    <Screen padded={false}>
      <View
        style={{
          flex: 1,
          alignItems: 'center',
          justifyContent: 'center',
          paddingHorizontal: 24,
          gap: 16,
        }}
      >
        <TitleL align="center">{t('sync.restore.title')}</TitleL>

        {stage !== 'failed' && <ActivityIndicator />}

        {stage === 'connecting' && (
          <Body color="subtext">{t('sync.restore.connecting')}</Body>
        )}
        {stage === 'downloading' && (
          <Body color="subtext">{t('sync.restore.downloading')}</Body>
        )}
        {stage === 'finalizing' && (
          <Body color="subtext">{t('sync.restore.finalizing')}</Body>
        )}
        {stage === 'failed' && (
          <>
            <Body color="danger" align="center">
              {t('sync.restore.failed')}
            </Body>
            {onRetry && (
              <Button
                label={t('sync.restore.retry')}
                variant="primary"
                onPress={onRetry}
              />
            )}
          </>
        )}
      </View>
    </Screen>
  )
}
```

Use the project's existing `Screen` props. Adjust `padded`, `scrollable`,
`bottomOffset` per the Shared UI Patterns section of AGENTS.md.

Verify `Body` supports `align="center"` and `color="danger"`. If not,
substitute the project's existing props:

- For centered text, wrap in `<View style={{ alignItems: 'center' }}>`.
- For danger tone, use `color="subtext"` plus a TODO to revisit, OR
  fall back to inline `style={{ color: colors.danger }}` after
  `const { colors } = useTheme()`.

**Step 4:** Verify TypeScript:

```bash
npx tsc --noEmit
```

**Step 5:** Manually preview. Boot the app on a freshly cleared DB (or
clear `sync_meta` directly), sign in, navigate to `/`. The RestoreScreen
appears. After the first pull completes, the screen unmounts and the
normal app appears.

If a manual preview is not feasible in your environment, write a
contract test:

```typescript
// domains/settings/components/RestoreScreen.test.ts
import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

describe('RestoreScreen', () => {
  const src = readFileSync(
    'domains/settings/components/RestoreScreen.tsx',
    'utf-8',
  )
  it('renders all four stages', () => {
    expect(src).toMatch(/connecting/)
    expect(src).toMatch(/downloading/)
    expect(src).toMatch(/finalizing/)
    expect(src).toMatch(/failed/)
  })
  it('renders the retry button only when stage is failed', () => {
    expect(src).toMatch(/onRetry/)
    expect(src).toMatch(/sync\.restore\.retry/)
  })
})
```

**Step 6:** Commit:

```bash
git add i18n/es.ts i18n/en.ts \
        domains/settings/components/RestoreScreen.tsx \
        domains/settings/components/RestoreScreen.test.ts
git commit -m "phase 3: task-10 — RestoreScreen UI (connecting/downloading/finalizing/failed)"
```

## Files to create
- `domains/settings/components/RestoreScreen.tsx`
- `domains/settings/components/RestoreScreen.test.ts` (contract test)

## Files to modify
- `i18n/es.ts` — six `sync.restore.*` keys
- `i18n/en.ts` — six matching keys

## Acceptance criteria
- `RestoreScreen` renders four stages: connecting, downloading, finalizing,
  failed
- The Retry button shows ONLY on `stage === 'failed'`
- All six i18n keys exist in both `i18n/es.ts` and `i18n/en.ts`
- `npx tsc --noEmit` passes
- The contract test passes

## Notes for agent
- This component is presentational. The actual orchestration (calling
  `engine.sync()`, transitioning stages, marking `restoreState`) is owned
  by the `useRestore()` hook created in Task 11.
- If `Stage` is fine-grained beyond `connecting|downloading|finalizing`,
  leave room — the orchestrator may want a `'idle'` stage during
  preflight. Don't introduce it now; just keep the union open to extension
  via `RestoreStage` re-export.

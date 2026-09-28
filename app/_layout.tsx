import { useEffect, useRef } from 'react';
import { AppShell } from '@/components/layout/AppShell';
import { convexClient } from '@/lib/convex/client';
import { secureStorage } from '@/lib/kvStore';
import { AuthRootProvider } from '@/lib/auth';
import { useSyncEngine } from '@/lib/sync/useSyncEngine';
import { ThemeProvider } from '@/shared/ui/theme';
import { ConfirmDialogProvider } from '@/shared/ui/components/sheets/ConfirmDialogProvider';
import { Platform } from 'react-native';
import { LogBox } from 'react-native-web';
import { registerWebProvider } from '@/lib/ai/v2/providers';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { KeyboardProvider } from 'react-native-keyboard-controller';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { markPerformanceOnce, measurePerformanceOnce } from '@/lib/performance/diagnostics';
import { markFirstFrame, startLocalBootstrap } from '@/lib/startup/startupCoordinator';
import { useCurrentUserId } from '@/lib/auth';

// Start SQLite setup as soon as the module is evaluated, instead of waiting
// for the first React effect. It is intentionally not awaited by rendering:
// repositories can render their empty/stale state and refresh when ready.
void startLocalBootstrap().catch(err => {
  console.error('[db] initialize failed', err)
})

// Belt-and-braces against overlapping seed runs in one page session (a
// remount/userId-flicker double-schedule used to pass two find-by-name checks
// before either seed inserted — audit findings #3/#4). The seeds themselves
// also serialize concurrent calls and heal duplicates, so a repeat run stays a
// no-op; this just avoids scheduling one pointlessly.
// Module-level on purpose: a full page reload resets it, so revisiting the
// URL still re-seeds intentionally.
let seedStartedFor: string | null = null

// React Native Web's LogBox toast. It mounts into the DOM for *any* console
// warning and it is not accessible: axe reports `button-name` (critical) on its
// dismiss control and `nested-interactive` (serious) on the toast itself, which
// fails the WCAG AA floor on every gated route. The warnings it would show are
// already in the browser console, which is where they are read, so removing the
// overlay loses no signal.
//
// The list is deliberately narrow and every entry is a known, accepted
// condition — not a blanket ignoreAllLogs, so a NEW warning still surfaces.
// `dev` only; production ships no LogBox.
if (__DEV__ && Platform.OS === 'web') {
  LogBox.ignoreLogs([
    'Require cycle:',
    'useNativeDriver` is not supported',
    'props.pointerEvents is deprecated',
    '"shadow*" style props are deprecated',
  ])
}

// Register web local inference (wllama) at app start, web only. The factory
// returns null until a model is downloaded, so the assistant degrades to the
// deterministic planner until then — no broken promise ships.
if (Platform.OS === 'web') {
  void import('@/lib/ai/v2/providers/web')
    .then(({ createWllamaProviderFactory }) => createWllamaProviderFactory())
    .then((factory) => {
      registerWebProvider('wllama', factory);
    })
    .catch((err) => console.warn('[wllama] registration failed:', err))
}

function AppContent() {
  useSyncEngine()
  const userId = useCurrentUserId()

  useEffect(() => {
    if (!__DEV__ || typeof window === 'undefined' || !userId) return
    const params = new URLSearchParams(window.location.search)
    const seed = params.get('seed')
    if (seed !== 'phase-c' && seed !== 'dev-account' && seed !== 'realistic' && seed !== 'clear') return
    // `?seed=clear` is a DELETE. It stays OFF unless the caller also passes
    // `?confirm=1` — two opt-ins, because the blast radius is real data. A bare
    // `?seed=clear` only says so, so nobody deletes by muscle memory.
    const clearing = seed === 'clear' && params.get('confirm') === '1'
    if (seed === 'clear' && !clearing) {
      console.info('[seed-clear] skipped: re-run with ?seed=clear&confirm=1 to delete the generated rows')
      return
    }
    // Restore can still apply remote rows after identity becomes available.
    // Seed after that pass so the fixture is the final local state in this
    // deliberate dev-only verification session.
    const timer = setTimeout(() => {
      const runKey = `${seed}:${userId}`
      if (seedStartedFor === runKey) return
      seedStartedFor = runKey
      if (clearing) {
        void import('@/scripts/generate-realistic-data')
          .then(({ clearRealisticData }) => clearRealisticData(userId, { confirm: true }))
          .catch((error) => console.error('[seed-clear] failed', error))
        return
      }
      if (seed === 'phase-c') {
        void import('@/scripts/seed-phase-c-dev-data')
          .then(({ seedPhaseCData }) => seedPhaseCData(userId))
          .catch((error) => console.error('[seed-phase-c] failed', error))
      } else if (seed === 'realistic') {
        void import('@/scripts/generate-realistic-data')
          .then(({ generateRealisticData }) => generateRealisticData(userId))
          .catch((error) => console.error('[seed-realistic] failed', error))
      } else {
        void import('@/scripts/seed-dev-account-data')
          .then(({ seedDevAccount }) => seedDevAccount(userId))
          .catch((error) => console.error('[seed-dev-account] failed', error))
      }
    }, 3000)
    return () => clearTimeout(timer)
  }, [userId])

  return <AppShell />
}

export default function RootLayout() {
  const startupMarked = useRef(false)
  const firstFrameMarked = useRef(false)
  useEffect(() => {
    if (!startupMarked.current) { startupMarked.current = true; markPerformanceOnce('startup.root-mounted') }
    requestAnimationFrame(() => {
      if (!firstFrameMarked.current) { firstFrameMarked.current = true; markFirstFrame() }
      measurePerformanceOnce('startup.db-to-first-frame', 'startup.db-ready', 'startup.first-frame')
    })
  }, [])

  return (
    <SafeAreaProvider>
      <GestureHandlerRootView style={{ flex: 1 }}>
        <KeyboardProvider>
          <AuthRootProvider client={convexClient} storage={secureStorage}>
            <ThemeProvider>
              <ConfirmDialogProvider>
                <AppContent />
              </ConfirmDialogProvider>
            </ThemeProvider>
          </AuthRootProvider>
        </KeyboardProvider>
      </GestureHandlerRootView>
    </SafeAreaProvider>
  );
}

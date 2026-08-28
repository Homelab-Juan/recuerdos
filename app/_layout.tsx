import { useEffect, useRef } from 'react';
import { AppShell } from '@/components/layout/AppShell';
import { convexClient } from '@/lib/convex/client';
import { initializeDatabase } from '@/lib/db/migrate';
import { secureStorage } from '@/lib/kvStore';
import { AuthRootProvider } from '@/lib/auth';
import { useSyncEngine } from '@/lib/sync/useSyncEngine';
import { ThemeProvider } from '@/shared/ui/theme';
import { ConfirmDialogProvider } from '@/shared/ui/components/sheets/ConfirmDialogProvider';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { KeyboardProvider } from 'react-native-keyboard-controller';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { markPerformanceOnce } from '@/lib/performance/diagnostics';

function AppContent() {
  useSyncEngine()

  return <AppShell />
}

export default function RootLayout() {
  const startupMarked = useRef(false)
  const firstFrameMarked = useRef(false)
  useEffect(() => {
    if (!startupMarked.current) { startupMarked.current = true; markPerformanceOnce('startup.root-mounted') }
    requestAnimationFrame(() => {
      if (!firstFrameMarked.current) { firstFrameMarked.current = true; markPerformanceOnce('startup.first-frame') }
    })
    initializeDatabase().catch(err => {
      console.error('[db] initialize failed', err)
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

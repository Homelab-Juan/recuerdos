import { useEffect } from 'react';
import { AppShell } from '@/components/layout/AppShell';
import { convexClient } from '@/lib/convex/client';
import { initializeDatabase } from '@/lib/db/migrate';
import { secureStorage } from '@/lib/mmkv';
import { useSyncEngine } from '@/lib/sync/useSyncEngine';
import { ThemeProvider } from '@/shared/ui/theme';
import { ConvexAuthProvider } from '@convex-dev/auth/react';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { KeyboardProvider } from 'react-native-keyboard-controller';
import { SafeAreaProvider } from 'react-native-safe-area-context';

function AppContent() {
  useSyncEngine()

  return <AppShell />
}

export default function RootLayout() {
  useEffect(() => {
    initializeDatabase().catch(err => {
      console.error('[db] initialize failed', err)
    })
  }, [])

  return (
    <SafeAreaProvider>
      <GestureHandlerRootView style={{ flex: 1 }}>
        <KeyboardProvider>
          <ConvexAuthProvider client={convexClient} storage={secureStorage}>
            <ThemeProvider>
              <AppContent />
            </ThemeProvider>
          </ConvexAuthProvider>
        </KeyboardProvider>
      </GestureHandlerRootView>
    </SafeAreaProvider>
  );
}

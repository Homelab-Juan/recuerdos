import { KeyboardToolbar, KeyboardToolbarProvider } from '@/ui/components/KeyboardToolbar';
import { AppShell } from '@/components/layout/AppShell';
import { convexClient } from '@/lib/convex/client';
import { secureStorage } from '@/lib/mmkv';
import { ThemeProvider } from '@/ui/theme';
import { ConvexAuthProvider } from '@convex-dev/auth/react';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { KeyboardProvider } from 'react-native-keyboard-controller';
import { SafeAreaProvider } from 'react-native-safe-area-context';

export default function RootLayout() {
  return (
    <SafeAreaProvider>
      <GestureHandlerRootView style={{ flex: 1 }}>
        <KeyboardProvider>
          <ConvexAuthProvider client={convexClient} storage={secureStorage}>
            <ThemeProvider>
              <KeyboardToolbarProvider>
                <AppShell />
                <KeyboardToolbar />
              </KeyboardToolbarProvider>
            </ThemeProvider>
          </ConvexAuthProvider>
        </KeyboardProvider>
      </GestureHandlerRootView>
    </SafeAreaProvider>
  );
}

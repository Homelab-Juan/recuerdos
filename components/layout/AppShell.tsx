import {
  HeaderHomeTitle,
  HeaderRightActions,
} from '@/components/layout/Header';
import { GlobalTabBar } from '@/components/layout/GlobalTabBar';
import { useTheme } from '@/shared/ui/theme';
import { themes } from '@/shared/ui/theme/themes';
import { V, VFont } from '@/shared/ui/theme/victorianTokens';
import { WallpaperBackground } from '@/shared/ui/victorian';
import { DefaultTheme, ThemeProvider as NavThemeProvider } from "expo-router/react-navigation";
import { useAuthState } from '@/lib/auth';
import { useRestore } from '@/domains/settings/hooks/useRestore';
import { Stack, usePathname } from 'expo-router';
import { useEffect, useMemo, useRef } from 'react';
import { ActivityIndicator, Pressable, Text, View } from 'react-native';
import { t } from '@/i18n';
import { markPerformanceOnce } from '@/lib/performance/diagnostics';

function GlobalTabNavigation() {
  const pathname = usePathname();
  const { isAuthenticated } = useAuthState();

  if (pathname.startsWith('/auth') || pathname.startsWith('/settings') || pathname.startsWith('/social')) {
    return null;
  }

  if (!isAuthenticated) return null;

  return <GlobalTabBar />;
}

function StackNavigator() {
  const { themeName, colors } = useTheme();
  const isModern = themeName !== 'cupcake';
  const headerTintColor = isModern ? (themes[themeName].colors.onSurface ?? themes[themeName].colors.text) : V.text;
  const headerFont = isModern ? {} : VFont.heading;
  const sharedHeaderOptions = {
    title: t('app.name'),
    headerTitle: HeaderHomeTitle,
    headerRight: HeaderRightActions,
  };

  const navTheme = useMemo(
    () => ({
      ...DefaultTheme,
      dark: isModern,
      colors: {
        ...DefaultTheme.colors,
        primary: colors.primary,
        background: colors.background,
        card: colors.card,
        text: colors.text,
        border: colors.border,
      },
      fonts: DefaultTheme.fonts,
    }),
    [isModern, colors],
  );

  return (
    <NavThemeProvider value={navTheme}>
      <Stack
        screenOptions={{
          headerShadowVisible: false,
          headerStyle: { backgroundColor: colors.background },
          contentStyle: { backgroundColor: colors.background },
          headerTintColor,
          headerTitleAlign: 'center',
          headerTitleStyle: { color: headerTintColor, fontSize: 16, ...headerFont },
        }}
      >
        <Stack.Screen name="index" options={sharedHeaderOptions} />
        <Stack.Screen name="auth/signin" options={{ headerShown: false }} />
        <Stack.Screen name="auth/signout" options={{ headerShown: false }} />
        <Stack.Screen name="ai" options={sharedHeaderOptions} />
        <Stack.Screen name="diary" options={sharedHeaderOptions} />
        <Stack.Screen name="workouts" options={sharedHeaderOptions} />
        <Stack.Screen name="health" options={sharedHeaderOptions} />
        {/* `finance/accounts`, `finance/categories`, `finance/stores` and
            `finance/loans/[id]` are children of the nested `finance` layout, so
            registering them here emitted a "[Layout children]: No route named"
            warning on every finance mount. They are resolved by
            `app/finance/_layout.tsx`, not by this navigator. */}
        <Stack.Screen name="finance" options={sharedHeaderOptions} />
        <Stack.Screen name="oauth/callback" options={sharedHeaderOptions} />
        <Stack.Screen name="hogar" options={sharedHeaderOptions} />
        <Stack.Screen name="social" options={sharedHeaderOptions} />
        <Stack.Screen
          name="settings/user"
          options={{
            ...sharedHeaderOptions,
          }}
        />
        <Stack.Screen name="settings/ai" options={sharedHeaderOptions} />
      </Stack>
    </NavThemeProvider>
  );
}

export function AppShell() {
  const shellMarked = useRef(false)
  const interactiveMarked = useRef(false)
  useEffect(() => { if (!shellMarked.current) { shellMarked.current = true; markPerformanceOnce('startup.app-shell-mounted') } }, [])
  const { themeName, useWallpaper } = useTheme();
  const themeDef = themes[themeName];

  const { isAuthenticated } = useAuthState();
  const {
    status: restoreStatus,
    retry: restoreRetry,
  } = useRestore();

  // Restore is deliberately non-blocking. The navigator and its screens can
  // render from SQLite immediately while the first cloud pull runs in the
  // background. This avoids making the app feel like it has multiple boots.
  const restoreInBackground = isAuthenticated && (restoreStatus === 'pending' || restoreStatus === 'failed');

  return (
    <View className="flex-1" style={{ backgroundColor: themeDef.colors.background }} onLayout={() => {
      if (!interactiveMarked.current) { interactiveMarked.current = true; markPerformanceOnce('startup.interactive') }
    }}>
      {useWallpaper && <WallpaperBackground />}
      <View className="flex-1">
        <StackNavigator />
      </View>
      {restoreInBackground && (
        <View
          accessibilityRole={restoreStatus === 'failed' ? undefined : 'progressbar'}
          accessibilityLabel={restoreStatus === 'failed' ? undefined : t('sync.restore.downloading')}
          style={{
            position: 'absolute',
            top: 8,
            alignSelf: 'center',
            flexDirection: 'row',
            alignItems: 'center',
            gap: 8,
            paddingHorizontal: 10,
            paddingVertical: 5,
            borderRadius: 12,
            backgroundColor: themeDef.colors.card,
          }}
        >
          {restoreStatus === 'failed' ? (
            <Pressable onPress={restoreRetry} accessibilityRole="button">
              <Text style={{ color: themeDef.colors.danger, fontSize: 12 }}>
                {t('sync.restore.failed')} · {t('sync.restore.retry')}
              </Text>
            </Pressable>
          ) : (
            <>
              <ActivityIndicator aria-hidden size="small" color={themeDef.colors.primary} />
              <Text style={{ color: themeDef.colors.subtext, fontSize: 12 }}>
                {t('sync.restore.downloading')}
              </Text>
            </>
          )}
        </View>
      )}
      <GlobalTabNavigation />
    </View>
  );
}

import { Sidebar } from '@/components/ui/Sidebar';
import {
  HeaderHomeTitle,
  HeaderMenuButton,
  HeaderRightActions,
} from '@/components/layout/Header';
import { FINANCE_NAV_ITEMS } from '@/domains/finance';
import { HEALTH_NAV_ITEMS } from '@/domains/health';
import { WORKOUT_NAV_ITEMS } from '@/domains/workouts';
import { BottomNav } from '@/shared/ui/components/BottomNav';
import { useTheme } from '@/shared/ui/theme';
import { themes } from '@/shared/ui/theme/themes';
import { V, VFont } from '@/shared/ui/theme/victorianTokens';
import { WallpaperBackground } from '@/shared/ui/victorian';
import { DefaultTheme, ThemeProvider as NavThemeProvider } from "expo-router/react-navigation";
import { useAuthState } from '@/lib/auth';
import { useRestore } from '@/domains/settings/hooks/useRestore';
import { RestoreScreen } from '@/domains/settings/components/RestoreScreen';
import { Stack, usePathname, useRouter } from 'expo-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, Text, View } from 'react-native';
import { t } from '@/i18n';
import { markPerformanceOnce } from '@/lib/performance/diagnostics';

function BottomNavigation() {
  const pathname = usePathname();
  const router = useRouter();
  const { isAuthenticated } = useAuthState();

  if (pathname === '/' || pathname.startsWith('/auth') || pathname.startsWith('/settings') || pathname.startsWith('/social') || pathname.startsWith('/workouts') || pathname.startsWith('/health')) {
    return null;
  }

  const navItems = pathname.startsWith('/health')
    ? HEALTH_NAV_ITEMS
    : pathname.startsWith('/finance')
      ? FINANCE_NAV_ITEMS
      : WORKOUT_NAV_ITEMS;

  const handlePress = (href: string) => {
    router.navigate(href as any);
  };

  if (!isAuthenticated) return null;

  return (
    <BottomNav items={navItems} activePath={pathname} onPress={handlePress} />
  );
}

function StackNavigator({ onOpenSidebar }: { onOpenSidebar: () => void }) {
  const { themeName, colors } = useTheme();
  const isModern = themeName === 'modern';
  const headerTintColor = isModern ? (themes[themeName].colors.onSurface ?? themes[themeName].colors.text) : V.text;
  const headerFont = isModern ? {} : VFont.heading;
  const sharedHeaderOptions = {
    title: t('app.name'),
    headerLeft: () => <HeaderMenuButton onPress={onOpenSidebar} />,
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
        <Stack.Screen name="workouts" options={sharedHeaderOptions} />
        <Stack.Screen name="health" options={sharedHeaderOptions} />
        <Stack.Screen name="finance" options={sharedHeaderOptions} />
        <Stack.Screen name="social" options={sharedHeaderOptions} />
        <Stack.Screen
          name="settings/user"
          options={{
            ...sharedHeaderOptions,
          }}
        />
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
  const router = useRouter();
  const [isSidebarOpen, setSidebarOpen] = useState(false);

  const sidebarItems = useMemo(
    () => [
      {
        id: 'home',
        label: t('app.name'),
        onPress: () => {
          setSidebarOpen(false);
          router.navigate('/');
        },
      },
      {
        id: 'exercise',
        label: t('tabs.workouts'),
        onPress: () => {
          setSidebarOpen(false);
          router.navigate('/workouts');
        },
      },
      {
        id: 'health',
        label: t('tabs.health'),
        onPress: () => {
          setSidebarOpen(false);
          router.navigate('/health');
        },
      },
      {
        id: 'finance',
        label: t('tabs.finance'),
        onPress: () => {
          setSidebarOpen(false);
          router.navigate('/finance');
        },
      },
      {
        id: 'wealth',
        label: t('tabs.wealth'),
        onPress: () => {
          setSidebarOpen(false);
          router.navigate('/finance/wealth');
        },
      },
      {
        id: 'home-life',
        label: t('tabs.home'),
        disabled: true,
        onPress: () => {
          setSidebarOpen(false);
        },
      },
    ],
    [router],
  );

  const { isAuthenticated } = useAuthState();
  const {
    status: restoreStatus,
    stage: restoreStage,
    retry: restoreRetry,
    localDataReady,
  } = useRestore();

  if (isAuthenticated && localDataReady === 'checking') {
    return (
      <View className="flex-1" style={{ backgroundColor: themeDef.colors.background }}>
        {useWallpaper && <WallpaperBackground />}
        <View className="flex-1 items-center justify-center">
          <ActivityIndicator size="large" color={themeDef.colors.primary} />
        </View>
      </View>
    )
  }

  if (
    isAuthenticated &&
    restoreStatus !== 'done' &&
    (localDataReady === 'checking' || localDataReady === 'error' || localDataReady === 'empty')
  ) {
    return (
      <View className="flex-1" style={{ backgroundColor: themeDef.colors.background }}>
        {useWallpaper && <WallpaperBackground />}
        <RestoreScreen
          stage={restoreStage ?? 'connecting'}
          {...(restoreStatus === 'failed' && restoreRetry
            ? { onRetry: restoreRetry }
            : {})}
        />
      </View>
    )
  }

  const restoreInBackground = isAuthenticated && restoreStatus !== 'done';

  return (
    <View className="flex-1" style={{ backgroundColor: themeDef.colors.background }} onLayout={() => {
      if (!interactiveMarked.current) { interactiveMarked.current = true; markPerformanceOnce('startup.interactive') }
    }}>
      {useWallpaper && <WallpaperBackground />}
      <View className="flex-1">
        <StackNavigator onOpenSidebar={() => setSidebarOpen(true)} />
      </View>
      {restoreInBackground && (
        <View
          accessibilityRole="progressbar"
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
              <ActivityIndicator size="small" color={themeDef.colors.primary} />
              <Text style={{ color: themeDef.colors.subtext, fontSize: 12 }}>
                {t('sync.restore.downloading')}
              </Text>
            </>
          )}
        </View>
      )}
      <BottomNavigation />
      <Sidebar isOpen={isSidebarOpen} onClose={() => setSidebarOpen(false)} items={sidebarItems} />
    </View>
  );
}

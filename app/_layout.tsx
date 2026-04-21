import { KeyboardToolbar, KeyboardToolbarProvider } from '@/components/ui/KeyboardToolbar';
import { Sidebar } from '@/components/ui/Sidebar';
import { useViewer } from '@/hooks/useViewer';
import { convexClient } from '@/lib/convex/client';
import { secureStorage } from '@/lib/mmkv';
import { ModernBottomNav } from '@/ui/modern';
import { ThemeProvider, useTheme } from '@/ui/theme';
import { themes } from '@/ui/theme/themes';
import { V, VFont } from '@/ui/theme/victorianTokens';
import { OrnateBottomNav, WallpaperBackground } from '@/ui/victorian';
import { ConvexAuthProvider } from '@convex-dev/auth/react';
import { Authenticated } from 'convex/react';
import { Stack, usePathname, useRouter } from 'expo-router';
import { useMemo, useState } from 'react';
import { Image, Text, TouchableOpacity, View } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { KeyboardProvider } from 'react-native-keyboard-controller';

const APP_NAME = 'recuerdos';

const WORKOUT_NAV_ITEMS = [
  { href: '/workouts', label: 'tabs.workouts' as const },
  { href: '/routines', label: 'tabs.routines' as const },
] as const;

const HEALTH_NAV_ITEMS = [
  { href: '/health', label: 'common.day_today' as const },
  { href: '/health/history', label: 'health.history_title' as const },
] as const;

const FINANCE_NAV_ITEMS = [
  { href: '/finance', label: 'finance.dashboard' as const },
  { href: '/finance/movimientos', label: 'finance.transactions' as const },
  { href: '/finance/presupuesto', label: 'finance.planning' as const },
  { href: '/finance/cuentas', label: 'finance.accounts' as const },
] as const;

function HeaderUserButton() {
  const router = useRouter();
  const viewer = useViewer();
  const { colors } = useTheme();

  return (
    <TouchableOpacity className="px-2 py-1" onPress={() => router.push('/settings/user')}>
      <View
        style={{
          width: 32,
          height: 32,
          borderRadius: 16,
          overflow: 'hidden',
          borderWidth: 1.5,
          borderColor: colors.border,
          backgroundColor: colors.card,
        }}
      >
        {viewer?.image ? (
          <Image source={{ uri: viewer.image }} style={{ width: 32, height: 32 }} resizeMode="cover" />
        ) : null}
      </View>
    </TouchableOpacity>
  );
}

function HeaderMenuButton({ onPress }: { onPress: () => void }) {
  const { colors } = useTheme();

  return (
    <TouchableOpacity
      className="px-3 py-2"
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel="Abrir menu lateral"
    >
      <View style={{ gap: 4 }}>
        <View style={{ width: 18, height: 2, borderRadius: 1, backgroundColor: colors.text }} />
        <View style={{ width: 18, height: 2, borderRadius: 1, backgroundColor: colors.text }} />
        <View style={{ width: 18, height: 2, borderRadius: 1, backgroundColor: colors.text }} />
      </View>
    </TouchableOpacity>
  );
}

function HeaderHomeTitle() {
  const router = useRouter();
  const { themeName } = useTheme();
  const isModern = themeName === 'modern';
  const titleColor = isModern ? (themes[themeName].colors.onSurface ?? themes[themeName].colors.text) : V.text;

  return (
    <TouchableOpacity
      onPress={() => router.navigate('/')}
      accessibilityRole="button"
      accessibilityLabel="Ir al inicio"
      className="px-2 py-1"
    >
      <Text style={{ color: titleColor, fontSize: 16, fontWeight: '700', letterSpacing: 0.3 }}>
        {APP_NAME}
      </Text>
    </TouchableOpacity>
  );
}

function BottomNavigation() {
  const pathname = usePathname();
  const router = useRouter();
  const { themeName } = useTheme();

  if (pathname === '/' || pathname.startsWith('/auth')) {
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

  return (
    <Authenticated>
      {themeName === 'modern' ? (
        <ModernBottomNav items={navItems} activePath={pathname} onPress={handlePress} />
      ) : (
        <OrnateBottomNav items={navItems} activePath={pathname} onPress={handlePress} />
      )}
    </Authenticated>
  );
}

function StackNavigator({ onOpenSidebar }: { onOpenSidebar: () => void }) {
  const { themeName } = useTheme();
  const isModern = themeName === 'modern';
  const headerTintColor = isModern ? (themes[themeName].colors.onSurface ?? themes[themeName].colors.text) : V.text;
  const headerFont = isModern ? {} : VFont.heading;

  return (
    <Stack
      screenOptions={{
        headerShadowVisible: false,
        headerStyle: { backgroundColor: 'transparent' },
        contentStyle: { backgroundColor: 'transparent' },
        animation: 'none',
        headerTintColor,
        headerTitleAlign: 'center',
        headerTitleStyle: { color: headerTintColor, fontSize: 16, ...headerFont },
      }}
    >
      <Stack.Screen
        name="index"
        options={{
          title: APP_NAME,
          headerLeft: () => <HeaderMenuButton onPress={onOpenSidebar} />,
          headerTitle: HeaderHomeTitle,
          headerRight: HeaderUserButton,
        }}
      />
      <Stack.Screen name="auth/signin" options={{ headerShown: false }} />
      <Stack.Screen name="auth/signout" options={{ headerShown: false }} />
      <Stack.Screen
        name="workouts/index"
        options={{
          title: APP_NAME,
          headerLeft: () => <HeaderMenuButton onPress={onOpenSidebar} />,
          headerTitle: HeaderHomeTitle,
          headerRight: HeaderUserButton,
        }}
      />
      <Stack.Screen
        name="routines/index"
        options={{
          title: APP_NAME,
          headerLeft: () => <HeaderMenuButton onPress={onOpenSidebar} />,
          headerTitle: HeaderHomeTitle,
          headerRight: HeaderUserButton,
        }}
      />
      <Stack.Screen
        name="health/index"
        options={{
          title: APP_NAME,
          headerLeft: () => <HeaderMenuButton onPress={onOpenSidebar} />,
          headerTitle: HeaderHomeTitle,
          headerRight: HeaderUserButton,
        }}
      />
      <Stack.Screen
        name="health/history"
        options={{
          title: APP_NAME,
          headerLeft: () => <HeaderMenuButton onPress={onOpenSidebar} />,
          headerTitle: HeaderHomeTitle,
          headerRight: HeaderUserButton,
        }}
      />
      <Stack.Screen
        name="finance/index"
        options={{
          title: APP_NAME,
          headerLeft: () => <HeaderMenuButton onPress={onOpenSidebar} />,
          headerTitle: HeaderHomeTitle,
          headerRight: HeaderUserButton,
        }}
      />
      <Stack.Screen
        name="finance/movimientos"
        options={{
          title: APP_NAME,
          headerLeft: () => <HeaderMenuButton onPress={onOpenSidebar} />,
          headerTitle: HeaderHomeTitle,
          headerRight: HeaderUserButton,
        }}
      />
      <Stack.Screen
        name="finance/presupuesto"
        options={{
          title: APP_NAME,
          headerLeft: () => <HeaderMenuButton onPress={onOpenSidebar} />,
          headerTitle: HeaderHomeTitle,
          headerRight: HeaderUserButton,
        }}
      />
      <Stack.Screen
        name="finance/cuentas"
        options={{
          title: APP_NAME,
          headerLeft: () => <HeaderMenuButton onPress={onOpenSidebar} />,
          headerTitle: HeaderHomeTitle,
          headerRight: HeaderUserButton,
        }}
      />
      <Stack.Screen
        name="settings/user"
        options={{
          title: APP_NAME,
          headerTitle: HeaderHomeTitle,
        }}
      />
    </Stack>
  );
}

function AppShell() {
  const { themeName, useWallpaper } = useTheme();
  const themeDef = themes[themeName];
  const router = useRouter();
  const [isSidebarOpen, setSidebarOpen] = useState(false);

  const sidebarItems = useMemo(
    () => [
      {
        id: 'home',
        label: APP_NAME,
        onPress: () => {
          setSidebarOpen(false);
          router.navigate('/');
        },
      },
      {
        id: 'exercise',
        label: 'Ejercicio',
        onPress: () => {
          setSidebarOpen(false);
          router.navigate('/workouts');
        },
      },
      {
        id: 'health',
        label: 'Salud',
        onPress: () => {
          setSidebarOpen(false);
          router.navigate('/health');
        },
      },
      {
        id: 'finance',
        label: 'Finanzas',
        onPress: () => {
          setSidebarOpen(false);
          router.navigate('/finance');
        },
      },
      {
        id: 'home-life',
        label: 'Casa',
        disabled: true,
        onPress: () => {
          setSidebarOpen(false);
        },
      },
    ],
    [router],
  );

  return (
    <View className="flex-1" style={{ backgroundColor: themeDef.colors.background }}>
      {useWallpaper && <WallpaperBackground />}
      <View className="flex-1">
        <StackNavigator onOpenSidebar={() => setSidebarOpen(true)} />
      </View>
      <BottomNavigation />
      <Sidebar isOpen={isSidebarOpen} onClose={() => setSidebarOpen(false)} items={sidebarItems} />
    </View>
  );
}

export default function RootLayout() {
  return (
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
  );
}

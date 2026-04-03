import { KeyboardToolbar, KeyboardToolbarProvider } from '@/components/ui/KeyboardToolbar';
import { useViewer } from '@/hooks/useViewer';
import { t } from '@/i18n';
import { convexClient } from '@/lib/convex/client';
import { secureStorage } from '@/lib/mmkv';
import { ModernBottomNav } from '@/ui/modern';
import { ThemeProvider, useTheme } from '@/ui/theme';
import { themes } from '@/ui/theme/themes';
import { V, VFont } from '@/ui/theme/victorianTokens';
import { OrnateBottomNav, WallpaperBackground } from '@/ui/victorian';
import { ConvexAuthProvider } from "@convex-dev/auth/react";
import { Authenticated } from "convex/react";
import { Stack, usePathname, useRouter } from "expo-router";
import { Image, TouchableOpacity, View } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { KeyboardProvider } from 'react-native-keyboard-controller';

const NAV_ITEMS = [
  { href: '/workouts', label: 'tabs.workouts' as const },
  { href: '/routines', label: 'tabs.routines' as const },
  { href: '/health', label: 'tabs.health' as const },
] as const;

function HeaderUserButton() {
  const router = useRouter();
  const viewer = useViewer();
  const { colors } = useTheme();

  return (
    <TouchableOpacity
      className="px-2 py-1"
      onPress={() => router.push('/settings/user')}
    >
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
          <Image
            source={{ uri: viewer.image }}
            style={{ width: 32, height: 32 }}
            resizeMode="cover"
          />
        ) : null}
      </View>
    </TouchableOpacity>
  );
}

function BottomNavigation() {
  const pathname = usePathname();
  const router = useRouter();
  const { themeName } = useTheme();

  if (pathname.startsWith('/auth')) {
    return null;
  }

  const handlePress = (href: (typeof NAV_ITEMS)[number]['href']) => {
    if (pathname === href || pathname.startsWith(`${href}/`)) {
      return;
    }
    router.navigate(href);
  };

  return (
    <Authenticated>
      {themeName === 'modern' ? (
        <ModernBottomNav
          items={NAV_ITEMS}
          activePath={pathname}
          onPress={handlePress}
        />
      ) : (
        <OrnateBottomNav
          items={NAV_ITEMS}
          activePath={pathname}
          onPress={handlePress}
        />
      )}
    </Authenticated>
  );
}

function StackNavigator() {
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
      <Stack.Screen name="index" options={{ headerShown: false }} />
      <Stack.Screen name="auth/signin" options={{ headerShown: false }} />
      <Stack.Screen name="auth/signout" options={{ headerShown: false }} />
      <Stack.Screen
        name="workouts/index"
        options={{
          title: t('tabs.workouts'),
          headerLeft: HeaderUserButton,
        }}
      />
      <Stack.Screen
        name="routines/index"
        options={{
          title: t('tabs.routines'),
          headerLeft: HeaderUserButton,
        }}
      />
      <Stack.Screen
        name="health/index"
        options={{
          title: t('tabs.health'),
          headerLeft: HeaderUserButton,
        }}
      />
      <Stack.Screen
        name="health/history"
        options={{
          title: t('health.history_title'),
          headerLeft: HeaderUserButton,
        }}
      />
      <Stack.Screen
        name="settings/user"
        options={{
          title: t('settings.user_title'),
        }}
      />
    </Stack>
  );
}

function AppShell() {
  const { themeName, useWallpaper } = useTheme();
  const themeDef = themes[themeName];

  return (
    <View className="flex-1" style={{ backgroundColor: themeDef.colors.background }}>
      {useWallpaper && <WallpaperBackground />}
      <View className="flex-1">
        <StackNavigator />
      </View>
      <BottomNavigation />
    </View>
  );
}

export default function RootLayout() {
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <KeyboardProvider>
        <ConvexAuthProvider
          client={convexClient}
          storage={secureStorage}
        >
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

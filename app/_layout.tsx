import { KeyboardToolbar, KeyboardToolbarProvider } from '@/components/ui/KeyboardToolbar';
import { useViewer } from '@/hooks/useViewer';
import { convexClient } from '@/lib/convex/client';
import { t } from '@/src/i18n';
import { secureStorage } from '@/src/lib/mmkv';
import { ThemeProvider, useTheme } from '@/ui/theme';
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

  if (pathname.startsWith('/auth')) {
    return null;
  }

  return (
    <Authenticated>
      <OrnateBottomNav
        items={NAV_ITEMS}
        activePath={pathname}
        onPress={(href) => router.replace(href)}
      />
    </Authenticated>
  );
}

function StackNavigator() {
  const { colors } = useTheme();

  return (
    <Stack
      screenOptions={{
        headerShadowVisible: false,
        headerStyle: { backgroundColor: 'transparent' },
        contentStyle: { backgroundColor: 'transparent' },
        headerTintColor: V.text,
        headerTitleAlign: 'center',
        headerTitleStyle: { color: V.text, fontSize: 16, ...VFont.heading },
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
              <View className="flex-1" style={{ backgroundColor: V.cream }}>
                <WallpaperBackground />
                <View className="flex-1">
                  <StackNavigator />
                </View>
                <BottomNavigation />
              </View>
              <KeyboardToolbar />
            </KeyboardToolbarProvider>
          </ThemeProvider>
        </ConvexAuthProvider>
      </KeyboardProvider>
    </GestureHandlerRootView>
  );
}


import { KeyboardToolbar, KeyboardToolbarProvider } from '@/components/ui/KeyboardToolbar';
import { secureStorage, useAuthClient } from '@/lib/auth/authClient';
import { convexClient } from '@/lib/convex/client';
import { t } from '@/src/i18n';
import { ThemeProvider, useTheme } from '@/ui/theme';
import { ConvexAuthProvider } from "@convex-dev/auth/react";
import { Authenticated } from "convex/react";
import { Stack, usePathname, useRouter } from "expo-router";
import { Platform, Text, TouchableOpacity, View } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { KeyboardProvider } from 'react-native-keyboard-controller';
 
const NAV_ITEMS = [
  { href: '/workouts', label: 'tabs.workouts' as const },
  { href: '/routines', label: 'tabs.routines' as const },
  { href: '/health', label: 'tabs.health' as const },
  { href: '/health/history', label: 'tabs.health_history' as const },
] as const;

function HeaderUserButton() {
  const router = useRouter();
  const { colors } = useTheme();

  return (
    <TouchableOpacity className="px-2 py-1" onPress={() => router.push('/settings/user')}>
      <Text style={{ color: colors.primary, fontSize: 14, fontWeight: '600' }}>{t('settings.user_title')}</Text>
    </TouchableOpacity>
  );
}

function HeaderSignOutButton() {
  const router = useRouter();
  const { signOut } = useAuthClient();
  const { colors } = useTheme();

  return (
    <TouchableOpacity
      className="px-2 py-1"
      onPress={async () => {
        await signOut();
        router.replace('/auth/signin');
      }}
    >
      <Text style={{ color: colors.primary, fontSize: 14, fontWeight: '600' }}>{t('auth.sign_out')}</Text>
    </TouchableOpacity>
  );
}

function BottomNavigation() {
  const pathname = usePathname();
  const router = useRouter();
  const { colors } = useTheme();

  if (pathname.startsWith('/auth')) {
    return null;
  }

  return (
    <Authenticated>
      <View
        className="flex-row border-t"
        style={{
          backgroundColor: colors.card,
          borderTopColor: colors.border,
          minHeight: 76,
          paddingBottom: 4,
        }}
      >
        {NAV_ITEMS.map((item) => {
          const isActive = pathname === item.href;

          return (
            <TouchableOpacity
              key={item.href}
              className="flex-1 items-center justify-center py-4"
              style={[
                { minHeight: 72 },
                isActive ? { borderTopWidth: 2, borderTopColor: colors.primary } : undefined,
              ]}
              onPress={() => router.replace(item.href)}
            >
              <Text style={{ color: isActive ? colors.primary : colors.subtext, fontSize: 15, fontWeight: isActive ? '700' : '600' }}>
                {t(item.label)}
              </Text>
            </TouchableOpacity>
          );
        })}
      </View>
    </Authenticated>
  );
}
 
export default function RootLayout() {
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <KeyboardProvider>
        <ConvexAuthProvider
          client={convexClient}
          storage={
            Platform.OS === "android" || Platform.OS === "ios"
              ? secureStorage
              : undefined
          }
        >
          <ThemeProvider>
            <KeyboardToolbarProvider>
              <View className="flex-1">
                <View className="flex-1">
                  <Stack
                    screenOptions={{
                      headerShadowVisible: false,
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
                        headerRight: HeaderSignOutButton,
                      }}
                    />
                    <Stack.Screen
                      name="routines/index"
                      options={{
                        title: t('tabs.routines'),
                        headerLeft: HeaderUserButton,
                        headerRight: HeaderSignOutButton,
                      }}
                    />
                    <Stack.Screen
                      name="health/index"
                      options={{
                        title: t('tabs.health'),
                        headerLeft: HeaderUserButton,
                        headerRight: HeaderSignOutButton,
                      }}
                    />
                    <Stack.Screen
                      name="health/history"
                      options={{
                        title: t('health.history_title'),
                        headerLeft: HeaderUserButton,
                        headerRight: HeaderSignOutButton,
                      }}
                    />
                    <Stack.Screen
                      name="settings/user"
                      options={{
                        title: t('settings.user_title'),
                        headerRight: HeaderSignOutButton,
                      }}
                    />
                  </Stack>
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

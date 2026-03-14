import { KeyboardToolbar, KeyboardToolbarProvider } from '@/components/ui/KeyboardToolbar';
import { secureStorage, useAuthClient } from '@/lib/auth/authClient';
import { convexClient } from '@/lib/convex/client';
import { t } from '@/src/i18n';
import { ConvexAuthProvider } from "@convex-dev/auth/react";
import { Authenticated } from "convex/react";
import { Stack, usePathname, useRouter } from "expo-router";
import { Platform, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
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

  return (
    <TouchableOpacity style={styles.headerButton} onPress={() => router.push('/settings/user')}>
      <Text style={styles.headerButtonText}>{t('settings.user_title')}</Text>
    </TouchableOpacity>
  );
}

function HeaderSignOutButton() {
  const router = useRouter();
  const { signOut } = useAuthClient();

  return (
    <TouchableOpacity
      style={styles.headerButton}
      onPress={async () => {
        await signOut();
        router.replace('/auth/signin');
      }}
    >
      <Text style={styles.headerButtonText}>{t('auth.sign_out')}</Text>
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
      <View style={styles.tabBar}>
        {NAV_ITEMS.map((item) => {
          const isActive = pathname === item.href;

          return (
            <TouchableOpacity
              key={item.href}
              style={[styles.tabBarButton, isActive && styles.tabBarButtonActive]}
              onPress={() => router.replace(item.href)}
            >
              <Text style={[styles.tabBarLabel, isActive && styles.tabBarLabelActive]}>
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
          <KeyboardToolbarProvider>
            <View style={styles.root}>
              <View style={styles.stackWrap}>
                <Stack>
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
        </ConvexAuthProvider>
      </KeyboardProvider>
    </GestureHandlerRootView>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  stackWrap: {
    flex: 1,
  },
  headerButton: {
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  headerButtonText: {
    color: '#2563eb',
    fontSize: 14,
    fontWeight: '600',
  },
  tabBar: {
    flexDirection: 'row',
    backgroundColor: '#fff',
    borderTopWidth: 1,
    borderTopColor: '#e5e7eb',
  },
  tabBarButton: {
    flex: 1,
    alignItems: 'center',
    paddingVertical: 12,
  },
  tabBarButtonActive: {
    borderTopWidth: 2,
    borderTopColor: '#2563eb',
  },
  tabBarLabel: {
    color: '#6b7280',
    fontSize: 13,
  },
  tabBarLabelActive: {
    color: '#2563eb',
    fontWeight: '700',
  },
});

import { KeyboardToolbar, KeyboardToolbarProvider } from '@/components/ui/KeyboardToolbar';
import { useViewer } from '@/hooks/useViewer';
import { convexClient } from '@/lib/convex/client';
import { t } from '@/src/i18n';
import { secureStorage } from '@/src/lib/mmkv';
import { ThemeProvider, useTheme } from '@/ui/theme';
import { ConvexAuthProvider } from "@convex-dev/auth/react";
import { Authenticated } from "convex/react";
import { Stack, usePathname, useRouter } from "expo-router";
import { Image, Text, TouchableOpacity, View } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { KeyboardProvider } from 'react-native-keyboard-controller';
 
const NAV_ITEMS = [
  { href: '/workouts', label: 'tabs.workouts' as const },
  { href: '/routines', label: 'tabs.routines' as const },
  { href: '/health', label: 'tabs.health' as const },
  { href: '/health/history', label: 'tabs.health_history' as const },
] as const;

function HeaderTitleComponent({ title }: { title: string }) {
  const { colors } = useTheme();
  return (
    <Text style={{ color: colors.primary, fontSize: 16, fontWeight: '600' }}>
      {title}
    </Text>
  );
}

function UserInitials({ email }: { email?: string }) {
  const initials = email
    ?.split('@')[0]
    .split('.')
    .map((part) => part[0])
    .join('')
    .toUpperCase()
    .slice(0, 2) || 'US';
  
  const { colors } = useTheme();

  return (
    <View
      style={{
        width: 32,
        height: 32,
        borderRadius: 16,
        backgroundColor: colors.primary,
        justifyContent: 'center',
        alignItems: 'center',
      }}
    >
      <Text style={{ color: colors.card, fontSize: 12, fontWeight: '700' }}>{initials}</Text>
    </View>
  );
}

function HeaderUserButton() {
  const router = useRouter();
  const viewer = useViewer();
  const { colors } = useTheme();

  return (
    <TouchableOpacity
      className="px-2 py-1 flex-row items-center gap-2"
      onPress={() => router.push('/settings/user')}
    >
      {viewer?.image ? (
        <View
          style={{
            width: 32,
            height: 32,
            borderRadius: 16,
            overflow: 'hidden',
            borderWidth: 1,
            borderColor: colors.border,
          }}
        >
          <Image
            source={{ uri: viewer.image }}
            style={{ width: 32, height: 32 }}
            resizeMode="cover"
          />
        </View>
      ) : (
        <UserInitials email={viewer?.emails?.[0]} />
      )}
        <Text style={{ color: colors.primary, fontSize: 14, fontWeight: '600' }}>{t('settings.user_title')}</Text>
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

function StackNavigator() {
  const { colors } = useTheme();

  return (
    <Stack
      screenOptions={{
        headerShadowVisible: false,
        headerTitleAlign: 'center',
        headerTitleStyle: { color: colors.primary, fontWeight: '600', fontSize: 16 },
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
              <View className="flex-1">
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


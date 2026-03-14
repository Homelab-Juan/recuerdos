import { t } from '@/src/i18n';
import { AuthLoading, Authenticated, Unauthenticated } from 'convex/react';
import { Redirect } from 'expo-router';
import { Text, View } from 'react-native';

export function ProtectedRoute({ children }: { children: React.ReactNode }) {
  return (
    <>
      <AuthLoading>
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
          <Text>{t('app.loading')}</Text>
        </View>
      </AuthLoading>
      <Unauthenticated>
        <Redirect href="/auth/signin" />
      </Unauthenticated>
      <Authenticated>{children}</Authenticated>
    </>
  );
}

export function PublicOnlyRoute({ children }: { children: React.ReactNode }) {
  return (
    <>
      <AuthLoading>
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
          <Text>{t('app.loading')}</Text>
        </View>
      </AuthLoading>
      <Authenticated>
        <Redirect href="/workouts" />
      </Authenticated>
      <Unauthenticated>{children}</Unauthenticated>
    </>
  );
}

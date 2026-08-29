import { t } from '@/i18n';
import { useAuthState } from './useAuthState';
import { useRouter } from 'expo-router';
import { useEffect, useRef } from 'react';
import { ActivityIndicator, Text, View } from 'react-native';

export function ProtectedRoute({ children }: { children: React.ReactNode }) {
  const { isLoaded, isAuthenticated, resolution } = useAuthState();
  const router = useRouter();
  const redirectedRef = useRef(false);

  useEffect(() => {
    if (isLoaded && resolution === 'signed_out' && !redirectedRef.current) {
      redirectedRef.current = true;
      router.replace('/auth/signin');
    }
    if (isAuthenticated) {
      redirectedRef.current = false;
    }
  }, [isLoaded, isAuthenticated, resolution, router]);

  // Keep the protected UI mounted while auth resolves. Its local-first hooks
  // are safe with a null user and can paint the shell/cards immediately;
  // the effect above still redirects unauthenticated users once known.
  return <>{children}</>;
}

export function PublicOnlyRoute({ children }: { children: React.ReactNode }) {
  const { isLoaded, isAuthenticated } = useAuthState();
  const router = useRouter();
  const redirectedRef = useRef(false);

  useEffect(() => {
    if (isLoaded && isAuthenticated && !redirectedRef.current) {
      redirectedRef.current = true;
      router.replace('/');
    }
    if (!isAuthenticated) {
      redirectedRef.current = false;
    }
  }, [isLoaded, isAuthenticated, router]);

  if (!isLoaded) {
    return (
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
        <ActivityIndicator />
        <Text>{t('app.loading')}</Text>
      </View>
    );
  }

  return <>{children}</>;
}

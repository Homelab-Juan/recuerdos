import { t } from '@/src/i18n';
import { useAuthActions } from '@convex-dev/auth/react';
import { makeRedirectUri } from 'expo-auth-session';
import * as SecureStore from 'expo-secure-store';
import * as WebBrowser from 'expo-web-browser';
import { Alert, Platform } from 'react-native';

WebBrowser.maybeCompleteAuthSession();

export const secureStorage = {
  getItem: SecureStore.getItemAsync,
  setItem: SecureStore.setItemAsync,
  removeItem: SecureStore.deleteItemAsync,
};

const redirectTo = makeRedirectUri({ scheme: 'recuerdos' });

type AuthProvider = 'github' | 'google';

export function useAuthClient() {
  const { signIn, signOut } = useAuthActions();

  const signInWithProvider = async (provider: AuthProvider) => {
    try {
      const { redirect } = await signIn(provider, { redirectTo });
      if (!redirect) {
        throw new Error(t('auth.no_redirect_url'));
      }

      if (Platform.OS === 'web') {
        return;
      }

      const result = await WebBrowser.openAuthSessionAsync(redirect.toString(), redirectTo);
      if (result.type !== 'success') {
        return;
      }

      const code = new URL(result.url).searchParams.get('code');
      if (!code) {
        throw new Error(t('auth.no_callback_code'));
      }

      await signIn(provider, { code });
    } catch (error) {
      Alert.alert(t('auth.sign_in_failed'), String(error));
    }
  };

  return {
    signInWithProvider,
    signOut,
  };
}

export { ProtectedRoute, PublicOnlyRoute } from './authRoutes';

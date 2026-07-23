import { Alert, Platform } from 'react-native';
import { makeRedirectUri } from 'expo-auth-session';
import * as WebBrowser from 'expo-web-browser';
import { useAuthActions } from '@convex-dev/auth/react';
import { t } from '@/i18n';
import type { AuthProvider } from './providers';

WebBrowser.maybeCompleteAuthSession();

function getRedirectTo(): string {
  if (Platform.OS === 'web') {
    return window.location.origin;
  }
  return makeRedirectUri({ scheme: 'recuerdos' });
}

export interface SignInHandle {
  signInWithProvider(provider: AuthProvider): Promise<void>;
}

/**
 * Thin wrapper over Convex Auth's `useAuthActions`. Exposed via
 * `lib/auth/` so that no consumer (UI, hooks, screens) needs to import
 * `@convex-dev/auth/react`.
 */
export function useSignIn(): SignInHandle {
  const { signIn } = useAuthActions();

  const signInWithProvider = async (provider: AuthProvider): Promise<void> => {
    try {
      const redirectTo = getRedirectTo();
      const { redirect } = await signIn(provider, { redirectTo });
      if (!redirect) {
        throw new Error(t('auth.no_redirect_url'));
      }

      if (Platform.OS === 'web') {
        return;
      }

      const result = await WebBrowser.openAuthSessionAsync(
        redirect.toString(),
        redirectTo,
      );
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

  return { signInWithProvider };
}

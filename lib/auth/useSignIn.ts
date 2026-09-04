import { Alert, Platform } from 'react-native';
import { makeRedirectUri } from 'expo-auth-session';
import * as Linking from 'expo-linking';
import * as WebBrowser from 'expo-web-browser';
import { useAuthActions } from '@convex-dev/auth/react';
import { t } from '@/i18n';
import type { AuthProvider } from './providers';

WebBrowser.maybeCompleteAuthSession();

function describeUrl(value: string | URL): string {
  try {
    const url = typeof value === 'string' ? new URL(value) : value;
    const queryKeys = [...url.searchParams.keys()];
    const base = `${url.protocol}//${url.host}${url.pathname}`;
    return `${base || '[empty-url]'}${queryKeys.length ? `?keys=${queryKeys.join(',')}` : ''}`;
  } catch {
    return '[invalid-url]';
  }
}

function getRedirectTo(): string {
  if (Platform.OS === 'web') {
    return window.location.origin;
  }
  // Keep the callback at the app root, which is also an existing Router route.
  // A non-empty path prevents Android from collapsing the callback to the bare
  // `recuerdos://` scheme, which can lose the callback query.
  return makeRedirectUri({
    scheme: 'recuerdos',
    path: 'oauth/callback',
    isTripleSlashed: true,
  });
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
      console.info('[auth] starting OAuth', {
        platform: Platform.OS,
        provider,
        redirectTo: describeUrl(redirectTo),
      });
      const { redirect } = await signIn(provider, { redirectTo });
      if (!redirect) {
        console.warn('[auth] Convex returned no OAuth redirect', { provider });
        throw new Error(t('auth.no_redirect_url'));
      }
      console.info('[auth] Convex OAuth redirect received', {
        provider,
        redirect: describeUrl(redirect),
      });

      if (Platform.OS === 'web') {
        console.info('[auth] web OAuth flow handed off to browser', { provider });
        return;
      }

      let callbackEventUrl: string | null = null;
      const callbackSubscription =
        Platform.OS === 'android'
          ? Linking.addEventListener('url', ({ url }) => {
              if (url.startsWith(redirectTo)) {
                callbackEventUrl = url;
                console.info('[auth] native callback event received', {
                  callbackUrl: describeUrl(url),
                });
              }
            })
          : null;

      let result: WebBrowser.WebBrowserAuthSessionResult;
      try {
        result = await WebBrowser.openAuthSessionAsync(
          redirect.toString(),
          redirectTo,
        );
      } finally {
        callbackSubscription?.remove();
      }
      const resultUrl = 'url' in result && result.url ? result.url : callbackEventUrl;
      console.info('[auth] browser auth session completed', {
        provider,
        resultType: result.type,
        resultUrl: resultUrl ? describeUrl(resultUrl) : '[missing]',
        usedEventUrlFallback: !('url' in result && result.url) && Boolean(callbackEventUrl),
      });
      if (result.type !== 'success') {
        return;
      }
      if (!resultUrl) {
        throw new Error(t('auth.no_callback_code'));
      }

      const callbackUrl = new URL(resultUrl);
      const code = callbackUrl.searchParams.get('code');
      console.info('[auth] callback parameters received', {
        provider,
        callbackUrl: describeUrl(callbackUrl),
        protocol: callbackUrl.protocol,
        host: callbackUrl.host,
        pathname: callbackUrl.pathname,
        hasCode: Boolean(code),
        hasError: callbackUrl.searchParams.has('error'),
        hasErrorDescription: callbackUrl.searchParams.has('error_description'),
      });
      if (!code) {
        const providerError = callbackUrl.searchParams.get('error');
        const errorDescription = callbackUrl.searchParams.get('error_description');
        const detail = providerError
          ? `${providerError}${errorDescription ? `: ${errorDescription}` : ''}`
          : t('auth.no_callback_code');
        throw new Error(detail);
      }

      console.info('[auth] submitting OAuth code to Convex', { provider });
      await signIn(provider, { code });
      console.info('[auth] OAuth code submitted to Convex', { provider });
    } catch (error) {
      console.error('[auth] OAuth sign-in failed', {
        provider,
        error: error instanceof Error ? error.message : String(error),
      });
      Alert.alert(t('auth.sign_in_failed'), String(error));
    }
  };

  return { signInWithProvider };
}

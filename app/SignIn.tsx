import { useAuthActions } from "@convex-dev/auth/react";
import { makeRedirectUri } from "expo-auth-session";
import * as WebBrowser from "expo-web-browser";
import { Alert, Button, Platform, StyleSheet, Text, View } from "react-native";
import { t } from "../src/i18n";

WebBrowser.maybeCompleteAuthSession();

const redirectTo = makeRedirectUri({ scheme: "recuerdos" });

export default function SignIn() {
  const { signIn } = useAuthActions();

  async function handleSignIn(provider: 'github' | 'google') {
    try {
      const { redirect } = await signIn(provider, { redirectTo });
      if (Platform.OS === 'web') return;
      if (!redirect) throw new Error(t('auth.no_redirect_url'));
      const result = await WebBrowser.openAuthSessionAsync(redirect.toString(), redirectTo);
      if (result.type === 'success') {
        const { url } = result;
        const code = new URL(url).searchParams.get('code');
        if (!code) throw new Error(t('auth.no_callback_code'));
        await signIn(provider, { code });
      }
    } catch (e) {
      Alert.alert(t('auth.sign_in_failed'), String(e));
    }
  }

  return (
    <View style={styles.container}>
      <Text style={styles.title}>{t('auth.sign_in_title')}</Text>
      <View style={styles.btnRow}>
        <Button title={t('auth.sign_in_with_github')} onPress={() => void handleSignIn('github')} />
      </View>
      <View style={styles.btnRow}>
        <Button title={t('auth.sign_in_with_google')} onPress={() => void handleSignIn('google')} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { width: '100%', paddingHorizontal: 24, alignItems: 'center' },
  btnRow: { width: '100%', marginVertical: 8 },
  title: { fontSize: 18, fontWeight: '700', marginBottom: 12 },
});

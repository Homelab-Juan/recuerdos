import { PublicOnlyRoute, useAuthClient } from '@/lib/auth/authClient';
import { t } from '@/src/i18n';
import { Button, StyleSheet, Text, View } from 'react-native';

function SignInScreen() {
  const { signInWithProvider } = useAuthClient();

  return (
    <View style={styles.container}>
      <Text style={styles.title}>{t('auth.sign_in_title')}</Text>
      <View style={styles.buttonRow}>
        <Button title={t('auth.sign_in_with_github')} onPress={() => void signInWithProvider('github')} />
      </View>
      <View style={styles.buttonRow}>
        <Button title={t('auth.sign_in_with_google')} onPress={() => void signInWithProvider('google')} />
      </View>
    </View>
  );
}

export default function SignInRoute() {
  return (
    <PublicOnlyRoute>
      <SignInScreen />
    </PublicOnlyRoute>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 24,
  },
  title: {
    fontSize: 18,
    fontWeight: '700',
    marginBottom: 12,
  },
  buttonRow: {
    width: '100%',
    marginVertical: 8,
  },
});

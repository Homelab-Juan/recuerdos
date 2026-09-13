import { useSignIn } from '@/lib/auth';
import { t } from '@/i18n';
import { Button, Card, TitleL } from '@/shared/ui/components';
import { Screen, Stack } from '@/shared/ui/layout';
import React from 'react';
import { StyleSheet, View } from 'react-native';

export function SignInScreen() {
  const { signInWithProvider } = useSignIn();
  // Dev-only: loaded via require() inside the __DEV__ branch (never a
  // static import) so production bundles have no edge to the test-login
  // module — metro.config.js additionally stubs it out for production.
  const DevTestSignInButton = __DEV__
    ? require("@/lib/auth/components/DevTestSignInButton").DevTestSignInButton
    : null;

  return (
    <Screen padded={false}>
      <View style={styles.container}>
        <Card style={styles.card}>
          <Stack space={24}>
            <TitleL align="center">{t('auth.sign_in_title')}</TitleL>
            <Stack space={12}>
              <Button 
                variant="primary"
                label={t('auth.sign_in_with_github')} 
                onPress={() => void signInWithProvider('github')} 
              />
              <Button 
                variant="secondary" 
                label={t('auth.sign_in_with_google')} 
                onPress={() => void signInWithProvider('google')} 
              />
              {__DEV__ && DevTestSignInButton ? <DevTestSignInButton /> : null}
            </Stack>
          </Stack>
        </Card>
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 20,
  },
  card: {
    width: '100%',
    maxWidth: 400,
  },
});

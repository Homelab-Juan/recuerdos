import { PublicOnlyRoute, useAuthClient } from '@/lib/auth/authClient';
import { t } from '@/i18n';
import { Button, Card, TitleL } from '@/ui/components';
import { Screen, Stack } from '@/ui/layout';
import React from 'react';
import { StyleSheet, View } from 'react-native';

function SignInScreen() {
  const { signInWithProvider } = useAuthClient();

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

export default function SignInRoute() {
  return (
    <PublicOnlyRoute>
      <SignInScreen />
    </PublicOnlyRoute>
  );
}

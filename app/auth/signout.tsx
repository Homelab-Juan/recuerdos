import { useAuthClient } from '@/lib/auth/authClient';
import { t } from '@/src/i18n';
import { useRouter } from 'expo-router';
import { useEffect } from 'react';
import { Text, View } from 'react-native';

export default function SignOutRoute() {
  const router = useRouter();
  const { signOut } = useAuthClient();

  useEffect(() => {
    void (async () => {
      await signOut();
      router.replace('/auth/signin');
    })();
  }, [router, signOut]);

  return (
    <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
      <Text>{t('app.loading')}</Text>
    </View>
  );
}

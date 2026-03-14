import { useAuthClient } from '@/lib/auth/authClient';
import { t } from '@/src/i18n';
import { Body } from '@/ui/components';
import { Screen } from '@/ui/layout';
import { useRouter } from 'expo-router';
import { useEffect } from 'react';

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
    <Screen className="items-center justify-center">
      <Body>{t('app.loading')}</Body>
    </Screen>
  );
}

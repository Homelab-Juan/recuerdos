import { useSignOut } from '@/lib/auth';
import { t } from '@/i18n';
import { Body } from '@/shared/ui/components';
import { Screen } from '@/shared/ui/layout';
import { useRouter } from 'expo-router';
import { useEffect } from 'react';

export function SignOutScreen() {
  const router = useRouter();
  const { signOut } = useSignOut();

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

import { PublicOnlyRoute, useAuthClient } from '@/lib/auth/authClient';
import { t } from '@/src/i18n';
import { Button, Card, TitleL } from '@/ui/components';
import { Screen, Stack } from '@/ui/layout';

function SignInScreen() {
  const { signInWithProvider } = useAuthClient();

  return (
    <Screen className="justify-center" contentClassName="justify-center">
      <Card className="mx-auto w-full max-w-md gap-4">
        <TitleL align="center">{t('auth.sign_in_title')}</TitleL>
        <Stack space={12}>
          <Button label={t('auth.sign_in_with_github')} onPress={() => void signInWithProvider('github')} />
          <Button label={t('auth.sign_in_with_google')} variant="secondary" onPress={() => void signInWithProvider('google')} />
        </Stack>
      </Card>
    </Screen>
  );
}

export default function SignInRoute() {
  return (
    <PublicOnlyRoute>
      <SignInScreen />
    </PublicOnlyRoute>
  );
}

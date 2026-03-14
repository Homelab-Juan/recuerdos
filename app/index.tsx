import { t } from '@/src/i18n';
import { Body } from '@/ui/components';
import { Screen } from '@/ui/layout';
import { AuthLoading, Authenticated, Unauthenticated } from 'convex/react';
import { Redirect } from 'expo-router';
import "../global.css";

export default function IndexRoute() {
  return (
    <>
      <AuthLoading>
        <Screen className="items-center justify-center">
          <Body>{t("app.loading")}</Body>
        </Screen>
      </AuthLoading>
      <Unauthenticated>
        <Redirect href="/auth/signin" />
      </Unauthenticated>
      <Authenticated>
        <Redirect href="/workouts" />
      </Authenticated>
    </>
  );
}

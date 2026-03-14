import { t } from '@/src/i18n';
import { AuthLoading, Authenticated, Unauthenticated } from 'convex/react';
import { Redirect } from 'expo-router';
import { Text, View } from 'react-native';
import "../global.css";

export default function IndexRoute() {
  return (
    <>
      <AuthLoading>
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
          <Text>{t("app.loading")}</Text>
        </View>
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

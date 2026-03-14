import { useViewer } from '@/hooks/useViewer';
import { ProtectedRoute } from '@/lib/auth/authClient';
import { t } from '@/src/i18n';
import { Image, StyleSheet, Text, View } from 'react-native';

function UserSettingsScreen() {
  const user = useViewer();

  if (!user) {
    return (
      <View style={styles.container}>
        <Text>{t('user.loading_info')}</Text>
      </View>
    );
  }

  return (
    <View style={styles.container}>
      {user.image ? <Image source={{ uri: user.image }} style={styles.avatar} /> : null}
      <Text style={styles.greeting}>{t('user.greeting')} {user.name}!</Text>
    </View>
  );
}

export default function UserSettingsRoute() {
  return (
    <ProtectedRoute>
      <UserSettingsScreen />
    </ProtectedRoute>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 20,
  },
  avatar: {
    width: 80,
    height: 80,
    borderRadius: 40,
    marginBottom: 10,
  },
  greeting: {
    fontSize: 24,
    fontWeight: 'bold',
  },
});

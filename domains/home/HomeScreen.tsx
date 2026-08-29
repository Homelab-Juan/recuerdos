import { useHomeData } from './hooks/useHomeData';
import { useResponsiveLayout } from '@/shared/hooks';
import { ProtectedRoute } from '@/lib/auth/authClient';
import { DataCard } from '@/shared/ui/components/DataCard';
import { Screen, Stack } from '@/shared/ui/layout';
import { useRouter } from 'expo-router';
import { Alert, View } from 'react-native';
import { t } from '@/i18n';
import '../../global.css';

function HomeScreenContent() {
  const router = useRouter();
  const { domainCards } = useHomeData();
  const { singleColumn } = useResponsiveLayout();

  const openDomain = (card: { href?: string; title: string }) => {
    if (card.href) {
      router.push(card.href as any);
      return;
    }

    Alert.alert(card.title, t('home.section_coming_soon'));
  };

  return (
    <Screen scrollable>
      <Stack space={12}>
        <View
          style={{
            flexDirection: 'row',
            flexWrap: 'wrap',
            gap: 12,
            paddingHorizontal: 12,
          }}
        >
          {domainCards.map((card) => {
            const cellWidth = singleColumn ? '100%' : '48%';
            return (
              <View
                key={card.id}
                style={{
                  width: cellWidth as `${number}%`,
                  // Reserve the two-column card height before async values
                  // arrive, so the dashboard does not jump between states.
                  ...(singleColumn ? {} : { minHeight: 176 }),
                }}
              >
                <DataCard
                  title={card.title}
                  subtitle={card.subtitle}
                  meta={card.metrics.map((m) => ({ label: m.label, value: m.value }))}
                  metaColumns={1}
                  onPress={() => openDomain(card)}
                  accessibilityLabel={card.title}
                  style={singleColumn ? undefined : { flex: 1 }}
                />
              </View>
            );
          })}
        </View>
      </Stack>
    </Screen>
  );
}

export function HomeScreen() {
  return (
    <ProtectedRoute>
      <HomeScreenContent />
    </ProtectedRoute>
  );
}

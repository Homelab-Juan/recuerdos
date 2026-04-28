import { useActivityOverview } from '@/domains/activity';
import { getTodayKey } from '@/domains/workouts/hooks/useWorkoutDay';
import { useCachedQuery } from '@/hooks/useCachedQuery';
import { ProtectedRoute } from '@/lib/auth/authClient';
import { api } from '@/lib/convex/queries';
import { Body, Caption, Card, TitleL, TitleM } from '@/ui/components';
import { Screen, Stack } from '@/ui/layout';
import { useTheme } from '@/ui/theme';
import { useRouter } from 'expo-router';
import { Alert, Pressable, View } from 'react-native';
import "../global.css";

type DomainCard = {
  id: string;
  title: string;
  subtitle: string;
  metrics: readonly { label: string; value: string }[];
  href?: '/workouts' | '/health' | '/routines' | '/finance';
};

function HomeScreen() {
  const router = useRouter();
  const { colors } = useTheme();
  const todayKey = getTodayKey();

  const activityCards = useActivityOverview(todayKey);
  const monthKey = todayKey.slice(0, 7);
  const financeSummary = useCachedQuery(api.finance.getMonthlySummary, { monthKey, scope: 'personal' });
  const financeAccounts = useCachedQuery(api.finance.getAccountBalances, { scope: 'personal' });

  const domainCards: readonly DomainCard[] = [
    ...activityCards,
    {
      id: 'finance',
      title: 'Finanzas',
      subtitle: 'Mes actual',
      href: '/finance',
      metrics: [
        {
          label: 'Balance',
          value:
            financeAccounts === undefined
              ? 'Cargando...'
              : new Intl.NumberFormat('es-ES', { style: 'currency', currency: 'EUR' }).format(financeAccounts.netWorth),
        },
        {
          label: 'Neto mensual',
          value:
            financeSummary === undefined
              ? 'Cargando...'
              : new Intl.NumberFormat('es-ES', { style: 'currency', currency: 'EUR' }).format(financeSummary.netBalance),
        },
      ],
    },
    {
      id: 'home',
      title: 'Casa',
      subtitle: 'Estado general',
      metrics: [
        { label: 'Tareas', value: '7 pendientes' },
        { label: 'Compras', value: '3 listas' },
      ],
    },
  ];

  const openDomain = (card: DomainCard) => {
    if (card.href) {
      router.navigate(card.href);
      return;
    }

    Alert.alert(card.title, 'Esta seccion estara disponible pronto.');
  };

  return (
    <Screen scrollable>
      <Stack space={16}>
        <View>
          <TitleL>Inicio</TitleL>
          <Body color="subtext">Resumen rapido de tus dominios activos.</Body>
        </View>

        <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', rowGap: 12 }}>
          {domainCards.map((card) => (
            <View key={card.id} style={{ width: '48.2%' }}>
              <Card>
                <Pressable onPress={() => openDomain(card)} accessibilityRole="button">
                  <Card.Content>
                    <Caption color="subtext">{card.subtitle}</Caption>
                    <TitleM style={{ marginBottom: 10 }}>{card.title}</TitleM>

                    {card.metrics.map((metric) => (
                      <View
                        key={`${card.id}-${metric.label}`}
                        style={{
                          marginTop: 6,
                          paddingTop: 6,
                          borderTopWidth: 1,
                          borderTopColor: colors.outlineVariant ?? colors.border,
                        }}
                      >
                        <Caption color="subtext">{metric.label}</Caption>
                        <Body>{metric.value}</Body>
                      </View>
                    ))}
                  </Card.Content>
                </Pressable>
              </Card>
            </View>
          ))}
        </View>
      </Stack>
    </Screen>
  );
}

export default function IndexRoute() {
  return (
    <ProtectedRoute>
      <HomeScreen />
    </ProtectedRoute>
  );
}

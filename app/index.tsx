import { useHealthTimeline } from '@/domains/health/hooks/useHealthTimeline';
import { getTodayKey, useWorkoutDay } from '@/domains/workouts/hooks/useWorkoutDay';
import { useCachedQuery } from '@/hooks/useCachedQuery';
import { ProtectedRoute } from '@/lib/auth/authClient';
import { api } from '@/lib/convex/queries';
import { Body, Caption, Card, TitleL, TitleM } from '@/ui/components';
import { Screen, Stack } from '@/ui/layout';
import { useTheme } from '@/ui/theme';
import { formatDisplayDate } from '@/utils/dateUtils';
import { useRouter } from 'expo-router';
import { useMemo } from 'react';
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

  const workoutDay = useWorkoutDay(todayKey, false, 0);
  const healthTimeline = useHealthTimeline(true, todayKey, 60, true);
  const monthKey = todayKey.slice(0, 7);
  const financeSummary = useCachedQuery(api.finance.getMonthlySummary, { monthKey, scope: 'personal' });
  const financeAccounts = useCachedQuery(api.finance.getAccountBalances, { scope: 'personal' });

  const latestHealthDayKey = useMemo(() => {
    const dayKeys = [
      ...(healthTimeline.weightHistory ?? []).map((entry) => entry.dayKey),
      ...(healthTimeline.measurementHistory ?? []).map((entry) => entry.dayKey),
      ...(healthTimeline.healthMeasurementHistory ?? []).map((entry) => entry.dayKey),
      ...(healthTimeline.injectionCycles ?? []).map((entry) => entry.injection.dayKey),
    ].filter((dayKey): dayKey is string => typeof dayKey === 'string');

    if (dayKeys.length === 0) return undefined;
    return dayKeys.reduce((latest, current) => (current > latest ? current : latest));
  }, [healthTimeline.healthMeasurementHistory, healthTimeline.injectionCycles, healthTimeline.measurementHistory, healthTimeline.weightHistory]);

  const workoutName = workoutDay.displayContext?.routine.name;
  const workoutSteps = workoutDay.stepsForSelectedDay;
  const workoutMetrics: readonly { label: string; value: string }[] = [
    { label: 'Rutina de hoy', value: workoutName ?? 'Sin rutina asignada' },
    { label: 'Pasos', value: workoutDay.isLoading ? 'Cargando...' : new Intl.NumberFormat().format(workoutSteps) },
  ];

  const healthMetrics: readonly { label: string; value: string }[] = [
    {
      label: 'Ultimo registro',
      value: latestHealthDayKey ? formatDisplayDate(latestHealthDayKey) : 'Sin registros',
    },
    {
      label: 'Seguimiento',
      value:
        healthTimeline.weightHistory === undefined ||
        healthTimeline.measurementHistory === undefined ||
        healthTimeline.healthMeasurementHistory === undefined
          ? 'Cargando...'
          : `${(healthTimeline.weightHistory?.length ?? 0) + (healthTimeline.measurementHistory?.length ?? 0) + (healthTimeline.healthMeasurementHistory?.length ?? 0)} registros`,
    },
  ];

  const domainCards: readonly DomainCard[] = [
    {
      id: 'exercise',
      title: 'Ejercicio',
      subtitle: 'Hoy',
      href: '/workouts',
      metrics: workoutMetrics,
    },
    {
      id: 'health',
      title: 'Salud',
      subtitle: 'Actividad reciente',
      href: '/health',
      metrics: healthMetrics,
    },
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

import { useHomeData } from './hooks/useHomeData';
import { ProtectedRoute } from '@/lib/auth/authClient';
import { Body, Caption, Card, TitleL, TitleM } from '@/ui/components';
import { Screen, Stack } from '@/ui/layout';
import { useTheme } from '@/ui/theme';
import { useRouter } from 'expo-router';
import { Alert, Pressable, View } from 'react-native';
import '../../global.css';

function HomeScreen() {
  const router = useRouter();
  const { colors } = useTheme();
  const { domainCards } = useHomeData();

  const openDomain = (card: { href?: string; title: string }) => {
    if (card.href) {
      router.push(card.href as any);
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

export default function HomeRoute() {
  return (
    <ProtectedRoute>
      <HomeScreen />
    </ProtectedRoute>
  );
}

import { useViewer } from '@/hooks/useViewer';
import { ProtectedRoute } from '@/lib/auth/authClient';
import { t } from '@/src/i18n';
import { Badge, Body, Button, Caption, Card, Section, TitleL, TitleM } from '@/ui/components';
import { Stack } from '@/ui/layout';
import { useTheme } from '@/ui/theme';
import { Image, ScrollView, View } from 'react-native';

function getInitials(name?: string | null, email?: string | null): string {
  const source = (name?.trim() || email?.trim() || '').toUpperCase();
  if (!source) return 'U';
  const words = source.split(/\s+/).filter(Boolean);
  if (words.length >= 2) return `${words[0][0]}${words[1][0]}`;
  return source.slice(0, 2);
}

function UserSettingsScreen() {
  const user = useViewer();
  const { themeName, setTheme, colors, tokens } = useTheme();

  if (!user) {
    return (
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.background }}>
        <Body>{t('user.loading_info')}</Body>
      </View>
    );
  }

  const initials = getInitials(user.name, user.email);

  const themes = [
    { id: 'pastel', label: t('settings.theme_pastel') },
    { id: 'mint', label: t('settings.theme_mint') },
    { id: 'sunset', label: t('settings.theme_sunset') },
  ] as const;

  return (
    <View style={{ flex: 1, backgroundColor: colors.background }}>
      <ScrollView
        style={{ flex: 1 }}
        contentContainerStyle={{ paddingHorizontal: 16, paddingTop: 16, paddingBottom: 28 }}
        keyboardShouldPersistTaps="handled"
      >
        <Stack space={16}>
          <Card>
            <View className="items-center gap-4">
              <View
                style={{
                  width: 92,
                  height: 92,
                  borderRadius: 46,
                  backgroundColor: colors.primarySoft,
                  alignItems: 'center',
                  justifyContent: 'center',
                  borderWidth: 1,
                  borderColor: colors.border,
                  overflow: 'hidden',
                }}
              >
                {user.image ? (
                  <Image
                    source={{ uri: user.image }}
                    style={{ width: 92, height: 92 }}
                    resizeMode="cover"
                  />
                ) : (
                  <TitleM color="primary">{initials}</TitleM>
                )}
              </View>

              <View className="items-center gap-1">
                <TitleL align="center">{t('user.greeting')} {user.name ?? ''}</TitleL>
                {user.email ? <Caption color="subtext" align="center">{user.email}</Caption> : null}
              </View>
            </View>
          </Card>

          <Section title={t('settings.theme_title')} subtitle={t('settings.theme_subtitle')}>
            <Stack space={12}>
              {themes.map((theme) => {
                const active = themeName === theme.id;

                return (
                  <Card key={theme.id}>
                    <View className="flex-row items-center justify-between gap-3">
                      <View className="flex-row items-center gap-2">
                        <View
                          style={{
                            width: 10,
                            height: 10,
                            borderRadius: 5,
                            backgroundColor: active ? colors.primary : colors.subtext,
                          }}
                        />
                        <Body>{theme.label}</Body>
                      </View>
                      {active ? <Badge label={t('settings.current_theme')} tone="primary" /> : null}
                    </View>
                    <Card.Actions style={{ marginTop: tokens.spacing[12] }}>
                      <Button
                        label={active ? t('settings.theme_active') : t('settings.apply_theme')}
                        variant={active ? 'secondary' : 'primary'}
                        disabled={active}
                        onPress={() => setTheme(theme.id)}
                      />
                    </Card.Actions>
                  </Card>
                );
              })}
            </Stack>
          </Section>
        </Stack>
      </ScrollView>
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

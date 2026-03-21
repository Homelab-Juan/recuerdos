import { useViewer } from '@/hooks/useViewer';
import { ProtectedRoute, useAuthClient } from '@/lib/auth/authClient';
import { useConvexMutation } from '@/lib/convex/mutations';
import { api } from '@/lib/convex/queries';
import { useCachedQuery } from '@/src/hooks/useCachedQuery';
import { t } from '@/src/i18n';
import { Body, Button, Caption, Card, Section, TitleL, TitleM } from '@/ui/components';
import { Stack } from '@/ui/layout';
import { useTheme } from '@/ui/theme';
import { themes, type ThemeName } from '@/ui/theme/themes';
import * as Clipboard from 'expo-clipboard';
import { useRouter } from 'expo-router';
import React from 'react';
import { Alert, Image, ScrollView, TouchableOpacity, View, useWindowDimensions } from 'react-native';

function getInitials(name?: string | null, email?: string | null): string {
  const source = (name?.trim() || email?.trim() || '').toUpperCase();
  if (!source) return 'U';
  const words = source.split(/\s+/).filter(Boolean);
  if (words.length >= 2) return `${words[0][0]}${words[1][0]}`;
  return source.slice(0, 2);
}

function UserSettingsScreen() {
  const user = useViewer();
  const router = useRouter();
  const { signOut } = useAuthClient();
  const { themeName, setTheme, colors, tokens } = useTheme();
  const { width } = useWindowDimensions();
  const ingestionSecret = useCachedQuery(api.users.getExternalIngestionSecret, {});
  const ensureIngestionSecret = useConvexMutation(api.users.ensureExternalIngestionSecret);
  const regenerateIngestionSecret = useConvexMutation(api.users.regenerateExternalIngestionSecret);
  const [isGeneratingSecret, setIsGeneratingSecret] = React.useState(false);
  const [isRegeneratingSecret, setIsRegeneratingSecret] = React.useState(false);
  const [isSigningOut, setIsSigningOut] = React.useState(false);

  React.useEffect(() => {
    if (ingestionSecret !== null && ingestionSecret !== undefined) return;
    if (isGeneratingSecret) return;
    setIsGeneratingSecret(true);
    void ensureIngestionSecret({}).finally(() => setIsGeneratingSecret(false));
  }, [ensureIngestionSecret, ingestionSecret, isGeneratingSecret]);

  if (!user) {
    return (
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.background }}>
        <Body>{t('user.loading_info')}</Body>
      </View>
    );
  }

  const initials = getInitials(user.name, user.email);

  const themeOptions = [
    { id: 'pastel', label: t('settings.theme_pastel') },
    { id: 'mint', label: t('settings.theme_mint') },
    { id: 'sunset', label: t('settings.theme_sunset') },
  ] as const;
  const columnCount = width >= 390 ? 3 : 2;
  const tileWidth = columnCount === 3 ? '31.5%' : '48.5%';

  const handleCopySecret = async () => {
    if (!ingestionSecret) return;
    await Clipboard.setStringAsync(ingestionSecret);
    Alert.alert(t('settings.external_secret_copied_title'), t('settings.external_secret_copied_message'));
  };

  const handleRegenerateSecret = () => {
    Alert.alert(
      t('settings.external_secret_regenerate_title'),
      t('settings.external_secret_regenerate_message'),
      [
        { text: t('common.cancel'), style: 'cancel' },
        {
          text: t('settings.external_secret_regenerate_action'),
          style: 'destructive',
          onPress: () => {
            setIsRegeneratingSecret(true);
            void regenerateIngestionSecret({})
              .then(() => {
                Alert.alert(
                  t('settings.external_secret_regenerated_title'),
                  t('settings.external_secret_regenerated_message'),
                );
              })
              .finally(() => setIsRegeneratingSecret(false));
          },
        },
      ],
    );
  };

  const handleSignOut = async () => {
    setIsSigningOut(true);
    try {
      await signOut();
      router.replace('/auth/signin');
    } finally {
      setIsSigningOut(false);
    }
  };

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

          <Section title={t('settings.theme_title')}>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
              {themeOptions.map((theme) => {
                const active = themeName === theme.id;
                const preview = themes[theme.id as ThemeName].colors;

                return (
                  <TouchableOpacity
                    key={theme.id}
                    onPress={() => setTheme(theme.id)}
                    activeOpacity={0.9}
                    style={{
                      width: tileWidth,
                      borderWidth: 1,
                      borderColor: active ? colors.primary : colors.border,
                      borderRadius: tokens.radius.lg,
                      backgroundColor: active ? colors.primarySoft : colors.card,
                      paddingHorizontal: 10,
                      paddingVertical: 10,
                      minHeight: 94,
                      justifyContent: 'space-between',
                    }}
                  >
                    <View className="flex-row items-center justify-between gap-2">
                      <Body style={{ fontWeight: '700', color: active ? colors.primary : colors.text }}>{theme.label}</Body>
                    </View>

                    <View className="flex-row items-center gap-2" style={{ marginTop: 10 }}>
                      {[preview.primary, preview.success, preview.danger].map((tone, index) => (
                        <View
                          key={`${theme.id}-${index}`}
                          style={{
                            width: 14,
                            height: 14,
                            borderRadius: 7,
                            backgroundColor: tone,
                            borderWidth: 1,
                            borderColor: preview.border,
                          }}
                        />
                      ))}
                    </View>

                    <View
                      style={{
                        marginTop: 10,
                        height: 8,
                        borderRadius: 999,
                        backgroundColor: preview.background,
                        borderWidth: 1,
                        borderColor: preview.border,
                      }}
                    >
                      <View
                        style={{
                          width: '52%',
                          height: '100%',
                          borderRadius: 999,
                          backgroundColor: preview.primary,
                        }}
                      />
                    </View>
                  </TouchableOpacity>
                );
              })}
            </View>
          </Section>

          <Section
            title={t('settings.external_secret_title')}
          >
            <Card>
              <Card.Content>
                <Stack space={12}>
                  <Caption color="subtext">{t('settings.external_secret_description')}</Caption>
                  <View
                    style={{
                      borderWidth: 1,
                      borderColor: colors.border,
                      borderRadius: tokens.radius.md,
                      backgroundColor: colors.card,
                      paddingHorizontal: 12,
                      paddingVertical: 10,
                    }}
                  >
                    <Body style={{ fontFamily: 'monospace' }}>
                      {ingestionSecret ?? t('settings.external_secret_loading')}
                    </Body>
                  </View>
                  <Caption color="danger">{t('settings.external_secret_private_warning')}</Caption>
                </Stack>
              </Card.Content>
              <Card.Actions style={{ flexDirection: 'column', alignItems: 'stretch', gap: 10 }}>
                <View style={{ flexDirection: 'row', alignItems: 'stretch', gap: 10 }}>
                  <View style={{ flex: 1 }}>
                    <Button
                      label={t('settings.external_secret_copy')}
                      variant="primary"
                      onPress={() => void handleCopySecret()}
                      disabled={!ingestionSecret || isGeneratingSecret || isRegeneratingSecret}
                    />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Button
                      label={t('settings.external_secret_regenerate_action')}
                      variant="danger"
                      onPress={handleRegenerateSecret}
                      disabled={isGeneratingSecret || isRegeneratingSecret}
                    />
                  </View>
                </View>
              </Card.Actions>
            </Card>
          </Section>

          <Button
            label={t('auth.sign_out')}
            variant="danger"
            onPress={() => void handleSignOut()}
            disabled={isSigningOut}
          />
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

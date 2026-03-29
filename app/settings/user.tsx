import { useViewer } from '@/hooks/useViewer';
import { ProtectedRoute, useAuthClient } from '@/lib/auth/authClient';
import { useConvexMutation } from '@/lib/convex/mutations';
import { api } from '@/lib/convex/queries';
import { useCachedQuery } from '@/src/hooks/useCachedQuery';
import { t } from '@/src/i18n';
import { Body, Button, Caption, Section, ThemedCard, ThemedFrame, TitleL, TitleM } from '@/ui/components';
import { Stack } from '@/ui/layout';
import { useTheme } from '@/ui/theme';
import { themes } from '@/ui/theme/themes';
import { V } from '@/ui/theme/victorianTokens';
import { OvalFrame } from '@/ui/victorian';
import * as Clipboard from 'expo-clipboard';
import { useRouter } from 'expo-router';
import React from 'react';
import { Alert, Image, ScrollView, View } from 'react-native';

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
  const { colors, tokens, themeName, setTheme, availableThemes } = useTheme();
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
          <ThemedFrame>
            <View className="items-center gap-4">
              <OvalFrame size={92}>
                {user.image ? (
                  <Image
                    source={{ uri: user.image }}
                    style={{ width: 76, height: 102, borderRadius: 44 }}
                    resizeMode="cover"
                  />
                ) : (
                  <TitleM color="primary">{initials}</TitleM>
                )}
              </OvalFrame>

              <View className="items-center gap-1">
                <TitleL align="center">{t('user.greeting')} {user.name ?? ''}</TitleL>
                {user.email ? <Caption color="subtext" align="center">{user.email}</Caption> : null}
              </View>
            </View>
          </ThemedFrame>

          <Section title={t('settings.theme_title')}>
            <ThemedCard>
              <Stack space={12}>
                {availableThemes.map((name) => {
                  const theme = themes[name];
                  const isActive = name === themeName;

                  return (
                    <View
                      key={name}
                      style={{
                        backgroundColor: theme.colors.card,
                        borderRadius: 12,
                        padding: 16,
                        borderWidth: 1.5,
                        borderColor: isActive ? colors.primary : colors.border,
                      }}
                    >
                      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 }}>
                        <Body style={{ fontWeight: '700', color: colors.text }}>
                          {t(`settings.theme_${name}` as never)}
                        </Body>
                        {isActive ? (
                          <Caption color="primary" style={{ fontWeight: '600' }}>{t('settings.theme_active')}</Caption>
                        ) : null}
                      </View>
                      <View className="flex-row items-center gap-2" style={{ marginBottom: 12 }}>
                        {theme.palette.map((tone, index) => (
                          <View
                            key={index}
                            style={{
                              width: 16,
                              height: 16,
                              borderRadius: 8,
                              backgroundColor: tone,
                              borderWidth: 1.5,
                              borderColor: colors.border,
                            }}
                          />
                        ))}
                        <View style={{ width: 1, height: 16, backgroundColor: colors.border, marginHorizontal: 4, opacity: 0.4 }} />
                        <View
                          style={{
                            width: 16,
                            height: 16,
                            borderRadius: 8,
                            backgroundColor: theme.colors.actionEdit,
                            borderWidth: 1.5,
                            borderColor: colors.border,
                          }}
                        />
                        <View
                          style={{
                            width: 16,
                            height: 16,
                            borderRadius: 8,
                            backgroundColor: theme.colors.actionDelete,
                            borderWidth: 1.5,
                            borderColor: colors.border,
                          }}
                        />
                      </View>
                      {!isActive ? (
                        <Button
                          label={t('settings.apply_theme')}
                          variant="edit"
                          onPress={() => setTheme(name)}
                        />
                      ) : (
                        <View
                          style={{
                            height: 8,
                            borderRadius: 999,
                            backgroundColor: theme.colors.accentSoft,
                            borderWidth: 1.5,
                            borderColor: colors.border,
                          }}
                        >
                          <View
                            style={{
                              width: '100%',
                              height: '100%',
                              borderRadius: 999,
                              backgroundColor: theme.colors.primary,
                            }}
                          />
                        </View>
                      )}
                    </View>
                  );
                })}
              </Stack>
            </ThemedCard>
          </Section>

          <Section
            title={t('settings.external_secret_title')}
          >
            <ThemedCard>
              <Stack space={12}>
                <Caption color="subtext">{t('settings.external_secret_description')}</Caption>
                <View
                  style={{
                    borderWidth: 1.5,
                    borderColor: V.gold,
                    borderRadius: tokens.radius.md,
                    backgroundColor: V.creamLight,
                    paddingHorizontal: 12,
                    paddingVertical: 10,
                  }}
                >
                  <Body style={{ fontFamily: 'monospace' }}>
                    {ingestionSecret ?? t('settings.external_secret_loading')}
                  </Body>
                </View>
                <Caption color="danger">{t('settings.external_secret_private_warning')}</Caption>
                <View style={{ flexDirection: 'row', alignItems: 'stretch', gap: 10 }}>
                  <View style={{ flex: 1 }}>
                    <Button
                      label={t('settings.external_secret_copy')}
                      variant="edit"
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
              </Stack>
            </ThemedCard>
          </Section>

          <ThemedCard>
            <Button
              label={t('auth.sign_out')}
              variant="danger"
              onPress={() => void handleSignOut()}
              disabled={isSigningOut}
            />
          </ThemedCard>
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

import { t } from '@/i18n';
import { Body, Button, Section, ThemedCard, ThemedFrame, TitleM } from '@/ui/components';
import { Stack } from '@/ui/layout';
import { useTheme } from '@/ui/theme';
import { ScrollView, View } from 'react-native';
import { IngestionSecretCard } from './components/IngestionSecretCard';
import { ProfileCard } from './components/ProfileCard';
import { ThemeSelector } from './components/ThemeSelector';
import { useUserSettings } from './hooks/useUserSettings';

export function SettingsScreen() {
  const { colors, themeName, setTheme, availableThemes } = useTheme();
  const {
    user,
    initials,
    isSigningOut,
    handleSignOut,
    ingestionSecret,
    isGeneratingSecret,
    isRegeneratingSecret,
    copySecret,
    regenerateSecret,
    runMigration,
    migrateIngestionSecrets,
    migrateIngestionLogs,
    migrateUserTrackers,
  } = useUserSettings();

  if (!user) {
    return (
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.background }}>
        <Body>{t('user.loading_info')}</Body>
      </View>
    );
  }

  return (
    <View style={{ flex: 1, backgroundColor: colors.background }}>
      <ScrollView
        style={{ flex: 1 }}
        contentContainerStyle={{ paddingHorizontal: 16, paddingTop: 16, paddingBottom: 28 }}
        keyboardShouldPersistTaps="handled"
      >
        <Stack space={16}>
          <ThemedFrame>
            <ProfileCard
              name={user.name}
              email={user.email}
              image={user.image}
              initials={initials}
            />
          </ThemedFrame>

          <Section title={t('settings.theme_title')}>
            <ThemedCard>
              <ThemeSelector
                currentTheme={themeName}
                availableThemes={availableThemes}
                onThemeChange={setTheme}
              />
            </ThemedCard>
          </Section>

          <Section title={t('settings.external_secret_title')}>
            <ThemedCard>
              <IngestionSecretCard
                secret={ingestionSecret}
                isGenerating={isGeneratingSecret}
                isRegenerating={isRegeneratingSecret}
                onCopy={() => void copySecret()}
                onRegenerate={regenerateSecret}
              />
            </ThemedCard>
          </Section>

          <Section title="Developer">
            <ThemedCard>
              <Stack space={12}>
                <TitleM>Data Migrations</TitleM>
                <Button
                  label="1. Migrar ingestion_secrets"
                  variant="secondary"
                  fullWidth={false}
                  onPress={() => runMigration(
                    'Migrar ingestion secrets',
                    'Copia userIngestionSecrets → ingestion_secrets.',
                    () => migrateIngestionSecrets({}) as Promise<Record<string, unknown>>,
                  )}
                />
                <Button
                  label="2. Migrar ingestion_logs"
                  variant="secondary"
                  fullWidth={false}
                  onPress={() => runMigration(
                    'Migrar ingestion logs',
                    'Copia ingestionRequestLogs → ingestion_logs.',
                    () => migrateIngestionLogs({}) as Promise<Record<string, unknown>>,
                  )}
                />
                <Button
                  label="3. Migrar userTrackers → health_trackers"
                  variant="secondary"
                  fullWidth={false}
                  onPress={() => runMigration(
                    'Migrar health trackers',
                    'Copia userTrackers a health_trackers y actualiza trackerGoals.',
                    () => migrateUserTrackers({}) as Promise<Record<string, unknown>>,
                  )}
                />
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

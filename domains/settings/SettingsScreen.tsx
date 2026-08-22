import { t } from '@/i18n';
import { Body, Button, Section, SwipeableTabs, ThemedCard, ThemedFrame } from '@/shared/ui/components';
import { Stack } from '@/shared/ui/layout';
import { useTheme } from '@/shared/ui/theme';
import { useConfirm } from '@/shared/ui/components/sheets/ConfirmDialogProvider';
import { ScrollView, View } from 'react-native';
import { ExportDatabaseCard } from './components/ExportDatabaseCard';
import { IngestionSecretCard } from './components/IngestionSecretCard';
import { ModelManagementSection } from './components/ModelManagementSection';
import { ProfileCard } from './components/ProfileCard';
import { SyncLogsCard } from './components/SyncLogsCard';
import { SyncStatusIndicator } from './components/SyncStatusIndicator';
import { ThemeSelector } from './components/ThemeSelector';
import { useUserSettings } from './hooks/useUserSettings';

export function SettingsScreen() {
  const { showConfirm } = useConfirm();
  const { colors, themeName, setTheme, availableThemes } = useTheme();
  const { user, initials, isSigningOut, handleSignOut, ingestionSecret, isGeneratingSecret, isRegeneratingSecret, copySecret, regenerateSecret } = useUserSettings();

  if (!user) {
    return (
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.background }}>
        <Body>{t('user.loading_info')}</Body>
      </View>
    );
  }

  return (
    <View style={{ flex: 1, backgroundColor: colors.background }}>
      <SwipeableTabs initialIndex={0}>
        <SwipeableTabs.Screen title={t('settings.general_tab')}>
          <ScrollView style={{ flex: 1 }} contentContainerStyle={{ paddingHorizontal: 16, paddingTop: 16, paddingBottom: 28 }} keyboardShouldPersistTaps="handled">
            <SyncStatusIndicator />
            <Stack space={16}>
              <ThemedFrame>
                <ProfileCard name={user.name} email={user.email} image={user.image} initials={initials} />
              </ThemedFrame>
              <Section title={t('settings.theme_title')}>
                <ThemedCard>
                  <ThemeSelector currentTheme={themeName} availableThemes={availableThemes} onThemeChange={(theme) => setTheme(theme as any)} />
                </ThemedCard>
              </Section>
              <Section title={t('settings.external_secret_title')}>
                <ThemedCard>
                  <IngestionSecretCard secret={ingestionSecret} isGenerating={isGeneratingSecret} isRegenerating={isRegeneratingSecret} onCopy={() => void copySecret()} onRegenerate={regenerateSecret} />
                </ThemedCard>
              </Section>
              <Section title={t('settings.export_db_title')}>
                <ThemedCard>
                  <ExportDatabaseCard />
                </ThemedCard>
              </Section>
              <Section title={t('settings.sync_logs_title')}>
                <ThemedCard>
                  <SyncLogsCard />
                </ThemedCard>
              </Section>
              <ThemedCard>
                <Button label={t('auth.sign_out')} variant="danger" onPress={() => {
                  showConfirm({
                    title: t('auth.sign_out_confirm_title'),
                    message: t('auth.sign_out_confirm_message'),
                    confirmLabel: t('auth.sign_out'),
                    destructive: true,
                    onConfirm: () => void handleSignOut(),
                  });
                }} disabled={isSigningOut} />
              </ThemedCard>
            </Stack>
          </ScrollView>
        </SwipeableTabs.Screen>
        <SwipeableTabs.Screen title={t('settings.ai_models_tab')}>
          <ScrollView style={{ flex: 1 }} contentContainerStyle={{ paddingHorizontal: 16, paddingTop: 16, paddingBottom: 28 }} keyboardShouldPersistTaps="handled">
            <ModelManagementSection />
          </ScrollView>
        </SwipeableTabs.Screen>
      </SwipeableTabs>
    </View>
  );
}

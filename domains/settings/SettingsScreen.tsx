import { t } from '@/i18n';
import { Body, Button, ListItem, ScreenSkeleton, Section, SwipeableTabs, ThemedCard, ThemedFrame } from '@/shared/ui/components';
import { useRouter } from 'expo-router';
import { ChevronRight } from 'lucide-react-native';
import { Stack } from '@/shared/ui/layout';
import { useTheme } from '@/shared/ui/theme';
import { useResponsiveLayout, useWideLayout } from '@/shared/hooks';
import { createTabState } from '@/shared/navigation/tabState';
import { useUrlTab } from '@/shared/navigation/useUrlTab';
import { useConfirm } from '@/shared/ui/components/sheets/ConfirmDialogProvider';
import { ScrollView, StyleSheet, View } from 'react-native';
import { ExportDatabaseCard } from './components/ExportDatabaseCard';
import { IngestionSecretCard } from './components/IngestionSecretCard';
import { ModelManagementSection } from './components/ModelManagementSection';
import { ProfileCard } from './components/ProfileCard';
import { SyncLogsCard } from './components/SyncLogsCard';
import { SyncStatusIndicator } from './components/SyncStatusIndicator';
import { ThemeSelector } from './components/ThemeSelector';
import { useUserSettings } from './hooks/useUserSettings';

const SETTINGS_TABS = createTabState({
  slugs: ['general', 'models'],
  defaultSlug: 'general',
});

export function SettingsScreen() {
  const router = useRouter();
  const { showConfirm } = useConfirm();
  const { colors, themeName, setTheme, availableThemes } = useTheme();
  const { user, initials, isSigningOut, handleSignOut, ingestionSecret, isGeneratingSecret, isRegeneratingSecret, copySecret, regenerateSecret } = useUserSettings();
  const { activeIndex, handleChangeTab } = useUrlTab(SETTINGS_TABS, '/settings/user');
  // Desktop renders the general tab in a two-column layout
  // (profile/theme/secret | export/sync-logs/sign-out); narrow
  // viewports keep the stacked summary. Large-font mode keeps the
  // full stacked content on either width.
  const { singleColumn } = useResponsiveLayout();
  const wide = useWideLayout();
  const isDesktop = wide && !singleColumn;

  if (!user) {
    return <ScreenSkeleton rows={4} />;
  }

  const profileColumn = (
    <Stack space={16}>
      <ThemedFrame>
        <ProfileCard name={user.name} email={user.email} image={user.image} initials={initials} />
      </ThemedFrame>
      <Section title={t('settings.theme_title')}>
        <ThemedCard>
          <ThemeSelector currentTheme={themeName} availableThemes={availableThemes} onThemeChange={(theme) => setTheme(theme as any)} />
        </ThemedCard>
      </Section>
      <Section title={t('ai_settings.title')} subtitle={t('ai_settings.subtitle')}>
        <ThemedCard>
          <ListItem
            title={t('ai_settings.engine_title')}
            subtitle={t('ai_settings.privacy_now_label')}
            trailing={<ChevronRight size={18} color={colors.subtext} />}
            onPress={() => router.push('/settings/ai')}
            testID="settings-ai-link"
          />
        </ThemedCard>
      </Section>
      <Section title={t('settings.external_secret_title')}>
        <ThemedCard>
          <IngestionSecretCard secret={ingestionSecret} isGenerating={isGeneratingSecret} isRegenerating={isRegeneratingSecret} onCopy={() => void copySecret()} onRegenerate={regenerateSecret} />
        </ThemedCard>
      </Section>
    </Stack>
  );

  const syncColumn = (
    <Stack space={16}>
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
  );

  return (
    <View style={{ flex: 1, backgroundColor: colors.background }}>
      <SwipeableTabs activeIndex={activeIndex} onChangeTab={handleChangeTab}>
        <SwipeableTabs.Screen title={t('settings.general_tab')}>
          <ScrollView style={{ flex: 1 }} contentContainerStyle={{ paddingHorizontal: 16, paddingTop: 16, paddingBottom: 28 }} keyboardShouldPersistTaps="handled">
            <SyncStatusIndicator />
            {isDesktop ? (
              <View style={styles.desktopRow}>
                <View style={styles.desktopColumn}>{profileColumn}</View>
                <View style={styles.desktopColumn}>{syncColumn}</View>
              </View>
            ) : (
              <Stack space={16}>
                {profileColumn}
                {syncColumn}
              </Stack>
            )}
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

const styles = StyleSheet.create({
  desktopRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 16,
  },
  desktopColumn: {
    flex: 1,
  },
});

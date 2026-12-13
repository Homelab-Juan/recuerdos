import {
  Alert,
  Anchor,
  Badge,
  Box,
  Button,
  Card,
  Group,
  SegmentedControl,
  Stack,
  Text,
  Title,
  useMantineColorScheme,
} from '@mantine/core';
import { t, type CopyKey } from '../copy/en';
import type { SessionState } from '../auth/client';
import { HouseholdPanel } from '../auth/HouseholdPanel';
import { HealthDeviceSettings } from '../health/HealthDevicePanel';
import type { FinanceSyncStatus } from '../finance/store';

/**
 * Global Settings page (redesign task 10, SPEC Global Settings):
 * left section list (anchors) + Household / Appearance /
 * This device / Account cards. Domain-specific settings never live
 * here (finance taxonomy → task 14, health device → task 18; the
 * health device card remains below temporarily until task 18).
 */
const SECTIONS: { id: string; labelKey: CopyKey }[] = [
  { id: 'settings-household', labelKey: 'settings.household' },
  { id: 'settings-appearance', labelKey: 'settings.appearance' },
  { id: 'settings-device', labelKey: 'device.thisDevice' },
  { id: 'settings-account', labelKey: 'settings.account' },
];

function SectionNav({ vertical }: { vertical: boolean }) {
  return (
    <Group
      gap="sm"
      wrap="nowrap"
      style={vertical ? { flexDirection: 'column', alignItems: 'flex-start' } : undefined}
      aria-label={t('settings.title')}
    >
      {SECTIONS.map((section) => (
        <Anchor
          key={section.id}
          href={`#${section.id}`}
          size="sm"
          fw={500}
          style={{ color: 'var(--rz-text-soft)', textDecoration: 'none', whiteSpace: 'nowrap' }}
        >
          {t(section.labelKey)}
        </Anchor>
      ))}
    </Group>
  );
}

function AppearanceCard() {
  const { colorScheme, setColorScheme } = useMantineColorScheme();
  return (
    <Card withBorder padding="md" data-testid="settings-section-appearance">
      <Stack gap="sm">
        <Text fw={600}>{t('settings.appearance')}</Text>
        <SegmentedControl
          aria-label={t('theme.label')}
          data-testid="theme-switch"
          value={colorScheme}
          onChange={(v) => setColorScheme(v as 'light' | 'dark' | 'auto')}
          data={[
            { value: 'light', label: t('theme.light') },
            { value: 'dark', label: t('theme.dark') },
            { value: 'auto', label: t('theme.auto') },
          ]}
        />
      </Stack>
    </Card>
  );
}

function ThisDeviceCard({ syncStatus }: { syncStatus: FinanceSyncStatus | null }) {
  return (
    <Card withBorder padding="md" data-testid="settings-section-device">
      <Stack gap="sm">
        <Text fw={600}>{t('device.thisDevice')}</Text>
        {syncStatus ? (
          <>
            <Group gap="xs" data-testid="settings-sync-status">
              <Badge
                style={
                  syncStatus.online
                    ? { backgroundColor: 'var(--rz-chip-ok-bg)', color: 'var(--rz-chip-ok-fg)' }
                    : {
                        backgroundColor: 'var(--rz-danger-bg)',
                        color: 'var(--rz-danger-fg)',
                        border: '1px solid var(--rz-danger-border)',
                      }
                }
                data-testid="settings-connectivity"
              >
                {syncStatus.online ? t('device.online') : t('device.offline')}
              </Badge>
              <Badge
                style={{ backgroundColor: 'var(--rz-surface-2)', color: 'var(--rz-text-soft)' }}
                data-testid="settings-pending"
              >
                {t('device.queued', { count: syncStatus.queued })}
              </Badge>
              {syncStatus.syncInAnotherTab && (
                <Badge
                  style={{
                    backgroundColor: 'var(--rz-chip-purple-bg)',
                    color: 'var(--rz-chip-purple-fg)',
                  }}
                >
                  {t('device.otherTab')}
                </Badge>
              )}
            </Group>
            {syncStatus.storageWarning && (
              <Alert color="yellow" data-testid="settings-storage-warning">
                {syncStatus.storageWarning}
              </Alert>
            )}
          </>
        ) : (
          <Text size="sm" c="dimmed">
            {t('device.checking')}
          </Text>
        )}
      </Stack>
    </Card>
  );
}

export function GlobalSettingsPage({
  session,
  syncStatus,
  onLogoutClick,
  onSessionExpired,
}: {
  session: SessionState;
  syncStatus: FinanceSyncStatus | null;
  onLogoutClick: () => void;
  onSessionExpired: (reason: string) => void;
}) {
  const sectionStyle = { scrollMarginTop: 72 } as const;

  return (
    <Stack gap="md" data-testid="settings-panel">
      <Title order={1}>{t('settings.title')}</Title>
      {/* Mobile: anchor row on top */}
      <Box hiddenFrom="sm">
        <SectionNav vertical={false} />
      </Box>
      <Group align="flex-start" gap="lg" wrap="nowrap">
        {/* Desktop: left section list */}
        <Box visibleFrom="sm" style={{ width: 200, flex: 'none', position: 'sticky', top: 72 }}>
          <SectionNav vertical />
        </Box>
        <Stack gap="md" style={{ flex: 1, minWidth: 0 }}>
          <div id="settings-household" data-testid="settings-section-household" style={sectionStyle}>
            <HouseholdPanel
              key={`${session.user?.id ?? ''}:${session.household?.id ?? ''}`}
              session={session}
              onSessionExpired={onSessionExpired}
            />
          </div>
          <div id="settings-appearance" style={sectionStyle}>
            <AppearanceCard />
          </div>
          <div id="settings-device" style={sectionStyle}>
            <ThisDeviceCard syncStatus={syncStatus} />
          </div>
          <Card withBorder padding="md" id="settings-account" data-testid="settings-section-account">
            <Stack gap="sm">
              <Text fw={600}>{t('settings.account')}</Text>
              <Text size="sm">
                {t('account.signedInAs', { name: session.user?.loginName ?? '' })}
              </Text>
              <Group>
                <Button
                  variant="light"
                  color="red"
                  data-testid="settings-logout-btn"
                  onClick={onLogoutClick}
                >
                  {t('auth.logout')}
                </Button>
              </Group>
            </Stack>
          </Card>
          {/* TODO(task 18): health device settings move to /health/settings. */}
          <HealthDeviceSettings
            key={`${session.user?.id ?? ''}:${session.household?.id ?? ''}`}
            onSessionExpired={onSessionExpired}
          />
        </Stack>
      </Group>
    </Stack>
  );
}

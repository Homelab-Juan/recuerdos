import { Stack, Title } from '@mantine/core';
import { t } from '../../copy/en';
import { HealthDeviceSettings } from '../HealthDevicePanel';

/**
 * Health Settings page (redesign task 18): paired-scale status card,
 * Pair a new scale card, and a separate Danger zone card (revoke
 * behind confirmation) — composed by HealthDeviceSettings /
 * HealthDevicePanel with all existing testids and behavior intact.
 */
export function HealthSettingsPage({
  onSessionExpired,
}: {
  onSessionExpired: (reason: string) => void;
}) {
  return (
    <Stack gap="md" data-testid="health-settings-panel">
      <Title order={1}>{t('nav.healthSettings')}</Title>
      <HealthDeviceSettings onSessionExpired={onSessionExpired} />
    </Stack>
  );
}

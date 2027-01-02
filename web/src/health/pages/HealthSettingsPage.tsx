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
    <div className="rz-stack" data-testid="health-settings-panel">
      <div className="rz-page-head">
        <div>
          <h1 className="rz-page-title">{t('nav.healthSettings')}</h1>
          <p className="rz-page-sub">Pair your scale, connect OKOK, and manage device access.</p>
        </div>
      </div>
      <HealthDeviceSettings onSessionExpired={onSessionExpired} />
    </div>
  );
}

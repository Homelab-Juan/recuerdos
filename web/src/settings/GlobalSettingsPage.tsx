import {
  Alert,
  Badge,
  Button,
  SegmentedControl,
  useMantineColorScheme,
} from '@mantine/core';
import { t, type CopyKey } from '../copy/en';
import type { SessionState } from '../auth/client';
import { HouseholdPanel } from '../auth/HouseholdPanel';
import type { FinanceSyncStatus } from '../finance/store';

/**
 * Global Settings page (redesign task 10, SPEC Global Settings):
 * section navigation (sticky column on desktop, wrapping anchors on
 * mobile) plus Household / Appearance / This device / Account panels.
 * Domain-specific settings live on their domain pages (finance
 * taxonomy, health device, training connection).
 */
const SECTIONS: { id: string; labelKey: CopyKey }[] = [
  { id: 'settings-household', labelKey: 'settings.household' },
  { id: 'settings-appearance', labelKey: 'settings.appearance' },
  { id: 'settings-device', labelKey: 'device.thisDevice' },
  { id: 'settings-account', labelKey: 'settings.account' },
];

function SectionNav() {
  return (
    <nav className="rz-subnav" aria-label={t('settings.title')}>
      {SECTIONS.map((section) => (
        <a key={section.id} href={`#${section.id}`}>
          {t(section.labelKey)}
        </a>
      ))}
    </nav>
  );
}

function AppearancePanel() {
  const { colorScheme, setColorScheme } = useMantineColorScheme();
  return (
    <section
      className="rz-panel rz-section-anchor"
      id="settings-appearance"
      data-testid="settings-section-appearance"
    >
      <div className="rz-panel-head">
        <h2 className="rz-section-title">{t('settings.appearance')}</h2>
      </div>
      <div className="rz-setting-row">
        <div className="rz-row-main">
          <span className="rz-row-title">{t('theme.label')}</span>
          <span className="rz-row-meta rz-meta-wrap">{t('settings.appearanceHint')}</span>
        </div>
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
      </div>
    </section>
  );
}

function ThisDevicePanel({ syncStatus }: { syncStatus: FinanceSyncStatus | null }) {
  return (
    <section
      className="rz-panel rz-section-anchor"
      id="settings-device"
      data-testid="settings-section-device"
    >
      <div className="rz-panel-head">
        <h2 className="rz-section-title">{t('device.thisDevice')}</h2>
      </div>
      <p className="rz-panel-sub">{t('device.hint')}</p>
      {syncStatus ? (
        <>
          <div className="rz-status-chips" data-testid="settings-sync-status">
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
          </div>
          {syncStatus.storageWarning && (
            <Alert color="yellow" mt="sm" data-testid="settings-storage-warning">
              {syncStatus.storageWarning}
            </Alert>
          )}
        </>
      ) : (
        <p className="rz-panel-sub rz-panel-note">{t('device.checking')}</p>
      )}
    </section>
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
  return (
    <div className="rz-stack" data-testid="settings-panel">
      <header className="rz-page-head">
        <div>
          <h1 className="rz-page-title">{t('settings.title')}</h1>
          <p className="rz-page-sub">{t('settings.sub')}</p>
        </div>
      </header>
      <div className="rz-settings-layout">
        <SectionNav />
        <div className="rz-stack">
          <div
            className="rz-section-anchor"
            id="settings-household"
            data-testid="settings-section-household"
          >
            <HouseholdPanel
              key={`${session.user?.id ?? ''}:${session.household?.id ?? ''}`}
              session={session}
              onSessionExpired={onSessionExpired}
            />
          </div>
          <AppearancePanel />
          <ThisDevicePanel syncStatus={syncStatus} />
          <section
            className="rz-panel rz-section-anchor"
            id="settings-account"
            data-testid="settings-section-account"
          >
            <div className="rz-panel-head">
              <h2 className="rz-section-title">{t('settings.account')}</h2>
            </div>
            <p className="rz-panel-sub">{t('settings.accountHint')}</p>
            <div className="rz-setting-row rz-account-row-settings">
              <div className="rz-row-main">
                <span className="rz-row-title">
                  {t('account.signedInAs', { name: session.user?.loginName ?? '' })}
                </span>
                {session.household?.name && (
                  <span className="rz-row-meta">{session.household.name}</span>
                )}
              </div>
              <Button
                variant="light"
                color="red"
                data-testid="settings-logout-btn"
                onClick={onLogoutClick}
              >
                {t('auth.logout')}
              </Button>
            </div>
          </section>
          {/* Health device settings live on /health/settings. */}
        </div>
      </div>
    </div>
  );
}

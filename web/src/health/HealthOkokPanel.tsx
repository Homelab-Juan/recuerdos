import { useCallback, useEffect, useState } from 'react';
import { Alert, Button, PasswordInput, Select, TextInput } from '@mantine/core';
import { ApiError } from '../auth/client';
import {
  fetchOkokLinkStatus,
  linkOkok,
  previewOkokRoles,
  syncOkok,
  unlinkOkok,
  type OkokLinkStatus,
  type OkokRoleInfo,
  type OkokSyncCounts,
} from './api';
import { formatInstantInViewerZone } from './time';
import { t } from '../copy/en';
import { useHealthDataContext } from './HealthDataProvider';

/**
 * OkOK cloud settings card (ADR 0016): manual link + sync beside
 * the openScale pairing card. The OkOK password lives only in this
 * component's transient state (cleared after a successful link and
 * on unmount) and is sent to the server over the session-authenticated
 * API — it is never written to browser storage, URLs, or logs here.
 */
export function HealthOkokPanel({
  onSessionExpired,
  onSyncComplete,
}: {
  onSessionExpired: (reason: string) => void;
  onSyncComplete?: () => void;
}) {
  // This panel only ever mounts inside HealthDataProvider
  // (HealthSettingsPage), so the context is always present: after
  // a sync the provider's events/series must refresh immediately,
  // or Summary/Measurements/Trends keep showing pre-sync data.
  const { refresh } = useHealthDataContext();
  const [status, setStatus] = useState<OkokLinkStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [roles, setRoles] = useState<OkokRoleInfo[] | null>(null);
  const [roleId, setRoleId] = useState<string | null>(null);
  const [lastSync, setLastSync] = useState<OkokSyncCounts | null>(null);
  const [disconnectArmed, setDisconnectArmed] = useState(false);

  const handleError = useCallback(
    (e: unknown) => {
      if (e instanceof ApiError && e.status === 401) {
        onSessionExpired('Your session has expired or was revoked. Please log in again.');
        return;
      }
      setError(e instanceof Error ? e.message : 'Request failed.');
    },
    [onSessionExpired],
  );

  const reload = useCallback(() => {
    fetchOkokLinkStatus()
      .then((s) => {
        setStatus(s);
        setError(null);
      })
      .catch(handleError)
      .finally(() => setLoading(false));
  }, [handleError]);

  useEffect(() => {
    reload();
  }, [reload]);

  const preview = () => {
    setBusy(true);
    setError(null);
    void previewOkokRoles(email.trim(), password)
      .then((rs) => {
        setRoles(rs);
        setRoleId(rs.length === 1 ? String(rs[0].roleId) : null);
        if (rs.length === 0) setError('No profiles were found in that OKOK account.');
      })
      .catch(handleError)
      .finally(() => setBusy(false));
  };

  const connect = () => {
    if (!roleId) return;
    setBusy(true);
    setError(null);
    void linkOkok(email.trim(), password, Number(roleId))
      .then((s) => {
        setStatus(s);
        setPassword('');
        setRoles(null);
        setRoleId(null);
      })
      .catch(handleError)
      .finally(() => setBusy(false));
  };

  const sync = () => {
    setSyncing(true);
    setError(null);
    setLastSync(null);
    void syncOkok()
      .then((counts) => {
        setLastSync(counts);
        reload();
        onSyncComplete?.();
        void refresh();
      })
      .catch(handleError)
      .finally(() => setSyncing(false));
  };

  const disconnect = () => {
    setBusy(true);
    setError(null);
    void unlinkOkok()
      .then(() => {
        setStatus({ linked: false });
        setDisconnectArmed(false);
        setLastSync(null);
        setPassword('');
      })
      .catch(handleError)
      .finally(() => setBusy(false));
  };

  const roleOptions = (roles ?? []).map((r) => ({
    value: String(r.roleId),
    label: r.nickname || `OKOK profile ${r.roleId}`,
  }));

  return (
    <section className="rz-panel" data-testid="health-okok-panel">
      <div className="rz-panel-head">
        <h2 className="rz-section-title">{t('health.okokTitle')}</h2>
      </div>
      <div className="rz-stack" style={{ gap: 12 }}>
        <p className="rz-panel-sub">{t('health.okokDescription')}</p>
        {error && (
          <Alert color="red" data-testid="health-okok-error">
            {error}
          </Alert>
        )}
        {loading ? (
          <p className="rz-panel-sub" data-testid="health-okok-loading">
            Checking OKOK connection…
          </p>
        ) : status?.linked ? (
          <>
            <p className="rz-panel-sub" data-testid="health-okok-status">
              {t('health.okokConnectedAs', {
                role: status.roleNickname ? ` as ${status.roleNickname}` : '',
              })}
              {status.linkedAt ? ` · connected ${formatInstantInViewerZone(status.linkedAt) ?? ''}` : ''}
            </p>
            {status.lastSyncAt && status.lastSync && (
              <p className="rz-footnote" data-testid="health-okok-last-sync" style={{ margin: 0 }}>
                {t('health.okokLastSync', {
                  when: formatInstantInViewerZone(status.lastSyncAt) ?? '',
                  fetched: status.lastSync.fetched,
                  inserted: status.lastSync.inserted,
                  replayed: status.lastSync.replayed,
                  skipped: status.lastSync.skipped,
                  failed: status.lastSync.failed,
                })}
              </p>
            )}
            {lastSync && (
              <Alert color="teal" data-testid="health-okok-sync-result">
                {t('health.okokSyncDone', {
                  fetched: lastSync.fetched,
                  inserted: lastSync.inserted,
                  replayed: lastSync.replayed,
                  skipped: lastSync.skipped,
                  failed: lastSync.failed,
                })}
              </Alert>
            )}
            <div className="rz-actions">
              <Button size="sm" loading={syncing} data-testid="health-okok-sync-btn" onClick={sync}>
                {t('health.okokSyncNow')}
              </Button>
              {!disconnectArmed ? (
                <Button
                  size="sm"
                  variant="light"
                  color="red"
                  data-testid="health-okok-disconnect-btn"
                  onClick={() => setDisconnectArmed(true)}
                >
                  {t('health.okokDisconnect')}
                </Button>
              ) : (
                <>
                  <Button
                    size="sm"
                    color="red"
                    loading={busy}
                    data-testid="health-okok-disconnect-confirm-btn"
                    onClick={disconnect}
                  >
                    {t('health.okokDisconnectConfirm')}
                  </Button>
                  <Button size="sm" variant="subtle" onClick={() => setDisconnectArmed(false)}>
                    {t('health.okokKeep')}
                  </Button>
                </>
              )}
            </div>
            <p className="rz-footnote" style={{ margin: 0 }}>
              Disconnecting removes the stored OKOK sign-in from the server. Measurements already
              synced stay in your history.
            </p>
          </>
        ) : (
          <>
            <p className="rz-panel-sub">{t('health.okokNotConnected')}</p>
            <div className="rz-form-block" style={{ marginTop: 0 }}>
              <TextInput
                label={t('health.okokEmail')}
                value={email}
                onChange={(e) => setEmail(e.currentTarget.value)}
                autoComplete="username"
                data-testid="health-okok-email-input"
              />
              <PasswordInput
                label={t('health.okokPassword')}
                value={password}
                onChange={(e) => setPassword(e.currentTarget.value)}
                autoComplete="current-password"
                data-testid="health-okok-password-input"
              />
              {roles && roles.length > 1 && (
                <Select
                  label={t('health.okokRoleLabel')}
                  data={roleOptions}
                  value={roleId}
                  onChange={setRoleId}
                  data-testid="health-okok-role-select"
                />
              )}
              {roles && roles.length === 1 && (
                <p className="rz-panel-sub" data-testid="health-okok-single-role">
                  OKOK profile: {roles[0].nickname || `Profile ${roles[0].roleId}`}
                </p>
              )}
              <div className="rz-actions">
                {!roles ? (
                  <Button
                    size="sm"
                    loading={busy}
                    disabled={email.trim() === '' || password === ''}
                    data-testid="health-okok-continue-btn"
                    onClick={preview}
                  >
                    {t('health.okokContinue')}
                  </Button>
                ) : (
                  <Button
                    size="sm"
                    loading={busy}
                    disabled={!roleId}
                    data-testid="health-okok-connect-btn"
                    onClick={connect}
                  >
                    {t('health.okokConnect')}
                  </Button>
                )}
              </div>
            </div>
          </>
        )}
      </div>
    </section>
  );
}

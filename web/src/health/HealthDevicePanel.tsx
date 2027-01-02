import { useCallback, useEffect, useState } from 'react';
import { Alert, Badge, Button } from '@mantine/core';
import { ApiError } from '../auth/client';
import {
  createPairingToken,
  fetchDeviceStatus,
  fetchMeasurementEvents,
  revokeDevice,
  type DeviceStatus,
} from './api';
import { formatDateInViewerZone, formatInstantInViewerZone } from './time';
import { t } from '../copy/en';
import { HealthOkokPanel } from './HealthOkokPanel';

interface DeviceSummary {
  color: string;
  title: string;
  text: string;
}

function deviceSummary(
  device: DeviceStatus | null,
  hasMeasurements: boolean,
  latestAtIso: string | null,
  measurementsUnknown = false,
): DeviceSummary | null {
  if (!device) return null;
  if (measurementsUnknown) {
    return {
      color: 'gray',
      title: 'Measurement status unavailable',
      text: 'Your measurements could not be loaded right now, so arrival status is unknown. Retry or check the error above.',
    };
  }
  if (!device.paired) {
    return {
      color: 'gray',
      title: 'No scale paired',
      text: 'This account has no paired scale yet. Past measurements, if any, are shown in Health as recorded.',
    };
  }
  if (!device.credentialActive) {
    return {
      color: 'orange',
      title: 'Re-pairing needed',
      text: 'A scale is paired, but its credential is no longer active. Generate a new pairing token below and pair the app again.',
    };
  }
  if (!hasMeasurements) {
    return {
      color: 'blue',
      title: 'Paired — waiting for measurements',
      text: 'No weigh-ins have reached Recuerdos yet. Weigh yourself and sync from the scale app; a measurement appears only after the app uploads it to the server.',
    };
  }
  const when = latestAtIso ? formatDateInViewerZone(latestAtIso) : null;
  return {
    color: 'green',
    title: 'Scale paired',
    text: when
      ? `Measurements are arriving. Latest measurement: ${when}.`
      : 'Measurements are arriving from the paired scale app.',
  };
}

/**
 * Settings surface for the paired scale: arrival summary card plus
 * the pairing/revocation panel (moved out of the Health dashboard
 * 2026-12-13 — device management is settings, not dashboard).
 */
export function HealthDeviceSettings({ onSessionExpired }: { onSessionExpired: (reason: string) => void }) {
  const [device, setDevice] = useState<DeviceStatus | null>(null);
  const [hasMeasurements, setHasMeasurements] = useState(false);
  const [latestAtIso, setLatestAtIso] = useState<string | null>(null);
  const [measurementsUnknown, setMeasurementsUnknown] = useState(false);

  const load = useCallback(async () => {
    const [devRes, evRes] = await Promise.allSettled([
      fetchDeviceStatus(),
      fetchMeasurementEvents({ limit: 1 }),
    ]);
    for (const r of [devRes, evRes]) {
      if (r.status === 'rejected' && r.reason instanceof ApiError && r.reason.status === 401) {
        onSessionExpired('Your session has expired or was revoked. Please log in again.');
        return;
      }
    }
    if (devRes.status === 'fulfilled') setDevice(devRes.value);
    else setDevice(null);
    if (evRes.status === 'fulfilled') {
      const first = evRes.value.events[0];
      setHasMeasurements(evRes.value.events.length > 0);
      setLatestAtIso(first?.measuredAtUtc ?? null);
      setMeasurementsUnknown(false);
    } else {
      setMeasurementsUnknown(true);
    }
  }, [onSessionExpired]);

  useEffect(() => {
    void load();
    const refetch = () => void load();
    const onVisible = () => {
      if (document.visibilityState === 'visible') refetch();
    };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', refetch);
    window.addEventListener('online', refetch);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', refetch);
      window.removeEventListener('online', refetch);
    };
  }, [load]);

  const summary = deviceSummary(device, hasMeasurements, latestAtIso, measurementsUnknown);

  return (
    <div className="rz-stack">
      {summary && (
        <section className="rz-panel" data-testid="health-device-summary">
          <div className="rz-row-badges" style={{ marginTop: 0, marginBottom: 8 }}>
            <Badge color={summary.color} variant="light" data-testid="health-device-summary-badge">
              {summary.title}
            </Badge>
          </div>
          <p className="rz-panel-sub">{summary.text}</p>
          {device?.pairedAt && (
            <p className="rz-footnote" style={{ marginTop: 8 }}>
              Paired {formatInstantInViewerZone(device.pairedAt) ?? ''}
              {device.lastUsedAt ? ` · app last active ${formatInstantInViewerZone(device.lastUsedAt) ?? ''}` : ''}
            </p>
          )}
        </section>
      )}
      <HealthDevicePanel onSessionExpired={onSessionExpired} />
      <HealthOkokPanel onSessionExpired={onSessionExpired} onSyncComplete={() => void load()} />
    </div>
  );
}

/**
 * Minimal M10.6 Settings surface for Health device pairing. The
 * plaintext pairing token lives only in this component's transient
 * state: it is cleared on unmount (leaving the view / refresh) and is
 * never written to localStorage, IndexedDB, the URL, or analytics.
 * Mounted only inside the authenticated shell, so no pairing state
 * can render under another principal.
 */
export function HealthDevicePanel({
  onSessionExpired,
}: {
  onSessionExpired: (reason: string) => void;
}) {
  const [status, setStatus] = useState<DeviceStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pairingToken, setPairingToken] = useState<{ token: string; expiresAt: string } | null>(null);
  const [copied, setCopied] = useState(false);
  const [revokeArmed, setRevokeArmed] = useState(false);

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

  const reload = useCallback(
    (opts?: { silent?: boolean }) => {
      if (!opts?.silent) setLoading(true);
      void fetchDeviceStatus()
        .then((s) => {
          setStatus(s);
          setError(null);
        })
        .catch(handleError)
        .finally(() => {
          if (!opts?.silent) setLoading(false);
        });
    },
    [handleError],
  );

  // Pairing completes out-of-band in the native scale app, so the
  // status can change while this panel stays open. Refetch silently
  // when the tab becomes visible / the window refocuses / connectivity
  // returns (same pattern as FinancePanel) instead of forcing a
  // manual browser refresh to see "paired".
  useEffect(() => {
    const refetch = () => reload({ silent: true });
    const onVisible = () => {
      if (document.visibilityState === 'visible') refetch();
    };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', refetch);
    window.addEventListener('online', refetch);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', refetch);
      window.removeEventListener('online', refetch);
    };
  }, [reload]);

  useEffect(() => {
    reload();
    return () => {
      // Transient secret: leaving the view destroys it (the server
      // keeps only its digest; a new token can be issued any time).
      setPairingToken(null);
    };
  }, [reload]);

  const generate = () => {
    setBusy(true);
    setError(null);
    setCopied(false);
    void createPairingToken()
      .then((created) => {
        setPairingToken({ token: created.pairingToken, expiresAt: created.expiresAt });
      })
      .catch(handleError)
      .finally(() => setBusy(false));
  };

  const copyToken = () => {
    if (!pairingToken) return;
    void navigator.clipboard
      .writeText(pairingToken.token)
      .then(() => setCopied(true))
      .catch(() => setError('Copy failed. Select and copy the token manually.'));
  };

  const revoke = () => {
    setBusy(true);
    setError(null);
    void revokeDevice()
      .then(() => {
        setRevokeArmed(false);
        setPairingToken(null);
        reload();
      })
      .catch(handleError)
      .finally(() => setBusy(false));
  };

  return (
    <div className="rz-stack">
      <section className="rz-panel" data-testid="health-device-panel">
        <div className="rz-panel-head">
          <h2 className="rz-section-title">{t('health.pairNewScale')}</h2>
        </div>
        <div className="rz-stack" style={{ gap: 12 }}>
          {error && (
            <Alert color="red" data-testid="health-device-error">
              {error}
            </Alert>
          )}
          {loading ? (
            <p className="rz-panel-sub" data-testid="health-device-loading">
              Checking pairing status…
            </p>
          ) : (
            <>
              <p className="rz-panel-sub" data-testid="health-device-status">
                {status?.paired
                  ? 'A Health device is paired with your account.'
                  : 'No Health device is paired with your account yet.'}
              </p>
              {status?.paired && !status.credentialActive && (
                <p className="rz-warn-line" style={{ marginTop: 0 }}>
                  The paired device has no active credential. Generate a new pairing token and pair
                  the app again.
                </p>
              )}
              {status?.pairedAt && (
                <p className="rz-footnote" style={{ margin: 0 }}>
                  Paired {new Date(status.pairedAt).toLocaleString()}
                  {status.lastUsedAt ? ` · last used ${new Date(status.lastUsedAt).toLocaleString()}` : ''}
                </p>
              )}
              <p className="rz-panel-sub">
                Pairing the scale app: generate a token below, then enter it in the app within 10
                minutes. Completing a new pairing replaces the old device and revokes its
                credential; generating a token alone does not revoke anything.
              </p>
              <div>
                <Button
                  size="sm"
                  variant="light"
                  loading={busy}
                  data-testid="health-pairing-generate-btn"
                  onClick={generate}
                >
                  Generate pairing token
                </Button>
              </div>
            </>
          )}

          {pairingToken && (
            <Alert color="yellow" title="Pairing token (shown once)" data-testid="health-pairing-token-output">
              <div className="rz-stack" style={{ gap: 10 }}>
                <p
                  className="rz-panel-sub"
                  style={{ wordBreak: 'break-all', fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace', color: 'var(--rz-text)' }}
                >
                  {pairingToken.token}
                </p>
                <p className="rz-footnote" style={{ margin: 0 }}>
                  Expires {new Date(pairingToken.expiresAt).toLocaleString()}. Enter it in the scale
                  app soon. This token is shown only while this view stays open and cannot be
                  retrieved again. Issuing another token invalidates this one.
                </p>
                <div className="rz-actions">
                  <Button size="compact-sm" variant="light" data-testid="health-pairing-copy-btn" onClick={copyToken}>
                    {copied ? 'Copied' : 'Copy token'}
                  </Button>
                  <Button
                    size="compact-sm"
                    variant="subtle"
                    data-testid="health-pairing-hide-btn"
                    onClick={() => setPairingToken(null)}
                  >
                    Hide token
                  </Button>
                </div>
              </div>
            </Alert>
          )}
        </div>
      </section>

      {status?.paired && (
        <section className="rz-panel rz-danger-zone" data-testid="health-danger-zone">
          <div className="rz-stack" style={{ gap: 10 }}>
            <h2 className="rz-section-title rz-danger-title">{t('health.dangerZone')}</h2>
            <p className="rz-panel-sub">{t('health.revokeDescription')}</p>
            {revokeArmed ? (
              <div className="rz-actions">
                <Button
                  size="sm"
                  color="red"
                  loading={busy}
                  data-testid="health-device-revoke-confirm-btn"
                  onClick={revoke}
                >
                  Confirm revoke paired device
                </Button>
                <Button size="sm" variant="subtle" onClick={() => setRevokeArmed(false)}>
                  Keep device
                </Button>
              </div>
            ) : (
              <div>
                <Button
                  size="sm"
                  variant="light"
                  color="red"
                  data-testid="health-device-revoke-btn"
                  onClick={() => setRevokeArmed(true)}
                >
                  Revoke paired device
                </Button>
              </div>
            )}
          </div>
        </section>
      )}
    </div>
  );
}

import { useCallback, useEffect, useState } from 'react';
import { Alert, Button, Card, Group, Stack, Text } from '@mantine/core';
import { ApiError } from '../auth/client';
import {
  createPairingToken,
  fetchDeviceStatus,
  revokeDevice,
  type DeviceStatus,
} from './api';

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
      .catch(() => setError('Copy failed — select and copy the token manually.'));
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
    <Card withBorder padding="md" data-testid="health-device-panel">
      <Stack gap="md">
        <Text fw={600}>Health device</Text>
        {error && (
          <Alert color="red" data-testid="health-device-error">
            {error}
          </Alert>
        )}
        {loading ? (
          <Text size="sm" c="dimmed" data-testid="health-device-loading">
            Checking pairing status…
          </Text>
        ) : (
          <Stack gap="xs">
            <Text size="sm" data-testid="health-device-status">
              {status?.paired
                ? 'A Health device is paired with your account.'
                : 'No Health device is paired with your account yet.'}
            </Text>
            {status?.paired && !status.credentialActive && (
              <Text size="sm" c="orange">
                The paired device has no active credential. Generate a new pairing token and pair
                the app again.
              </Text>
            )}
            {status?.pairedAt && (
              <Text size="xs" c="dimmed">
                Paired {new Date(status.pairedAt).toLocaleString()}
                {status.lastUsedAt ? ` · last used ${new Date(status.lastUsedAt).toLocaleString()}` : ''}
              </Text>
            )}
            <Text size="sm" c="dimmed">
              Pairing the scale app: generate a token below, then enter it in the app within 10
              minutes. Completing a new pairing replaces the old device and revokes its
              credential; generating a token alone does not revoke anything.
            </Text>
            <Group>
              <Button
                size="sm"
                variant="light"
                loading={busy}
                data-testid="health-pairing-generate-btn"
                onClick={generate}
              >
                Generate pairing token
              </Button>
              {status?.paired &&
                (revokeArmed ? (
                  <Button
                    size="sm"
                    color="red"
                    loading={busy}
                    data-testid="health-device-revoke-confirm-btn"
                    onClick={revoke}
                  >
                    Confirm revoke paired device
                  </Button>
                ) : (
                  <Button
                    size="sm"
                    variant="light"
                    color="red"
                    data-testid="health-device-revoke-btn"
                    onClick={() => setRevokeArmed(true)}
                  >
                    Revoke paired device
                  </Button>
                ))}
            </Group>
          </Stack>
        )}

        {pairingToken && (
          <Alert color="yellow" title="Pairing token (shown once)" data-testid="health-pairing-token-output">
            <Stack gap="xs">
              <Text size="sm" style={{ wordBreak: 'break-all', fontFamily: 'monospace' }}>
                {pairingToken.token}
              </Text>
              <Text size="xs">
                Expires {new Date(pairingToken.expiresAt).toLocaleString()}. Enter it in the scale
                app soon — this token is shown only while this view stays open and cannot be
                retrieved again. Issuing another token invalidates this one.
              </Text>
              <Group>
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
              </Group>
            </Stack>
          </Alert>
        )}
      </Stack>
    </Card>
  );
}

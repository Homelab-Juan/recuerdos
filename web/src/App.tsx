import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react';
import {
  ActionIcon,
  Alert,
  AppShell,
  Badge,
  Button,
  Card,
  Container,
  Group,
  Modal,
  SegmentedControl,
  Stack,
  Text,
  Title,
  useMantineColorScheme,
} from '@mantine/core';
import { Gear } from '@phosphor-icons/react';
import { t } from './copy/en';
import type { DomainKey } from './shell/registry';
import { navigateTo, useResolvedRoute, useRoute, useShellRouteA11y } from './shell/router';
import { fetchHealth, type HealthState } from './api';
import {
  clearCsrfToken,
  fetchSession,
  logout as apiLogout,
  refreshCsrf,
  type SessionState,
} from './auth/client';
import { InviteAcceptScreen, LoginScreen } from './auth/AuthScreens';
import { HouseholdPanel } from './auth/HouseholdPanel';
import { scopedNamespace } from './auth/scoped';
import { HealthPanel } from './health/HealthPanel';
import { HealthDataProvider } from './health/HealthDataProvider';
import { HealthDeviceSettings } from './health/HealthDevicePanel';
import FinancePanel from './finance/FinancePanel';
import { FinanceProvider } from './finance/FinanceProvider';
import type { FinanceRuntime, FinanceSyncStatus } from './finance/store';
import { KIND_LABELS, type FinancePendingOp } from './finance/outbox';
// The PoC panel is only ever MOUNTED in non-production POC_DEV_MODE.
// It stays in the main bundle (not a lazy chunk): the slice-2 service
// worker precaches the shell bundle by scanning index.html assets, and
// a split chunk referenced by bare filename escaped that precache,
// breaking offline PWA start (verified by poc-e2e, M6).
import PocPanel from './poc/PocPanel';

function useHealth(): HealthState {
  const [health, setHealth] = useState<HealthState>({ kind: 'loading' });

  useEffect(() => {
    let controller: AbortController | null = null;
    let cancelled = false;
    const check = () => {
      controller?.abort();
      controller = new AbortController();
      const signal = controller.signal;
      void fetchHealth(signal).then((state) => {
        if (!cancelled && !signal.aborted) setHealth(state);
      });
    };
    // Refetch on connectivity changes and on foreground return: a health
    // state captured at mount goes stale in both directions (found on
    // real iOS, M5 §14 — banner stayed "API unreachable" after a
    // successful reconnect sync until reload).
    const onVisible = () => {
      if (document.visibilityState === 'visible') check();
    };
    check();
    window.addEventListener('online', check);
    window.addEventListener('offline', check);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      cancelled = true;
      controller?.abort();
      window.removeEventListener('online', check);
      window.removeEventListener('offline', check);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, []);

  return health;
}

function HealthBadge() {
  const health = useHealth();
  return health.kind === 'ok' ? (
    <Badge style={{ backgroundColor: 'var(--rz-chip-ok-bg)', color: 'var(--rz-chip-ok-fg)' }}>
      {t('api.ok')}
    </Badge>
  ) : health.kind === 'loading' ? (
    <Badge style={{ backgroundColor: 'var(--rz-surface-2)', color: 'var(--rz-text-soft)' }}>
      {t('api.connecting')}
    </Badge>
  ) : (
    <Badge
      style={{
        backgroundColor: 'var(--rz-danger-bg)',
        color: 'var(--rz-danger-fg)',
        border: '1px solid var(--rz-danger-border)',
      }}
    >
      {t('api.unreachable')}
    </Badge>
  );
}

function HealthCard() {
  const health = useHealth();
  return (
    <Card withBorder padding="md">
      <Stack gap="xs">
        <Text fw={600}>Health endpoint</Text>
        <Text size="sm" c="dimmed">
          GET /api/v1/healthz
        </Text>
        {health.kind === 'ok' && <Text size="sm">Server reports: {health.status}</Text>}
        {health.kind === 'error' && (
          <Text size="sm" c="red">
            {health.message}. Check your connection — offline work is kept locally and syncs when
            the API is reachable again.
          </Text>
        )}
        {health.kind === 'loading' && (
          <Text size="sm" c="dimmed">
            {t('device.checking')}
          </Text>
        )}
      </Stack>
    </Card>
  );
}

function SettingsCard({ syncStatus }: { syncStatus: FinanceSyncStatus | null }) {
  const { colorScheme, setColorScheme } = useMantineColorScheme();
  return (
    <Card withBorder padding="md" data-testid="settings-panel">
      <Stack gap="sm">
        <Stack gap="xs">
          <Text fw={600}>{t('theme.label')}</Text>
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
                  style={{ backgroundColor: 'var(--rz-chip-purple-bg)', color: 'var(--rz-chip-purple-fg)' }}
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

function inviteTokenFromUrl(): string {
  try {
    const url = new URL(window.location.href);
    const fromQuery = url.searchParams.get('invite');
    if (fromQuery) return fromQuery;
    const match = url.pathname.match(/^\/invite\/(.+)$/);
    if (match) return decodeURIComponent(match[1]);
  } catch {
    /* non-browser environment */
  }
  return '';
}

type Mode = 'loading' | 'poc' | 'login' | 'invite' | 'authenticated';

// Last-known shell mode, remembered ONLY so an offline PWA launch can
// restore the correct shell when /auth/session is unreachable. This is a
// non-secret UI hint (no identity, no tokens): the server still enforces
// every authorization decision, and PoC routes simply 404 in production.
const LAST_MODE_KEY = 'recuerdos-last-mode';

function readLastMode(): string | null {
  try {
    return localStorage.getItem(LAST_MODE_KEY);
  } catch {
    return null;
  }
}

function rememberMode(mode: 'poc' | 'auth'): void {
  try {
    localStorage.setItem(LAST_MODE_KEY, mode);
  } catch {
    /* storage unavailable: offline restore falls back to login */
  }
}

// Last authenticated principal scope (M9 offline shell restore).
// IDs + login name only — no tokens, no secrets; the server session
// remains the sole authority and is re-validated on every request
// once connectivity returns (queued work pauses on 401, never
// delivers under another principal — namespaces derive from this
// scope and the executor is disposed on principal change).
const LAST_SCOPE_KEY = 'recuerdos-last-scope';

interface ScopeHint {
  userId: string;
  loginName: string;
  householdId: string;
}

function rememberScope(state: SessionState): void {
  if (!state.authenticated || !state.user || !state.household) return;
  try {
    localStorage.setItem(
      LAST_SCOPE_KEY,
      JSON.stringify({
        userId: state.user.id,
        loginName: state.user.loginName,
        householdId: state.household.id,
      } satisfies ScopeHint),
    );
  } catch {
    /* storage unavailable: offline restore falls back to login */
  }
}

function clearScope(): void {
  try {
    localStorage.removeItem(LAST_SCOPE_KEY);
    localStorage.removeItem(LAST_DOMAIN_KEY);
  } catch {
    /* ignore */
  }
}

// Last-used domain for the `/` redirect (redesign D1): a non-secret UI
// hint like the scope hint above — cleared wherever clearScope() runs.
const LAST_DOMAIN_KEY = 'recuerdos-last-domain';

function readLastDomain(): DomainKey | null {
  try {
    const v = localStorage.getItem(LAST_DOMAIN_KEY);
    return v === 'finance' || v === 'health' ? v : null;
  } catch {
    return null;
  }
}

function rememberDomain(key: DomainKey): void {
  try {
    localStorage.setItem(LAST_DOMAIN_KEY, key);
  } catch {
    /* storage unavailable: `/` falls back to the finance summary */
  }
}

const srOnly: CSSProperties = {
  position: 'absolute',
  width: 1,
  height: 1,
  padding: 0,
  margin: -1,
  overflow: 'hidden',
  clip: 'rect(0, 0, 0, 0)',
  whiteSpace: 'nowrap',
  border: 0,
};

function readScopeHint(): ScopeHint | null {
  try {
    const raw = localStorage.getItem(LAST_SCOPE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<ScopeHint>;
    if (
      typeof parsed.userId === 'string' && parsed.userId &&
      typeof parsed.loginName === 'string' && parsed.loginName &&
      typeof parsed.householdId === 'string' && parsed.householdId
    ) {
      return parsed as ScopeHint;
    }
    return null;
  } catch {
    return null;
  }
}

export default function App() {
  const [mode, setMode] = useState<Mode>('loading');
  const [session, setSession] = useState<SessionState | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [inviteToken] = useState(inviteTokenFromUrl);
  // Redesign router (task 02): the URL is the navigation state.
  // Mode (login/poc/invite) stays above the router; `/invite/*`
  // resolves to the invite sentinel and never reaches the registry
  // outlet. FinancePanel remains MOUNTED (hidden) off-domain for now
  // (provider lift is task 03) so its offline runtime and the
  // logout-with-pending gate keep working.
  const { pathname, navigate } = useRoute();
  const [lastDomain, setLastDomain] = useState<DomainKey | null>(readLastDomain);
  const resolved = useResolvedRoute(pathname, lastDomain);
  const routeMatch = resolved.kind === 'match' ? resolved.match : null;
  useShellRouteA11y(mode === 'authenticated' ? routeMatch : null);
  useEffect(() => {
    if (
      routeMatch &&
      (routeMatch.domainKey === 'finance' || routeMatch.domainKey === 'health') &&
      routeMatch.domainKey !== lastDomain
    ) {
      rememberDomain(routeMatch.domainKey);
      setLastDomain(routeMatch.domainKey);
    }
  }, [routeMatch, lastDomain]);
  // Finance sync snapshot (online/queued) reported by FinancePanel;
  // rendered in the household card and the Settings tab, not in Finance.
  const [syncStatus, setSyncStatus] = useState<FinanceSyncStatus | null>(null);
  const onSyncStatus = useCallback((s: FinanceSyncStatus | null) => {
    setSyncStatus(s);
  }, []);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const state = await fetchSession();
        if (cancelled) return;
        if (state.authenticated) {
          rememberMode('auth');
          rememberScope(state);
          // Establish principal first, then a fresh CSRF token (memory only).
          await refreshCsrf().catch(() => undefined);
          if (!cancelled) {
            setSession(state);
            setMode(inviteToken ? 'invite' : 'authenticated');
          }
          return;
        }
        if (state.pocDevMode) {
          // Non-production demonstrator only: the PoC panel runs without
          // a login, exactly as in slices 2–3. Production never sets this.
          rememberMode('poc');
          setMode('poc');
          return;
        }
        rememberMode('auth');
        // Server reachable and session definitively absent: any
        // cached offline scope is stale — clear it.
        clearScope();
        setMode(inviteToken ? 'invite' : 'login');
      } catch {
        // Session endpoint unreachable (offline launch): restore the
        // last-known shell so persisted rows can still render offline
        // (M5 behavior). Auth mode restores the last principal's
        // scope hint (IDs only) so OPFS rows + queued outbox work are
        // visible; delivery pauses until the server session is
        // re-validated on reconnect (ADR 0011 D6).
        if (!cancelled) {
          if (readLastMode() === 'poc') {
            setMode('poc');
          } else if (inviteToken) {
            setMode('invite');
          } else {
            const hint = readScopeHint();
            if (hint) {
              setSession({
                authenticated: true,
                user: { id: hint.userId, loginName: hint.loginName },
                household: { id: hint.householdId, name: '', role: 'member' },
              });
              setMode('authenticated');
            } else {
              setMode('login');
            }
          }
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [inviteToken]);

  const onLoggedIn = useCallback((s: SessionState) => {
    rememberMode('auth');
    rememberScope(s);
    setNotice(null);
    setSession(s);
    if (window.location.pathname.startsWith('/invite')) navigateTo('/finance/summary');
    setMode('authenticated');
  }, []);

  const onSessionExpired = useCallback((reason: string) => {
    // Detach the previous principal entirely: panel unmounts, in-memory
    // CSRF is cleared, and no other user's cached data is loaded.
    // The offline scope hint is cleared too (this path only fires on
    // a server-confirmed session end), so a later offline launch
    // cannot resurrect the dead session's shell.
    clearCsrfToken();
    clearScope();
    setSession(null);
    setSyncStatus(null);
    navigateTo('/finance/summary');
    setNotice(reason);
    setMode('login');
  }, []);

  const onLogout = useCallback(() => {
    void apiLogout()
      .catch(() => undefined)
      .finally(() => onSessionExpired('You have been logged out.'));
  }, [onSessionExpired]);

  // Logout-with-pending policy (ADR 0011 D8, U-19): no "leave queued"
  // option. Pending + online blocks logout behind sync-now/stay;
  // pending + offline requires explicit discard confirmation.
  const financeRuntimeRef = useRef<FinanceRuntime | null>(null);
  const [logoutBlock, setLogoutBlock] = useState<{ ops: FinancePendingOp[]; online: boolean } | null>(null);
  const [discardArmed, setDiscardArmed] = useState(false);
  const onFinanceRuntimeReady = useCallback((rt: FinanceRuntime | null) => {
    financeRuntimeRef.current = rt;
  }, []);

  const onLogoutClick = useCallback(async () => {
    const rt = financeRuntimeRef.current;
    if (rt) {
      const ops = await rt.refreshPending().catch(() => []);
      if (ops.length > 0) {
        setDiscardArmed(false);
        setLogoutBlock({ ops, online: rt.diagnostics().online });
        return;
      }
    }
    onLogout();
  }, [onLogout]);

  const discardAndLogout = useCallback(async () => {
    const rt = financeRuntimeRef.current;
    if (rt) {
      // Supported executor API only (clearOutbox) — never raw IDB
      // deletion. Runtime disposal follows on panel unmount.
      await rt.discardPending().catch(() => undefined);
    }
    setLogoutBlock(null);
    onLogout();
  }, [onLogout]);

  // Principal scope for user-scoped collections: derived from the
  // server-established session, never from client-selected identity.
  // The namespace string keys the finance panel so a principal switch
  // fully remounts (and disposes) the previous principal's collections.
  const principalScope =
    session?.authenticated && session.user && session.household
      ? { userId: session.user.id, householdId: session.household.id }
      : null;
  const principalKey = principalScope ? scopedNamespace(principalScope) : 'none';

  if (mode === 'loading') {
    return (
      <AppShell header={{ height: 56 }} padding="md">
        <AppShell.Header>
          <Group h="100%" px="md" justify="space-between">
            <Title order={3}>Recuerdos</Title>
            <HealthBadge />
          </Group>
        </AppShell.Header>
        <AppShell.Main>
          <Container size="sm">
            <Text c="dimmed">Checking your session…</Text>
          </Container>
        </AppShell.Main>
      </AppShell>
    );
  }

  if (mode === 'poc') {
    return (
      <AppShell header={{ height: 56 }} padding="md">
        <AppShell.Header>
          <Group h="100%" px="md" justify="space-between">
            <Title order={3}>Recuerdos</Title>
            <HealthBadge />
          </Group>
        </AppShell.Header>
        <AppShell.Main>
          <Container size="sm">
            <Stack gap="md">
              <Text c="dimmed">
                Bootstrap skeleton. The Go API is authoritative; this shell only proves the web
                app can build, load, and reach the health endpoint on the shared development
                origin.
              </Text>
              <HealthCard />
              <PocPanel />
            </Stack>
          </Container>
        </AppShell.Main>
      </AppShell>
    );
  }

  if (mode === 'invite') {
    return (
      <AppShell header={{ height: 56 }} padding="md">
        <AppShell.Header>
          <Group h="100%" px="md" justify="space-between">
            <Title order={3}>Recuerdos</Title>
            <HealthBadge />
          </Group>
        </AppShell.Header>
        <AppShell.Main>
          <Container size="sm">
            <Stack gap="md">
              {notice && (
                <Alert color="yellow" data-testid="session-notice">
                  {notice}
                </Alert>
              )}
              <InviteAcceptScreen
                initialToken={inviteToken}
                currentUser={session?.authenticated ? session.user?.loginName : undefined}
                onAccepted={onLoggedIn}
                onBack={() => setMode(session?.authenticated ? 'authenticated' : 'login')}
              />
            </Stack>
          </Container>
        </AppShell.Main>
      </AppShell>
    );
  }

  if (mode === 'login' || !session?.authenticated) {
    return (
      <AppShell header={{ height: 56 }} padding="md">
        <AppShell.Header>
          <Group h="100%" px="md" justify="space-between">
            <Title order={3}>Recuerdos</Title>
            <HealthBadge />
          </Group>
        </AppShell.Header>
        <AppShell.Main>
          <Container size="sm">
            <Stack gap="md">
              {notice && (
                <Alert color="yellow" data-testid="session-notice">
                  {notice}
                </Alert>
              )}
              <LoginScreen onLoggedIn={onLoggedIn} onShowInvite={() => setMode('invite')} />
            </Stack>
          </Container>
        </AppShell.Main>
      </AppShell>
    );
  }

  return (
    <AppShell header={{ height: 56 }} padding="md">
      <AppShell.Header>
        <Group h="100%" px="md" justify="space-between">
          <Title order={3}>Recuerdos</Title>
          <Group gap="sm">
            <HealthBadge />
            <Text size="sm" data-testid="current-user">
              {session.user?.loginName}
            </Text>
            <Button
              size="compact-sm"
              variant="light"
              onClick={() => void onLogoutClick()}
              data-testid="logout-btn"
            >
              Log out
            </Button>
            <ActionIcon
              variant={routeMatch?.domainKey === 'global' ? 'filled' : 'subtle'}
              style={
                routeMatch?.domainKey === 'global'
                  ? { backgroundColor: 'var(--rz-accent)', color: 'var(--rz-accent-fg)' }
                  : { color: 'var(--rz-accent)' }
              }
              aria-label={t('nav.settings')}
              aria-pressed={routeMatch?.domainKey === 'global'}
              data-testid="settings-btn"
              onClick={() =>
                navigate(routeMatch?.domainKey === 'global' ? '/finance/summary' : '/settings')
              }
            >
              <Gear size={20} />
            </ActionIcon>
          </Group>
        </Group>
      </AppShell.Header>
      <AppShell.Main>
        <Container size="lg">
          <FinanceProvider
            scope={principalScope}
            onSessionExpired={onSessionExpired}
            onRuntimeReady={onFinanceRuntimeReady}
            onSyncStatus={onSyncStatus}
          >
          <Stack gap="md">
            {/* Shell page title (sr-only fallback focus target until pages
                provide their own <h1> in tasks 11+) + route announcer. */}
            <h1 id="shell-page-title" tabIndex={-1} style={srOnly}>
              {routeMatch ? t(routeMatch.section.labelKey) : t('nav.finance')}
            </h1>
            <div aria-live="polite" data-testid="route-announcer" style={srOnly} />
            <SegmentedControl
              aria-label={t('nav.primary')}
              data-testid="app-nav"
              value={
                routeMatch?.domainKey === 'finance' || routeMatch?.domainKey === 'health'
                  ? routeMatch.domainKey
                  : ''
              }
              onChange={(v) => {
                if (v === 'health' || v === 'finance') navigate(`/${v}/summary`);
              }}
              data={[
                { value: 'finance', label: t('nav.finance') },
                { value: 'health', label: t('nav.health') },
              ]}
            />
            {principalScope && (
              <div style={{ display: routeMatch?.domainKey === 'finance' ? undefined : 'none' }}>
                <FinancePanel
                  key={principalKey}
                  scope={principalScope}
                  onSessionExpired={onSessionExpired}
                />
              </div>
            )}
            {routeMatch?.domainKey === 'health' && (
              <HealthDataProvider key={principalKey} onSessionExpired={onSessionExpired}>
                <HealthPanel
                  key={principalKey}
                  onSessionExpired={onSessionExpired}
                  onOpenSettings={() => navigate('/settings')}
                />
              </HealthDataProvider>
            )}
            {routeMatch?.domainKey === 'global' && (
              <Stack gap="md">
                <HouseholdPanel
                  key={principalKey}
                  session={session}
                  onSessionExpired={onSessionExpired}
                />
                <SettingsCard syncStatus={syncStatus} />
                <HealthDeviceSettings key={principalKey} onSessionExpired={onSessionExpired} />
              </Stack>
            )}
          </Stack>
          </FinanceProvider>
        </Container>
      </AppShell.Main>
      <Modal
        opened={logoutBlock !== null}
        onClose={() => setLogoutBlock(null)}
        title="Changes not yet synchronized"
        data-testid="logout-pending-modal"
      >
        {logoutBlock && (
          <Stack gap="sm">
            <Text size="sm">
              You have {logoutBlock.ops.length} queued change
              {logoutBlock.ops.length === 1 ? '' : 's'} on this device that have not reached
              the server yet:
            </Text>
            <Stack gap={2} data-testid="logout-pending-list">
              {logoutBlock.ops.map((op) => (
                <Text size="sm" key={op.id}>
                  · {KIND_LABELS[op.kind]}
                </Text>
              ))}
            </Stack>
            {logoutBlock.online ? (
              <>
                <Text size="sm">
                  Stay logged in and let them sync — logout is blocked until queued changes
                  are resolved, so nothing is lost.
                </Text>
                <Group justify="flex-end">
                  <Button onClick={() => setLogoutBlock(null)} data-testid="logout-sync-now">
                    Sync now / stay logged in
                  </Button>
                </Group>
              </>
            ) : (
              <>
                <Text size="sm">
                  You are offline, so they cannot sync now. You can discard them permanently
                  to log out, or stay logged in until you reconnect. Discarded changes cannot
                  be recovered.
                </Text>
                <Group justify="flex-end">
                  <Button variant="subtle" onClick={() => setLogoutBlock(null)}>
                    Stay logged in
                  </Button>
                  {discardArmed ? (
                    <Button color="red" onClick={() => void discardAndLogout()} data-testid="logout-discard-confirm">
                      Confirm discard and log out
                    </Button>
                  ) : (
                    <Button color="red" variant="light" onClick={() => setDiscardArmed(true)} data-testid="logout-discard">
                      Discard {logoutBlock.ops.length} queued change{logoutBlock.ops.length === 1 ? '' : 's'} and log out
                    </Button>
                  )}
                </Group>
              </>
            )}
          </Stack>
        )}
      </Modal>
    </AppShell>
  );
}

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from 'react';
import {
  Alert,
  AppShell,
  Button,
  Card,
  Group,
  Modal,
  Stack,
  Text,
} from '@mantine/core';
import { t } from './copy/en';
import type { DomainKey } from './shell/registry';
import {
  AppLink,
  navigateTo,
  useResolvedRoute,
  useRoute,
  useShellRouteA11y,
} from './shell/router';
import { HealthBadge, useHealth } from './shell/HealthBadge';
import { Topbar } from './shell/Topbar';
import { Sidebar } from './shell/Sidebar';
import { MobileTabBar } from './shell/MobileTabBar';
import {
  PrimaryActionFab,
  PrimaryActionProvider,
} from './shell/PrimaryAction';
import {
  clearCsrfToken,
  fetchSession,
  logout as apiLogout,
  refreshCsrf,
  type SessionState,
} from './auth/client';
import { InviteAcceptScreen, LoginScreen } from './auth/AuthScreens';
import { ChatFab } from './chat/ChatFab';
import { ChatPanel } from './chat/ChatPanel';
import { useChat } from './chat/useChat';
import { GlobalSettingsPage } from './settings/GlobalSettingsPage';
import { scopedNamespace } from './auth/scoped';
import { HealthSettingsPage } from './health/pages/HealthSettingsPage';
import { HealthSummaryPage } from './health/pages/HealthSummaryPage';
import { HealthTrendsPage } from './health/pages/HealthTrendsPage';
import { HealthMeasurementsPage } from './health/pages/HealthMeasurementsPage';
import { HealthDataProvider } from './health/HealthDataProvider';
import { TrainingPage } from './training/TrainingPage';
import { TrainingDataProvider } from './training/TrainingDataProvider';

import { FinanceSettingsPage } from './finance/pages/FinanceSettingsPage';
import { FinanceSummaryPage } from './finance/pages/FinanceSummaryPage';
import { FinanceTransactionsPage } from './finance/pages/FinanceTransactionsPage';
import { FinanceAccountsPage } from './finance/pages/FinanceAccountsPage';
import { FinanceCommitmentsPage } from './finance/pages/FinanceCommitmentsPage';
import { FinanceProvider } from './finance/FinanceProvider';
import type { FinanceRuntime, FinanceSyncStatus } from './finance/store';
import { KIND_LABELS, type FinancePendingOp } from './finance/outbox';
// The PoC panel is only ever MOUNTED in non-production POC_DEV_MODE.
// It stays in the main bundle (not a lazy chunk): the slice-2 service
// worker precaches the shell bundle by scanning index.html assets, and
// a split chunk referenced by bare filename escaped that precache,
// breaking offline PWA start (verified by poc-e2e, M6).
import PocPanel from './poc/PocPanel';

// useHealth + HealthBadge live in ./shell/HealthBadge (task 05).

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
            {health.message}. Check your connection. Offline work is kept locally and syncs when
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

// Theme + This-device settings cards moved to GlobalSettingsPage (task 10).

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
    return v === 'finance' || v === 'health' || v === 'training' ? v : null;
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

/** Public / pre-auth shell: branded paper header with the truthful API
 *  status pill and a centered reading column. */
function PublicShell({ children, wide = false }: { children: ReactNode; wide?: boolean }) {
  return (
    <AppShell header={{ height: 56 }} padding={0}>
      <AppShell.Header
        style={{
          background: 'var(--rz-topbar)',
          borderBottom: '1px solid var(--rz-border)',
        }}
      >
        <div className="rz-public-header">
          <AppLink to="/" className="rz-public-brand">
            <span className="rz-brand-mark" aria-hidden="true">
              R
            </span>
            <span className="rz-mobile-brand">Recuerdos</span>
          </AppLink>
          <HealthBadge />
        </div>
      </AppShell.Header>
      <AppShell.Main>
        <div className={wide ? 'rz-public-wrap' : 'rz-auth-wrap'}>{children}</div>
      </AppShell.Main>
    </AppShell>
  );
}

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
  // outlet. Finance pages are pure views over FinanceProvider
  // (task 03), so they mount/unmount freely per route.
  const { pathname, navigate } = useRoute();
  const [lastDomain, setLastDomain] = useState<DomainKey | null>(readLastDomain);
  const resolved = useResolvedRoute(pathname, lastDomain);
  const routeMatch = resolved.kind === 'match' ? resolved.match : null;
  useShellRouteA11y(mode === 'authenticated' ? routeMatch : null);
  useEffect(() => {
    if (
      routeMatch &&
      (routeMatch.domainKey === 'finance' || routeMatch.domainKey === 'health' || routeMatch.domainKey === 'training') &&
      routeMatch.domainKey !== lastDomain
    ) {
      rememberDomain(routeMatch.domainKey);
      setLastDomain(routeMatch.domainKey);
    }
  }, [routeMatch, lastDomain]);

  // The domain accent has to follow the active route on the body too:
  // Mantine portals (sheets, modals, menus) mount under <body>, outside
  // the page wrapper. Pre-auth and global screens use the ink accent.
  const activeDomain: DomainKey | 'global' =
    mode === 'authenticated' ? (routeMatch?.domainKey ?? 'global') : 'global';
  useEffect(() => {
    document.body.dataset.domain = activeDomain;
    return () => {
      delete document.body.dataset.domain;
    };
  }, [activeDomain]);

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

  // M1b chat: the controller lives in the shell (not the panel) so a
  // closed sheet does not kill an in-flight run's stream; a 401 anywhere
  // in the chat surface follows the same session-expiry policy as the
  // finance provider. The principal's id keys the per-user last-
  // conversation hint (ADR 0032 D1: an account switch never replays
  // another user's selection).
  const chat = useChat(onSessionExpired, session?.user?.id);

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

  const domainRoute =
    routeMatch?.domainKey === 'finance' ||
    routeMatch?.domainKey === 'health' ||
    routeMatch?.domainKey === 'training';

  if (mode === 'loading') {
    return (
      <PublicShell>
        <div className="rz-panel" style={{ textAlign: 'center', padding: 28 }}>
          <Text c="dimmed">Checking your session…</Text>
        </div>
      </PublicShell>
    );
  }

  if (mode === 'poc') {
    return (
      <PublicShell wide>
        <Stack gap="md">
          <Text c="dimmed">
            Bootstrap skeleton. The Go API is authoritative; this shell only proves the web
            app can build, load, and reach the health endpoint on the shared development
            origin.
          </Text>
          <HealthCard />
          <PocPanel />
        </Stack>
      </PublicShell>
    );
  }

  if (mode === 'invite') {
    return (
      <PublicShell>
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
      </PublicShell>
    );
  }

  if (mode === 'login' || !session?.authenticated) {
    return (
      <PublicShell>
        {notice && (
          <Alert color="yellow" data-testid="session-notice">
            {notice}
          </Alert>
        )}
        <LoginScreen onLoggedIn={onLoggedIn} onShowInvite={() => setMode('invite')} />
      </PublicShell>
    );
  }

  return (
    <div data-domain={routeMatch?.domainKey ?? 'global'}>
    <PrimaryActionProvider>
    <AppShell
      header={{ height: 56 }}
      footer={domainRoute ? { height: { base: 68, sm: 0 } } : undefined}
      padding={0}
    >
      <AppShell.Header
        style={{
          background: 'var(--rz-topbar)',
          borderBottom: '1px solid var(--rz-border)',
        }}
      >
        <Topbar
          loginName={session.user?.loginName ?? ''}
          householdName={session.household?.name ?? ''}
          domainKey={routeMatch?.domainKey ?? 'global'}
          onLogoutClick={() => void onLogoutClick()}
        />
      </AppShell.Header>
      <AppShell.Main className="rz-app-main">
        <div className="rz-page">
          <FinanceProvider
            scope={principalScope}
            onSessionExpired={onSessionExpired}
            onRuntimeReady={onFinanceRuntimeReady}
            onSyncStatus={onSyncStatus}
          >
          <div className="rz-stack">
            <div aria-live="polite" data-testid="route-announcer" style={srOnly} />
            {principalScope &&
              routeMatch?.domainKey === 'finance' &&
              routeMatch.section.key === 'summary' && (
                <FinanceSummaryPage
                  key={principalKey}
                  scope={principalScope}
                  onSessionExpired={onSessionExpired}
                />
              )}
            {principalScope &&
              routeMatch?.domainKey === 'finance' &&
              routeMatch.section.key === 'transactions' && (
                <FinanceTransactionsPage
                  key={principalKey}
                  scope={principalScope}
                  onSessionExpired={onSessionExpired}
                />
              )}
            {principalScope &&
              routeMatch?.domainKey === 'finance' &&
              routeMatch.section.key === 'accounts' && (
                <FinanceAccountsPage
                  key={principalKey}
                  scope={principalScope}
                  onSessionExpired={onSessionExpired}
                />
              )}
            {principalScope &&
              routeMatch?.domainKey === 'finance' &&
              routeMatch.section.key === 'commitments' && (
                <FinanceCommitmentsPage
                  key={principalKey}
                  scope={principalScope}
                  onSessionExpired={onSessionExpired}
                />
              )}
            {principalScope &&
              routeMatch?.domainKey === 'finance' &&
              routeMatch.section.key === 'settings' && (
                <FinanceSettingsPage
                  key={principalKey}
                  scope={principalScope}
                  onSessionExpired={onSessionExpired}
                />
              )}
            {routeMatch?.domainKey === 'health' && (
              <HealthDataProvider key={principalKey} onSessionExpired={onSessionExpired}>
                {routeMatch.section.key === 'summary' ? (
                  <HealthSummaryPage
                    key={principalKey}
                    onSessionExpired={onSessionExpired}
                    onOpenSettings={() => navigate('/health/settings')}
                  />
                ) : routeMatch.section.key === 'trends' ? (
                  <HealthTrendsPage key={principalKey} />
                ) : routeMatch.section.key === 'measurements' ? (
                  <HealthMeasurementsPage
                    key={principalKey}
                    onSessionExpired={onSessionExpired}
                  />
                ) : (
                  <HealthSettingsPage
                    key={principalKey}
                    onSessionExpired={onSessionExpired}
                  />
                )}
              </HealthDataProvider>
            )}
            {routeMatch?.domainKey === 'training' && (
              <TrainingDataProvider key={principalKey} scope={principalScope} onSessionExpired={onSessionExpired}>
                <TrainingPage section={routeMatch.section.key} onSessionExpired={onSessionExpired} />
              </TrainingDataProvider>
            )}
            {routeMatch?.domainKey === 'global' && (
              <GlobalSettingsPage
                session={session}
                syncStatus={syncStatus}
                onLogoutClick={() => void onLogoutClick()}
                onSessionExpired={onSessionExpired}
              />
            )}
          </div>
          </FinanceProvider>
        </div>
      </AppShell.Main>
      {domainRoute && routeMatch && (
        <AppShell.Footer hiddenFrom="sm" style={{ backgroundColor: 'var(--rz-topbar)' }}>
          <MobileTabBar domainKey={routeMatch.domainKey as DomainKey} />
        </AppShell.Footer>
      )}
      <Modal
        opened={logoutBlock !== null}
        onClose={() => setLogoutBlock(null)}
        title="Changes not yet synchronized"
        data-testid="logout-pending-modal"
        closeButtonProps={{ 'aria-label': t('common.close') }}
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
                  Stay logged in and let them sync. Logout stays blocked until queued changes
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
    {/* Desktop ledger sidebar: a fixed rail OUTSIDE the AppShell, so
        Mantine never reserves a navbar gutter in Main. CSS shows it only
        at ≥sm; the mobile shell then truly owns the full viewport
        (no resize-dependent reflow — health e2e overflow pin). */}
    <div className="rz-desktop-nav">
      <Sidebar domainKey={routeMatch?.domainKey ?? 'global'} />
    </div>
    <PrimaryActionFab />
    <ChatFab onOpen={chat.openPanel} />
    <ChatPanel controller={chat} selfUserId={session?.user?.id} />
    </PrimaryActionProvider>
    </div>
  );
}

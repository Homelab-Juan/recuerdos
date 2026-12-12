import { useCallback, useEffect, useState } from 'react';
import {
  Alert,
  AppShell,
  Badge,
  Button,
  Card,
  Container,
  Group,
  Stack,
  Text,
  Title,
} from '@mantine/core';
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
import FinancePanel from './finance/FinancePanel';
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
    <Badge color="green">API {health.status}</Badge>
  ) : health.kind === 'loading' ? (
    <Badge color="gray">API connecting…</Badge>
  ) : (
    <Badge color="red">API unreachable</Badge>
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
            Checking…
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

export default function App() {
  const [mode, setMode] = useState<Mode>('loading');
  const [session, setSession] = useState<SessionState | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [inviteToken] = useState(inviteTokenFromUrl);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const state = await fetchSession();
        if (cancelled) return;
        if (state.authenticated) {
          rememberMode('auth');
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
        setMode(inviteToken ? 'invite' : 'login');
      } catch {
        // Session endpoint unreachable (offline launch): restore the
        // last-known shell so persisted PoC rows can still render
        // offline (M5 behavior). Production falls back to login.
        if (!cancelled) {
          if (readLastMode() === 'poc') {
            setMode('poc');
          } else {
            setMode(inviteToken ? 'invite' : 'login');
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
    setNotice(null);
    setSession(s);
    setMode('authenticated');
  }, []);

  const onSessionExpired = useCallback((reason: string) => {
    // Detach the previous principal entirely: panel unmounts, in-memory
    // CSRF is cleared, and no other user's cached data is loaded.
    clearCsrfToken();
    setSession(null);
    setNotice(reason);
    setMode('login');
  }, []);

  const onLogout = useCallback(() => {
    void apiLogout()
      .catch(() => undefined)
      .finally(() => onSessionExpired('You have been logged out.'));
  }, [onSessionExpired]);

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
              onClick={onLogout}
              data-testid="logout-btn"
            >
              Log out
            </Button>
          </Group>
        </Group>
      </AppShell.Header>
      <AppShell.Main>
        <Container size="sm">
          <Stack gap="md">
            <HouseholdPanel session={session} onSessionExpired={onSessionExpired} />
            {principalScope && (
              <FinancePanel
                key={principalKey}
                scope={principalScope}
                onSessionExpired={onSessionExpired}
              />
            )}
          </Stack>
        </Container>
      </AppShell.Main>
    </AppShell>
  );
}

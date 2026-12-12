import { useEffect, useState } from 'react';
import {
  AppShell,
  Badge,
  Card,
  Container,
  Group,
  Stack,
  Text,
  Title,
} from '@mantine/core';
import { fetchHealth, type HealthState } from './api';
import PocPanel from './poc/PocPanel';

export default function App() {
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

  return (
    <AppShell header={{ height: 56 }} padding="md">
      <AppShell.Header>
        <Group h="100%" px="md" justify="space-between">
          <Title order={3}>Recuerdos</Title>
          {health.kind === 'ok' ? (
            <Badge color="green">API {health.status}</Badge>
          ) : health.kind === 'loading' ? (
            <Badge color="gray">API connecting…</Badge>
          ) : (
            <Badge color="red">API unreachable</Badge>
          )}
        </Group>
      </AppShell.Header>
      <AppShell.Main>
        <Container size="sm">
          <Stack gap="md">
            <Text c="dimmed">
              Bootstrap skeleton. The Go API is authoritative; this shell only
              proves the web app can build, load, and reach the health endpoint
              on the shared development origin.
            </Text>
            <Card withBorder padding="md">
              <Stack gap="xs">
                <Text fw={600}>Health endpoint</Text>
                <Text size="sm" c="dimmed">
                  GET /api/v1/healthz
                </Text>
                {health.kind === 'ok' && (
                  <Text size="sm">Server reports: {health.status}</Text>
                )}
                {health.kind === 'error' && (
                  <Text size="sm" c="red">
                    {health.message}. Check your connection — offline work
                    is kept locally and syncs when the API is reachable
                    again.
                  </Text>
                )}
                {health.kind === 'loading' && (
                  <Text size="sm" c="dimmed">
                    Checking…
                  </Text>
                )}
              </Stack>
            </Card>
            <PocPanel />
          </Stack>
        </Container>
      </AppShell.Main>
    </AppShell>
  );
}

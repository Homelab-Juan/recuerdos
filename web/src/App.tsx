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
    const controller = new AbortController();
    void fetchHealth(controller.signal).then((state) => {
      if (!controller.signal.aborted) setHealth(state);
    });
    return () => controller.abort();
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
                    {health.message}. Start the server with{' '}
                    <code>make server-run</code> (or serve everything from the
                    Go binary).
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

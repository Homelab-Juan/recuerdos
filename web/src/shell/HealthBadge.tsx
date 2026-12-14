import { useEffect, useState } from 'react';
import { Badge, Group } from '@mantine/core';
import { t } from '../copy/en';
import { fetchHealth, type HealthState } from '../api';

/**
 * API health poll + status pill (extracted from App.tsx in task 05
 * so the topbar and the pre-auth headers share one truthful state).
 * Refetches on connectivity changes and foreground return: a health
 * state captured at mount goes stale in both directions (found on
 * real iOS, M5 §14).
 */
export function useHealth(): HealthState {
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

function Dot({ color }: { color: string }) {
  return (
    <span
      aria-hidden="true"
      style={{
        width: 8,
        height: 8,
        borderRadius: '50%',
        backgroundColor: color,
        flex: 'none',
      }}
    />
  );
}

/** The "API OK" status pill: real state in all three kinds, never faked. */
export function HealthBadge() {
  const health = useHealth();
  return health.kind === 'ok' ? (
    <Badge
      radius="xl"
      style={{ backgroundColor: 'var(--rz-chip-ok-bg)', color: 'var(--rz-chip-ok-fg)' }}
    >
      <Group gap={8} wrap="nowrap">
        <Dot color="var(--rz-ok)" />
        {t('api.ok')}
      </Group>
    </Badge>
  ) : health.kind === 'loading' ? (
    <Badge
      radius="xl"
      style={{ backgroundColor: 'var(--rz-surface-2)', color: 'var(--rz-text-soft)' }}
    >
      <Group gap={8} wrap="nowrap">
        <Dot color="var(--rz-text-muted)" />
        {t('api.connecting')}
      </Group>
    </Badge>
  ) : (
    <Badge
      radius="xl"
      style={{
        backgroundColor: 'var(--rz-danger-bg)',
        color: 'var(--rz-danger-fg)',
        border: '1px solid var(--rz-danger-border)',
      }}
    >
      <Group gap={8} wrap="nowrap">
        <Dot color="var(--rz-danger-fg)" />
        {t('api.unreachable')}
      </Group>
    </Badge>
  );
}

import { useEffect, useState } from 'react';
import { Badge, Group } from '@mantine/core';
import { CheckCircle, CircleDashed, WarningCircle } from '@phosphor-icons/react';
import { t } from '../copy/en';
import { fetchHealth, type HealthState } from '../api';

/**
 * API health poll + status pill (extracted from App.tsx in task 05
 * so the topbar and the pre-auth headers share one truthful state).
 * Refetches on connectivity changes and foreground return: a health
 * state captured at mount goes stale in both directions (found on
 * real iOS, M5 §14). Every state pairs an icon with its wording so
 * colour is never the only signal.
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

/** The "API OK" status pill: real state in all three kinds, never faked. */
export function HealthBadge() {
  const health = useHealth();
  return health.kind === 'ok' ? (
    <Badge
      radius="xl"
      style={{ backgroundColor: 'var(--rz-chip-ok-bg)', color: 'var(--rz-chip-ok-fg)' }}
    >
      <Group gap={6} wrap="nowrap">
        <CheckCircle size={14} weight="fill" aria-hidden="true" />
        {t('api.ok')}
      </Group>
    </Badge>
  ) : health.kind === 'loading' ? (
    <Badge
      radius="xl"
      style={{ backgroundColor: 'var(--rz-surface-2)', color: 'var(--rz-text-soft)' }}
    >
      <Group gap={6} wrap="nowrap">
        <CircleDashed size={14} aria-hidden="true" />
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
      <Group gap={6} wrap="nowrap">
        <WarningCircle size={14} weight="fill" aria-hidden="true" />
        {t('api.unreachable')}
      </Group>
    </Badge>
  );
}

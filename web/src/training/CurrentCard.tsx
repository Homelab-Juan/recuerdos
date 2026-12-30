import { useCallback, useEffect, useState } from 'react';
import { Alert, Badge, Button, Card, Group, SimpleGrid, Stack, Text, Title } from '@mantine/core';
import { AppLink } from '../shell/router';
import { ApiError } from '../auth/client';
import {
  getCurrent,
  getTrainingDoc,
  getTrainingStatus,
  readableTrainingError,
  type CurrentFeed,
  type TrainingStatus,
} from './api';
import { asLibState, localISO, type DocRoutine, type DocState } from './doc';
import { dayPlan } from '../vendor/opengym/load';

/** One day of the engine document's week, computed by the vendored openGym
 *  lib — the same computation the Plans page ran before the card moved here. */
interface CurrentWeekDay {
  iso: string;
  overridden: boolean;
  routines: string[];
}

/** The lazy openGym planning namespace computeCurrentWeek runs over. */
type DayPlanModule = Awaited<ReturnType<typeof dayPlan>>;

/** The moved week computation, pure: seven consecutive local days from
 *  today, each day's effective routines (effectiveRoutineIds) and override
 *  flag (dayOverridden) resolved to routine NAMES, raw ids as the fallback.
 *  Behind load.ts's lazy boundary — the 1.2 MB catalogue chunk never touches
 *  the shell (ADR 0026 S1). */
export function computeCurrentWeek(state: DocState | null, dp: DayPlanModule): CurrentWeekDay[] {
  const lib = asLibState(state);
  const today = localISO();
  const base = new Date();
  base.setHours(12, 0, 0, 0);
  const routinesById = new Map(((state?.routines ?? []) as DocRoutine[]).map((r) => [r.id, r]));
  const computed: CurrentWeekDay[] = [];
  for (let i = 0; i < 7; i += 1) {
    const day = new Date(base);
    day.setDate(base.getDate() + i);
    const iso = localISO(day);
    const ids = dp.effectiveRoutineIds(lib, iso, today) as string[];
    computed.push({
      iso,
      overridden: dp.dayOverridden(lib, iso, today) as boolean,
      routines: ids.map((id) => routinesById.get(id)?.name ?? id),
    });
  }
  return computed;
}

/** The session kind's badge colour (DESIGN §5: text never colour alone — the
 *  badge label carries the kind; the colour only reinforces it). */
export function sessionKindColor(kind: string): 'blue' | 'teal' | 'gray' {
  if (kind === 'program') return 'blue';
  if (kind === 'course') return 'teal';
  return 'gray';
}

/** A reservation's publish-state badge colour; anything the server does not
 *  model stays verbatim in gray rather than guessing. */
export function reserveStateColor(state: string): 'green' | 'yellow' | 'gray' {
  if (state === 'published') return 'green';
  if (state === 'unknown') return 'yellow';
  return 'gray';
}

/**
 * The live Current card (DESIGN §5 "Current vs history"): recent Speediance
 * sessions (source · as-of · state), the engine document's planned week, and
 * the templates this account reserved on the machine calendar — it leads the
 * Workouts tab, above the synced history table. The week grid moved here
 * verbatim from PlansPage; the synced history below is never presented as
 * current.
 *
 * Errors follow the pages' handleError: ApiError 401 unauthenticated → the
 * shell's re-login flow; 401 reconnect_required → the yellow reconnect alert;
 * 409 not_connected (or status.connected false) → the connect prompt;
 * anything else → readableTrainingError in a red Alert.
 */
export function CurrentCard({ onSessionExpired }: { onSessionExpired: (reason: string) => void }) {
  const [status, setStatus] = useState<TrainingStatus | null>(null);
  const [feed, setFeed] = useState<CurrentFeed | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [feedIssue, setFeedIssue] = useState<'reconnect_required' | 'not_connected' | null>(null);
  const [week, setWeek] = useState<CurrentWeekDay[] | null>(null);
  const [weekError, setWeekError] = useState<string | null>(null);

  const handleError = useCallback((e: unknown) => {
    if (e instanceof ApiError && e.status === 401 && e.code === 'unauthenticated') {
      onSessionExpired('Your Recuerdos session has expired or was revoked. Please log in again.');
    }
    setError(readableTrainingError(e));
  }, [onSessionExpired]);

  /** getCurrent on its own — the Refresh contract re-runs only this; the
   *  connection status and the document week are untouched. */
  const loadFeed = useCallback(async (): Promise<boolean> => {
    setError(null);
    setFeedIssue(null);
    try {
      setFeed(await getCurrent());
      return true;
    } catch (e) {
      setFeed(null);
      if (e instanceof ApiError && e.status === 401 && e.code === 'reconnect_required') setFeedIssue('reconnect_required');
      else if (e instanceof ApiError && e.status === 409 && e.code === 'not_connected') setFeedIssue('not_connected');
      else handleError(e);
      return false;
    }
  }, [handleError]);

  /** The week grid's computation (computeCurrentWeek, pure) over the live
   *  document: a week failure never takes the feed sections down with it. */
  const loadWeek = useCallback(async () => {
    try {
      const [doc, dp] = await Promise.all([getTrainingDoc(), dayPlan()]);
      setWeek(computeCurrentWeek(doc.state as DocState | null, dp));
      setWeekError(null);
    } catch (e) {
      setWeekError(e instanceof Error ? e.message : 'the document week could not load');
    }
  }, []);

  useEffect(() => {
    let live = true;
    (async () => {
      let s: TrainingStatus;
      try {
        s = await getTrainingStatus();
      } catch (e) {
        if (live) { handleError(e); setLoading(false); }
        return;
      }
      if (!live) return;
      setStatus(s);
      if (!s.connected) {
        // The feed is not asked of a disconnected account: the connect CTA
        // is the honest state, and getCurrent would only answer 409.
        setLoading(false);
        return;
      }
      const ok = await loadFeed();
      if (!live) return;
      setLoading(false);
      if (ok) void loadWeek();
    })();
    return () => { live = false; };
  }, [handleError, loadFeed, loadWeek]);

  const refresh = async () => {
    setRefreshing(true);
    await loadFeed();
    setRefreshing(false);
  };

  if (loading) {
    return <Text c="dimmed" data-testid="training-current-loading">Loading current…</Text>;
  }
  const notConnected = Boolean(status && !status.connected) || feedIssue === 'not_connected';
  return (
    <Card withBorder data-testid="training-current">
      <Stack gap="sm">
        <Group justify="space-between">
          <Title order={3}>Current</Title>
          <Button size="xs" variant="light" onClick={() => void refresh()} loading={refreshing} disabled={!navigator.onLine} data-testid="training-current-refresh">Refresh</Button>
        </Group>
        {error ? (
          <Alert color="red" data-testid="training-current-error">{error}</Alert>
        ) : feedIssue === 'reconnect_required' ? (
          <Stack gap="sm" data-testid="training-current-reconnect">
            <Alert color="yellow">Speediance authentication expired. Reconnect to resume synchronization.</Alert>
            <AppLink to="/training/settings">Connect account</AppLink>
          </Stack>
        ) : notConnected ? (
          <Stack gap="sm" data-testid="training-current-not-connected">
            <Text>Connect your Speediance account to see current sessions.</Text>
            <AppLink to="/training/settings">Connect account</AppLink>
          </Stack>
        ) : feed ? (
          <>
            <Stack gap="xs" data-testid="training-current-sessions">
              <Text fw={600}>Recent from Speediance</Text>
              <Text size="sm" c="dimmed">as of {new Date(feed.as_of).toLocaleString()} · last {feed.days} days</Text>
              {feed.sessions.length === 0 ? (
                <Text size="sm" c="dimmed">Nothing recorded in the last {feed.days} days.</Text>
              ) : feed.sessions.map((s) => (
                <Group key={s.training_id} justify="space-between" wrap="wrap" gap="sm">
                  <Group gap={6} wrap="wrap">
                    <Text size="sm">{s.date ?? '—'}</Text>
                    <Text size="sm" fw={600}>{s.title}</Text>
                    <Badge size="xs" variant="light" color={sessionKindColor(s.kind)}>{s.kind || 'unknown'}</Badge>
                  </Group>
                  <Text size="xs" c="dimmed">{Math.round(s.duration_secs / 60)} min · {s.calories} kcal · volume {Math.round(s.volume)}</Text>
                </Group>
              ))}
            </Stack>
            <Stack gap="xs" data-testid="training-current-week">
              <Text fw={600}>Planned this week</Text>
              <Text size="sm" c="dimmed">The engine document's week; openGym computes each day's routines.</Text>
              {weekError ? (
                <Alert color="red">{weekError}</Alert>
              ) : !week ? (
                <Text size="sm" c="dimmed">Loading the document week…</Text>
              ) : (
                <Card withBorder>
                  <SimpleGrid cols={{ base: 1, sm: 2, lg: 4 }} data-testid="doc-week">
                    {week.map((day) => (
                      <Card key={day.iso} withBorder p="sm">
                        <Stack gap={2}>
                          <Group gap={6} wrap="nowrap">
                            <Text size="sm" fw={600}>
                              {new Date(`${day.iso}T12:00:00`).toLocaleDateString(undefined, { weekday: 'short' })} {day.iso.slice(5)}
                            </Text>
                            {day.overridden && <Badge size="xs" variant="light" color="grape">edited</Badge>}
                          </Group>
                          {day.routines.length > 0
                            ? day.routines.map((n, j) => <Text key={`${day.iso}-${j}`} size="xs">{n}</Text>)
                            : <Text size="xs" c="dimmed">Rest or free day</Text>}
                        </Stack>
                      </Card>
                    ))}
                  </SimpleGrid>
                </Card>
              )}
            </Stack>
            <Stack gap="xs" data-testid="training-current-reserved">
              <Text fw={600}>Reserved on the machine</Text>
              <Text size="sm" c="dimmed">Templates this account published with a calendar date.</Text>
              {feed.reserved.length === 0 ? (
                <Text size="sm" c="dimmed">No templates reserved yet — publish a plan with a date.</Text>
              ) : feed.reserved.map((r) => (
                <Group key={r.plan_id} justify="space-between" wrap="wrap" gap="sm">
                  <Group gap={6} wrap="wrap">
                    <Text size="sm">{r.scheduled_date}</Text>
                    <Text size="sm" fw={600}>{r.plan_name}</Text>
                    <Text size="xs" c="dimmed">template {r.template_code}</Text>
                  </Group>
                  <Badge size="xs" variant="light" color={reserveStateColor(r.state)}>{r.state}</Badge>
                </Group>
              ))}
            </Stack>
          </>
        ) : null}
      </Stack>
    </Card>
  );
}
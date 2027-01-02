import { useCallback, useEffect, useState } from 'react';
import { Alert, Badge, Button } from '@mantine/core';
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
    return <p className="rz-loading" data-testid="training-current-loading">Loading current…</p>;
  }
  const notConnected = Boolean(status && !status.connected) || feedIssue === 'not_connected';
  return (
    <section className="rz-panel rz-current-panel" data-testid="training-current">
      <div className="rz-panel-head">
        <h2 className="rz-section-title">Current</h2>
        <Button
          size="xs"
          variant="light"
          onClick={() => void refresh()}
          loading={refreshing}
          disabled={!navigator.onLine}
          data-testid="training-current-refresh"
        >Refresh</Button>
      </div>
      <div className="rz-stack rz-current-body">
        {error ? (
          <Alert color="red" data-testid="training-current-error">{error}</Alert>
        ) : feedIssue === 'reconnect_required' ? (
          <div className="rz-stack" data-testid="training-current-reconnect">
            <Alert color="yellow">Speediance authentication expired. Reconnect to resume synchronization.</Alert>
            <AppLink to="/training/settings" className="rz-link">Connect account</AppLink>
          </div>
        ) : notConnected ? (
          <div className="rz-stack" data-testid="training-current-not-connected">
            <p className="rz-panel-sub">Connect your Speediance account to see current sessions.</p>
            <AppLink to="/training/settings" className="rz-link">Connect account</AppLink>
          </div>
        ) : feed ? (
          <>
            <section className="rz-current-section" data-testid="training-current-sessions">
              <h3 className="rz-section-title">Recent from Speediance</h3>
              <p className="rz-train-meta">
                <span>as of {new Date(feed.as_of).toLocaleString()}</span>
                <span>last {feed.days} days</span>
              </p>
              {feed.sessions.length === 0 ? (
                <p className="rz-panel-sub">Nothing recorded in the last {feed.days} days.</p>
              ) : (
                <div className="rz-list">
                  {feed.sessions.map((s) => (
                    <div className="rz-row rz-session-row" key={s.training_id}>
                      <div className="rz-row-main">
                        <div className="rz-session-titleline">
                          <span className="rz-session-date">{s.date ?? '—'}</span>
                          <span className="rz-row-title">{s.title}</span>
                          <Badge size="xs" variant="light" color={sessionKindColor(s.kind)}>{s.kind || 'unknown'}</Badge>
                        </div>
                      </div>
                      <div className="rz-session-facts">
                        <span>{Math.round(s.duration_secs / 60)} min</span>
                        <span>{s.calories} kcal</span>
                        <span>volume {Math.round(s.volume)}</span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>

            <section className="rz-current-section" data-testid="training-current-week">
              <h3 className="rz-section-title">Planned this week</h3>
              <p className="rz-panel-sub">The engine document&apos;s week; openGym computes each day&apos;s routines.</p>
              {weekError ? (
                <Alert color="red">{weekError}</Alert>
              ) : !week ? (
                <p className="rz-loading">Loading the document week…</p>
              ) : (
                <div className="rz-week-grid" data-testid="doc-week">
                  {week.map((day) => (
                    <div className="rz-week-day" key={day.iso}>
                      <div className="rz-week-day-head">
                        <span className="rz-week-date">
                          {new Date(`${day.iso}T12:00:00`).toLocaleDateString(undefined, { weekday: 'short' })} {day.iso.slice(5)}
                        </span>
                        {day.overridden && <Badge size="xs" variant="light" color="grape">edited</Badge>}
                      </div>
                      {day.routines.length > 0
                        ? day.routines.map((n, j) => <span className="rz-week-routine" key={`${day.iso}-${j}`}>{n}</span>)
                        : <span className="rz-week-rest">Rest or free day</span>}
                    </div>
                  ))}
                </div>
              )}
            </section>

            <section className="rz-current-section" data-testid="training-current-reserved">
              <h3 className="rz-section-title">Reserved on the machine</h3>
              <p className="rz-panel-sub">Templates this account published with a calendar date.</p>
              {feed.reserved.length === 0 ? (
                /* unslop-anything-ignore em-dash */
                <p className="rz-panel-sub">No templates reserved yet — publish a plan with a date.</p>
              ) : (
                <div className="rz-list">
                  {feed.reserved.map((r) => (
                    <div className="rz-row rz-session-row" key={r.plan_id}>
                      <div className="rz-row-main">
                        <div className="rz-session-titleline">
                          <span className="rz-session-date">{r.scheduled_date}</span>
                          <span className="rz-row-title">{r.plan_name}</span>
                          <span className="rz-row-meta">template {r.template_code}</span>
                        </div>
                      </div>
                      <Badge size="xs" variant="light" color={reserveStateColor(r.state)}>{r.state}</Badge>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </>
        ) : null}
      </div>
    </section>
  );
}

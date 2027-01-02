import { useCallback, useEffect, useMemo, useState } from 'react';
import { useLiveQuery } from '@tanstack/react-db';
import {
  Alert,
  Autocomplete,
  Badge,
  Button,
  Checkbox,
  Code,
  Group,
  Modal,
  NumberInput,
  PasswordInput,
  Progress,
  SegmentedControl,
  Select,
  Table,
  Textarea,
  TextInput,
} from '@mantine/core';
import { AppLink } from '../shell/router';
import { Sheet } from '../shell/Sheet';
import { usePrimaryAction, type PrimaryActionDef } from '../shell/PrimaryAction';
import { Plus } from '@phosphor-icons/react';
import { ApiError } from '../auth/client';
import {
  annotateWorkout,
  connectSpeediance,
  createPlan,
  deletePlan,
  disconnectSpeediance,
  getTrainingDoc,
  putTrainingDoc,
  getTrainingStatus,
  listExerciseLibrary,
  listPlanVersions,
  feedOpenGymWeight,
  listPreferences,
  previewPlan,
  publishPlan,
  readableTrainingError,
  setPreference,
  syncTraining,
  updatePlan,
  type PlanExercise,
  type PlanSet,
  type LibraryExercise,
  type PublishPreview,
  type TrainingPlan,
  type TrainingPlanVersion,
  type TrainingPreference,
  type TrainingStatus,
  type Workout,
} from './api';
import {
  appendRoutineEx,
  appendSet,
  asLibState,
  coverageCounts,
  docWorkouts,
  joinCalories,
  localISO,
  readySlugs,
  recentWeighIns,
  renameRoutine,
  type DocRoutine,
  type DocSet,
  type DocState,
  type DocWorkoutRow,
} from './doc';
import { muscleList, plural } from './muscleLabels';
import { BodyMap } from './BodyMap';
import { CurrentCard } from './CurrentCard';
import { ExerciseRow } from './ExerciseRow';
import { jobErrorText, requestAdapt } from './coach';
import { catalogue, dayPlan, exerciseData, muscleTargets, planning, recovery, speedianceMap, streak, weighIns } from '../vendor/opengym/load';
import { CoachPanel } from './CoachPanel';
import { useTrainingData } from './TrainingDataProvider';

const PREF_KIND_LABELS: Record<string, string> = {
  avoid_exercise: 'Avoid exercise',
  equipment: 'Available equipment',
  note: 'Preference note',
};

export function TrainingPage({
  section,
  onSessionExpired,
}: {
  section: string;
  onSessionExpired: (reason: string) => void;
}) {
  switch (section) {
    case 'workouts':
      return <WorkoutsPage onSessionExpired={onSessionExpired} />;
    case 'plans':
      return <PlansPage onSessionExpired={onSessionExpired} />;
    case 'coach':
      return <CoachPanel onSessionExpired={onSessionExpired} />;
    case 'settings':
      return <TrainingSettingsPage onSessionExpired={onSessionExpired} />;
    default:
      return <TrainingSummaryPage onSessionExpired={onSessionExpired} />;
  }
}

function useStatus(onSessionExpired: (reason: string) => void) {
  const [status, setStatus] = useState<TrainingStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const reload = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const current = await getTrainingStatus();
      setStatus(current);
      if (current.requires_action === 'reconnect') {
        setError('Speediance authentication expired. Reconnect to resume synchronization.');
      }
    } catch (e) {
      setError(readableTrainingError(e));
      if (e instanceof Error && 'code' in e && e.code === 'unauthenticated') {
        onSessionExpired('Your session has expired or was revoked. Please log in again.');
      }
    } finally {
      setLoading(false);
    }
  }, [onSessionExpired]);
  useEffect(() => {
    void reload();
    const refetch = () => {
      if (document.visibilityState === 'visible' || navigator.onLine) void reload();
    };
    window.addEventListener('online', refetch);
    document.addEventListener('visibilitychange', refetch);
    const timer = window.setInterval(() => { if (document.visibilityState === 'visible') void reload(); }, 30_000);
    return () => {
      window.removeEventListener('online', refetch);
      document.removeEventListener('visibilitychange', refetch);
      window.clearInterval(timer);
    };
  }, [reload]);
  return { status, error, loading, reload, setError };
}

interface RoutinesDoc {
  routines: Array<{
    id: string;
    name: string;
    emoji: string;
    ex: Array<{ id: string; name: string; target: { sets?: number; reps?: number; sec?: number; w?: number } | null }>;
  }>;
}

/** A routine slot's stored target as a readable label (openGym's slot
 *  shape: sets/reps for strength, sec for timed work, w for a load). */
function targetLabel(t: { sets?: number; reps?: number; sec?: number; w?: number }): string {
  const parts: string[] = [];
  if (t.sec) parts.push(`${t.sets ?? 1}×${t.sec}s`);
  else if (t.sets || t.reps) parts.push(`${t.sets ?? '?'}×${t.reps ?? '?'}`);
  if (typeof t.w === 'number') parts.push(`@ ${t.w}`);
  return parts.join(' ') || 'target set';
}

/** The lazy openGym namespace a screen paints exercise rows with: the merged
 *  speedianceMap() module (the Speediance→openGym resolver beside the
 *  catalogue's EXIDX/imgSrc/figureOf) plus the owner's figure setting, read
 *  once off the engine document where the namespace loads (ADR 0026 S1 — the
 *  1.2 MB catalogue chunk never touches the shell). */
type OgMap = Awaited<ReturnType<typeof speedianceMap>>;
interface OgPlane { map: OgMap; figure: 'female' | 'male' }

/** A plan exercise's sets as one readable line — the editor's JSON is the
 *  record; this is the row's summary. */
function setSummary(sets: PlanSet[]): string {
  if (!sets.length) return 'no sets';
  const first = sets[0];
  const one = first.seconds != null ? `${first.seconds}s`
    : first.weight ? `${first.reps} @ ${first.weight} kg`
    : `${first.reps} reps`;
  const uniform = sets.every((s) => s.reps === first.reps && s.weight === first.weight && s.seconds === first.seconds);
  return uniform ? `${sets.length} × ${one}` : `${sets.length} sets (mixed)`;
}

interface DashData {
  counts: { below: number; in: number; above: number };
  rows: Array<{ slug: string; name: string; sets: number; lo: number; hi: number; status: string }>;
  mostRoom: { slug: string; name: string; sets: number; lo: number; hi: number } | null;
  ready: string[];
  hints: string[];
  streakWeeks: number;
  tally: { done: number; planned: number } | null;
  left: { left: number; of: number; done: number } | null;
  weigh: {
    entries: Array<{ d: string; w: number; t?: number }>;
    last: { d: string; w: number; t?: number } | null;
    prev: { d: string; w: number; t?: number } | null;
    rate: number | null;
  };
  empty: boolean;
}

function TrainingSummaryPage({ onSessionExpired }: { onSessionExpired: (reason: string) => void }) {
  const { status, error, loading, reload } = useStatus(onSessionExpired);
  // ADR 0026 S3c — the dashboard: openGym's lib computes, Mantine paints.
  // Every number below is a vendored lib function over the engine document;
  // the modules load lazily so the 1.2 MB catalogue chunk stays out of the
  // shell (S1's boundary).
  const [dash, setDash] = useState<DashData | null>(null);
  const [dashError, setDashError] = useState<string | null>(null);
  const [dashNonce, setDashNonce] = useState(0);
  useEffect(() => {
    let live = true;
    (async () => {
      try {
        const [doc, mt, rec, st, pl, wi] = await Promise.all([
          getTrainingDoc(), muscleTargets(), recovery(), streak(), planning(), weighIns(),
        ]);
        if (!live) return;
        const state = (doc.state ?? {}) as DocState;
        const today = localISO();
        const now = Date.now();
        const rows = mt.weeklyMuscleSets(state, today) as DashData['rows'];
        const fatigue = rec.fatigueOf((state.workouts ?? []) as never, now) as Record<string, number>;
        // recoveryHint returns ONE hint object (or null) — the vendored lib's
        // contract (recovery-hint.js:75). Casting it to an array made every
        // real hint crash `.flatMap` and hid the whole dashboard in
        // production. Wrap instead of cast.
        const hint = rec.recoveryHint(asLibState(state), { now, today, fatigue }) as
          | Record<string, unknown>
          | null;
        const hints = hint ? [hint] : [];
        setDash({
          counts: coverageCounts(rows),
          rows,
          mostRoom: mt.mostRoom(rows) as DashData['mostRoom'],
          ready: readySlugs(fatigue, rec.FATIGUE_READY_BELOW),
          hints: hints.flatMap((h) => (rec.hintText(h, today) as string[] | null) ?? []),
          streakWeeks: st.streakWeeks(asLibState(state), today) as number,
          tally: pl.weekTally(asLibState(state), today) as DashData['tally'],
          left: pl.workoutsLeft(state, today) as DashData['left'],
          weigh: {
            entries: recentWeighIns(state, 7),
            last: recentWeighIns(state, 1)[0] ?? null,
            prev: (() => { const e = recentWeighIns(state, 2); return e.length > 1 ? e[0] : null; })(),
            rate: (() => {
              const r = wi.weightRate((state.bodyweight ?? []) as never, { days: 21 }) as
                { enough: boolean; perWeek?: number } | null;
              return r && r.enough && typeof r.perWeek === 'number' ? r.perWeek : null;
            })(),
          },
          empty: docWorkouts(state).length === 0,
        });
      } catch (e) {
        if (live) setDashError(e instanceof Error ? e.message : 'the dashboard could not load');
      }
    })();
    return () => { live = false; };
  }, [dashNonce]);

  return (
    <div className="rz-stack" data-testid="training-summary">
      <div className="rz-page-head">
        <div>
          <h1 className="rz-page-title">Training</h1>
          <p className="rz-page-sub">Your engine document, weekly muscles and the plan that drives them.</p>
        </div>
        <div className="rz-actions">
          <Button variant="light" onClick={() => setDashNonce((n) => n + 1)} data-testid="training-dashboard-refresh">Refresh dashboard</Button>
          <Button variant="light" onClick={() => void reload()} loading={loading}>Refresh status</Button>
        </div>
      </div>
      {error && <Alert color={status?.requires_action === 'reconnect' ? 'yellow' : 'red'}>{error}</Alert>}
      {dashError && <Alert color="red">{dashError}</Alert>}
      {loading && !status ? <p className="rz-loading">Loading training status…</p> : null}
      {status?.connected ? (
        <>
          <p className="rz-panel-sub">Your Speediance account is connected in {status.connection?.region}. The engine document is the record (ADR 0026); source data is not treated as a performance diagnosis.</p>
          <div className="rz-stats rz-stats-3">
            <MetricCard label="Workout sessions" value={status.session_count} />
            <MetricCard label="Covered sync windows" value={status.covered_windows} />
            <MetricCard label="Plans" value={status.plan_count} />
          </div>
          <div className="rz-train-meta">
            <span>Last successful sync: {status.last_sync_at ? new Date(status.last_sync_at).toLocaleString() : 'Not synchronized yet'}</span>
            <span>Status: {status.sync_state}</span>
          </div>
        </>
      ) : !loading ? (
        <section className="rz-panel">
          <div className="rz-empty" style={{ border: 'none', background: 'none', padding: '8px 0' }}>
            <span className="rz-empty-title">Connect a Speediance account</span>
            <span className="rz-empty-body">Connect a Speediance account to import your workout history.</span>
            <AppLink to="/training/settings" className="rz-link">Connect account</AppLink>
          </div>
        </section>
      ) : null}
      {dash?.empty ? (
        <section className="rz-panel">
          <div className="rz-empty">
            <span className="rz-empty-body">
              {/* unslop-anything-ignore em-dash */}
              The document holds no workouts yet — the dashboard wakes up with the first logged set.
            </span>
          </div>
        </section>
      ) : dash ? (
        <div className="rz-dash-grid" data-testid="training-dashboard">
          <section className="rz-panel rz-muscle-panel" data-testid="dashboard-muscles">
            <div className="rz-panel-head">
              <h2 className="rz-section-title">Muscles this week</h2>
            </div>
            {/* ADR 0026 S3f — the picture: the body map shades every muscle
                by this week's sets, relative to the hardest-worked one. The
                rows below stay: the map is the picture, the text is the
                sentence (and the read-only map announces itself in one). */}
            <BodyMap
              testId="training-body-map"
              load={Object.fromEntries(dash.rows.map((r) => [r.slug, r.sets] as const))}
            />
            <div className="rz-muscle-list">
              {dash.rows.map((r) => (
                <div className="rz-muscle-row" key={r.slug}>
                  <span className="rz-muscle-name">{r.name}</span>
                  <span className="rz-muscle-side">
                    <span className="rz-muscle-num">{r.sets} / {r.lo}–{r.hi}</span>
                    <Badge size="sm" color={r.status === 'below' ? 'yellow' : r.status === 'above' ? 'grape' : 'teal'} variant="light">{r.status}</Badge>
                  </span>
                </div>
              ))}
            </div>
            {dash.mostRoom ? (
              <p className="rz-panel-sub">{dash.mostRoom.name} has the most room this week ({dash.mostRoom.sets} sets, {dash.mostRoom.lo}–{dash.mostRoom.hi} wanted).</p>
            ) : null}
            <p className="rz-muscle-tally">
              <span>{dash.counts.below} below ·</span>
              <span>{dash.counts.in} in range ·</span>
              <span>{dash.counts.above} above</span>
            </p>
          </section>

          <div className="rz-dash-side">
            <section className="rz-panel" data-testid="dashboard-recovery">
              <div className="rz-panel-head">
                <h2 className="rz-section-title">Ready to train</h2>
              </div>
              {dash.ready.length > 0 ? (
                <p className="rz-panel-sub">{plural(dash.ready.length, 'muscle group')} recovered: {muscleList(dash.ready)}</p>
              ) : (
                <p className="rz-panel-sub">Nothing is fully recovered yet. Fatigue is still doing its job.</p>
              )}
              {dash.hints.length > 0 && (
                <ul className="rz-hint-list">
                  {dash.hints.map((h, i) => <li key={i}>{h}</li>)}
                </ul>
              )}
            </section>

            <section className="rz-panel rz-streak-panel" data-testid="dashboard-streak">
              <div className="rz-panel-head">
                <h2 className="rz-section-title">Streak</h2>
              </div>
              <span className="rz-streak-value">{dash.streakWeeks}</span>
              <p className="rz-panel-sub">
                {dash.streakWeeks === 1 ? 'One consecutive week' : `${dash.streakWeeks} consecutive weeks`} with a planned workout done. The streak counts weeks, not days.
              </p>
            </section>

            <section className="rz-panel" data-testid="dashboard-week">
              <div className="rz-panel-head">
                <h2 className="rz-section-title">This week</h2>
              </div>
              {dash.tally ? (
                <>
                  <Progress
                    value={dash.tally.planned ? Math.round((dash.tally.done / dash.tally.planned) * 100) : 0}
                    aria-label="Planned workouts done this week"
                  />
                  {dash.tally.planned === 0
                    ? <p className="rz-panel-sub">No planned workouts this week yet. Fill the week in the plans editor, or ask the Coach.</p>
                    : <p className="rz-panel-sub">{dash.tally.done} of {dash.tally.planned} planned workout{dash.tally.planned === 1 ? '' : 's'} done</p>}
                </>
              ) : <p className="rz-panel-sub">No plan to count down yet. Log a set and the week speaks.</p>}
              {dash.left ? <p className="rz-footnote">{dash.left.left} of {dash.left.of} remaining ({dash.left.done} done).</p> : null}
            </section>

            <section className="rz-panel" data-testid="dashboard-weight">
              <div className="rz-panel-head">
                <h2 className="rz-section-title">Weight (document)</h2>
              </div>
              {dash.weigh.last ? (
                <>
                  <div className="rz-weight-head">
                    <span className="rz-stat-value">{dash.weigh.last.w} kg</span>
                    {dash.weigh.prev ? (
                      <Badge variant="light" size="sm" color={dash.weigh.last.w <= dash.weigh.prev.w ? 'teal' : 'yellow'}>
                        {dash.weigh.last.w - dash.weigh.prev.w >= 0 ? '+' : ''}{Math.round((dash.weigh.last.w - dash.weigh.prev.w) * 10) / 10} kg vs previous
                      </Badge>
                    ) : null}
                  </div>
                  {dash.weigh.rate !== null ? (
                    <p className="rz-footnote">21-day rate ≈ {Math.round(dash.weigh.rate * 100) / 100} kg/week</p>
                  ) : null}
                  <div className="rz-weight-list">
                    {dash.weigh.entries.map((e) => (
                      <div className="rz-weight-row" key={e.d}>
                        <span>{e.d}</span>
                        <span>{e.w} kg</span>
                      </div>
                    ))}
                  </div>
                </>
              ) : (
                <p className="rz-panel-sub">No weigh-ins yet. Pair a scale in Health and weigh in; the feed fills this card.</p>
              )}
            </section>
          </div>
        </div>
      ) : null}
      <div className="rz-train-links">
        <AppLink to="/training/workouts" className="rz-link">View workouts</AppLink>
        <AppLink to="/training/plans" className="rz-link">Manage plans</AppLink>
        <AppLink to="/training/settings" className="rz-link">Connection &amp; sync</AppLink>
      </div>
    </div>
  );
}

function MetricCard({ label, value }: { label: string; value: number }) {
  return (
    <div className="rz-stat">
      <span className="rz-stat-label">{label}</span>
      <span className="rz-stat-value">{value}</span>
    </div>
  );
}

function TrainingSettingsPage({ onSessionExpired }: { onSessionExpired: (reason: string) => void }) {
  const { status, error, loading, reload, setError } = useStatus(onSessionExpired);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [region, setRegion] = useState<string | null>('Global');
  const [deviceType, setDeviceType] = useState<number>(1);
  const [remember, setRemember] = useState(false);
  const [working, setWorking] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [days, setDays] = useState<number>(7);
  const [preferences, setPreferences] = useState<TrainingPreference[]>([]);
  const [prefKind, setPrefKind] = useState<string | null>('avoid_exercise');
  const [prefSubject, setPrefSubject] = useState('');
  const [prefValue, setPrefValue] = useState('');
  const connected = Boolean(status?.connected);

  useEffect(() => {
    if (status?.connection) {
      setRegion(status.connection.region);
      setDeviceType(status.connection.device_type || 1);
    }
  }, [status?.connection?.region, status?.connection?.device_type]);

  const reloadPreferences = useCallback(async () => {
    try { setPreferences(await listPreferences()); } catch { setPreferences([]); }
  }, []);
  useEffect(() => { void reloadPreferences(); }, [reloadPreferences]);

  const connect = async () => {
    if (!region || !email.trim() || !password) return;
    setWorking(true); setError(null); setNotice(null);
    try {
      await connectSpeediance(email, password, region as 'Global' | 'EU', deviceType, remember);
      setEmail(''); setPassword('');
      setNotice(remember
        ? 'Account connected. Encrypted credentials are saved for your user only. Choose a history range and select Sync now to import workouts.'
        : 'Account connected. Choose a history range and select Sync now to import workouts.');
      await reload();
    } catch (e) {
      setError(readableTrainingError(e));
    } finally {
      setPassword(''); setWorking(false);
    }
  };

  const sync = async () => {
    setWorking(true); setError(null); setNotice(null);
    try {
      const result = await syncTraining(days);
      const skipped = result.skipped > 0 ? `, ${result.skipped} skipped (non-machine provider records)` : '';
      setNotice(`Sync complete: ${result.imported} imported, ${result.updated} updated, ${result.replayed} unchanged${skipped}. Covered ${result.covered_from} through ${result.covered_to}.`);
      await reload();
    } catch (e) {
      setError(readableTrainingError(e));
      await reload();
    } finally { setWorking(false); }
  };

  const disconnect = async () => {
    if (!window.confirm('Disconnect Speediance? Imported history and Recuerdos plans will remain. The saved token and any encrypted credentials will be deleted.')) return;
    setWorking(true); setError(null);
    try {
      await disconnectSpeediance();
      setNotice('Disconnected. Imported workout history remains in Recuerdos.');
      await reload();
    } catch (e) { setError(readableTrainingError(e)); }
    finally { setWorking(false); }
  };

  const [feedWorking, setFeedWorking] = useState(false);
  const [feedNotice, setFeedNotice] = useState<{ text: string; ok: boolean } | null>(null);
  const feedOpenGym = async () => {
    setFeedWorking(true); setFeedNotice(null);
    try {
      const rep = await feedOpenGymWeight();
      setFeedNotice({
        ok: true,
        text: rep.unchanged
          ? 'Everything is already in sync. Nothing to push.'
          : `Weight feed: ${rep.pushed} day${rep.pushed === 1 ? '' : 's'} pushed, ${rep.replaced} replaced, ${rep.preserved} preserved (rev ${rep.revBefore} → ${rep.revAfter}).`,
      });
    } catch (e) {
      const text = e instanceof ApiError && e.status === 503
        ? 'The weight feed is unconfigured.'
        : e instanceof ApiError && e.status === 409
          ? 'The training document has no owner or content yet, or the revision conflict persisted. Run it again.'
          : readableTrainingError(e);
      setFeedNotice({ text, ok: false });
    } finally { setFeedWorking(false); }
  };

  const savePreference = async () => {
    if (!prefKind || !prefSubject.trim()) return;
    setWorking(true); setError(null);
    try {
      await setPreference({ kind: prefKind as TrainingPreference['kind'], subject: prefSubject, value: prefValue });
      setPrefSubject(''); setPrefValue('');
      await reloadPreferences();
    } catch (e) { setError(readableTrainingError(e)); }
    finally { setWorking(false); }
  };

  return (
    <div className="rz-stack" data-testid="training-settings">
      <div className="rz-page-head">
        <div>
          <h1 className="rz-page-title">Training settings</h1>
          <p className="rz-page-sub">Speediance connection, weight feed and exercise preferences.</p>
        </div>
      </div>
      {error && <Alert color="red" data-testid="training-error">{error}</Alert>}
      {notice && <Alert color="green">{notice}</Alert>}
      {loading && <p className="rz-loading">Loading connection status…</p>}
      {connected ? (
        <section className="rz-panel">
          <div className="rz-panel-head">
            <h2 className="rz-section-title">Speediance account</h2>
            <Badge color={status?.sync_state === 'auth_expired' ? 'yellow' : 'green'}>{status?.sync_state}</Badge>
          </div>
          <div className="rz-train-facts">
            <span>Connected</span>
            <span>Region {status?.connection?.region}</span>
            <span>Cloud catalogue/publish device type {status?.connection?.device_type}</span>
          </div>
          <p className="rz-panel-sub">Account identity is bound privately to your Recuerdos user.</p>
          <p className="rz-panel-sub">Last successful sync: {status?.last_sync_at ? new Date(status.last_sync_at).toLocaleString() : 'Never'}.</p>
          <p className="rz-footnote">Last run counts: fetched {status?.last_fetched ?? 0}, imported {status?.last_imported ?? 0}, updated {status?.last_updated ?? 0}, skipped {status?.last_skipped ?? 0}, failed {status?.last_failed ?? 0}.</p>
          <p className="rz-panel-sub">
            {status?.credentials_saved
              ? 'Encrypted credentials are saved on the server for this account. Only your Recuerdos user can use them to re-authenticate when the Speediance token expires.'
              : status?.credential_storage === false
                ? 'Server credential encryption is not configured, so credentials are not saved; reconnect manually when the token expires.'
                : 'Credentials are not saved; reconnect manually when the Speediance token expires.'}
          </p>
          {status?.requires_action === 'reconnect' && (
            <Alert color="yellow" style={{ marginTop: 12 }}>The saved session token expired. If saved credentials are available, Recuerdos retries sign-in automatically; otherwise reconnect manually.</Alert>
          )}
          <div className="rz-sync-row">
            <NumberInput
              label="History window (days)"
              min={1}
              max={3650}
              value={days}
              onChange={(v) => setDays(typeof v === 'number' ? v : 7)}
            />
            <div className="rz-actions">
              <Button onClick={() => void sync()} loading={working} disabled={!navigator.onLine}>Sync now</Button>
              <Button variant="light" color="red" onClick={() => void disconnect()} loading={working} disabled={!navigator.onLine}>Disconnect</Button>
            </div>
          </div>
        </section>
      ) : (
        <section className="rz-panel">
          <div className="rz-panel-head">
            <h2 className="rz-section-title">Connect Speediance</h2>
          </div>
          <Alert color="yellow">Connecting performs an explicit Speediance software login. It may affect the official app session; Gym Monster 2 and session-slot behavior have not been validated. Do not connect a real account until the owner-supervised checks in ADR 0021 are complete.</Alert>
          <p className="rz-panel-sub" style={{ marginTop: 12 }}>Credentials are sent over HTTPS for one provisioning request. Unless you opt in below, Recuerdos stores only the resulting session token and account identity in protected per-connection storage.</p>
          <div className="rz-form-grid">
            <TextInput label="Speediance email" autoComplete="username" value={email} onChange={(e) => setEmail(e.currentTarget.value)} />
            <PasswordInput label="Speediance password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.currentTarget.value)} />
            <Select label="Account region" data={['Global', 'EU']} value={region} onChange={setRegion} allowDeselect={false} />
            <NumberInput label="Cloud catalogue device type" min={1} max={99} value={deviceType} onChange={(v) => setDeviceType(typeof v === 'number' ? v : 1)} description="Used only for the exercise catalogue and publishing. History retrieval is account-scoped and does not send this value." />
          </div>
          <div className="rz-pref-check">
            <Checkbox
              label="Remember credentials on the server"
              description="Stored encrypted at rest. Only your Recuerdos user can use them to re-authenticate automatically when the Speediance token expires."
              checked={remember}
              onChange={(e) => setRemember(e.currentTarget.checked)}
              disabled={status?.credential_storage === false}
            />
            {status?.credential_storage === false && <p className="rz-footnote">Server credential encryption is not configured. You can still connect, but you will need to reconnect manually when the token expires.</p>}
          </div>
          <div className="rz-actions">
            <Button onClick={() => void connect()} loading={working} disabled={!navigator.onLine || !email.trim() || !password || !region}>Connect</Button>
            {status?.requires_action === 'reconnect' && <p className="rz-footnote" style={{ margin: 0 }}>Reconnect uses an explicit account login; it may affect the Speediance app session. This cloud behavior has not been validated.</p>}
          </div>
        </section>
      )}
      <section className="rz-panel" data-testid="training-opengym-feed">
        <div className="rz-panel-head">
          <h2 className="rz-section-title">Weight feed</h2>
        </div>
        <p className="rz-panel-sub">Pushes your weight feed into the training document: paired-scale weight, plus body composition from OkOK when it reports. Training history arrives from the machine's own sync.</p>
        {feedNotice && <Alert color={feedNotice.ok ? 'green' : 'yellow'} data-testid="training-opengym-feed-notice" style={{ marginTop: 10 }}>{feedNotice.text}</Alert>}
        <div className="rz-actions" style={{ marginTop: 12 }}>
          <Button onClick={() => void feedOpenGym()} loading={feedWorking} disabled={!navigator.onLine}>Sync weights now</Button>
        </div>
      </section>
      {connected && status?.requires_action === 'reconnect' && (
        <section className="rz-panel">
          <div className="rz-panel-head">
            <h2 className="rz-section-title">Reconnect account</h2>
          </div>
          <div className="rz-form-grid">
            <TextInput label="Speediance email" autoComplete="username" value={email} onChange={(e) => setEmail(e.currentTarget.value)} />
            <PasswordInput label="Speediance password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.currentTarget.value)} />
            <Select label="Account region" data={['Global', 'EU']} value={region} onChange={setRegion} allowDeselect={false} />
            <NumberInput label="Cloud catalogue device type" min={1} max={99} value={deviceType} onChange={(v) => setDeviceType(typeof v === 'number' ? v : 1)} />
          </div>
          <div className="rz-pref-check">
            <Checkbox
              label="Remember credentials on the server"
              description="Encrypted at rest; leave unchecked to delete any previously saved credentials."
              checked={remember}
              onChange={(e) => setRemember(e.currentTarget.checked)}
              disabled={status?.credential_storage === false}
            />
          </div>
          <div className="rz-actions">
            <Button onClick={() => void connect()} loading={working} disabled={!navigator.onLine || !email.trim() || !password || !region}>Reconnect</Button>
          </div>
          <p className="rz-footnote">A fresh cloud login uses App_type SOFTWARE; whether that affects the official app session remains unverified.</p>
        </section>
      )}
      <section className="rz-panel">
        <div className="rz-panel-head">
          <h2 className="rz-section-title">Exercise preferences and restrictions</h2>
        </div>
        <p className="rz-panel-sub">Stored as structured Training context, not only chat history. Pain notes are not a diagnosis.</p>
        <div className="rz-pref-form">
          <Select
            label="Type"
            data={[
              { value: 'avoid_exercise', label: 'Avoid exercise' },
              { value: 'equipment', label: 'Available equipment' },
              { value: 'note', label: 'Preference note' },
            ]}
            value={prefKind}
            onChange={setPrefKind}
          />
          <TextInput label="Exercise or subject" value={prefSubject} onChange={(e) => setPrefSubject(e.currentTarget.value)} />
          <TextInput label="Details" value={prefValue} onChange={(e) => setPrefValue(e.currentTarget.value)} />
          <Button onClick={() => void savePreference()} loading={working} disabled={!navigator.onLine || !prefSubject.trim()}>Save</Button>
        </div>
        {preferences.length > 0 && (
          <div className="rz-list rz-pref-list">
            {preferences.map((pref) => (
              <div className="rz-row" key={pref.id}>
                <div className="rz-row-main">
                  <span className="rz-row-title">{pref.subject}</span>
                  <span className="rz-pref-meta">
                    <span>{PREF_KIND_LABELS[pref.kind] ?? pref.kind}</span>
                    {pref.value && <span>{pref.value}</span>}
                  </span>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}

function WorkoutsPage({ onSessionExpired }: { onSessionExpired: (reason: string) => void }) {
  const { runtime, refreshing, lastRefreshed, refreshError, refresh, persisted } = useTrainingData();
  const live = useLiveQuery((q) => q.from({ docWorkouts: runtime.docWorkouts }));
  const sessionLive = useLiveQuery((q) => q.from({ workouts: runtime.workouts }));
  // The collection keeps insertion order (TanStack DB appends as syncs
  // land); the history's contract — the engine's list_workouts — is
  // newest-first. Sort at the paint layer so neither order leaks.
  const rows = [...(live.data ?? [])].sort((a, b) => {
    const ad = a.raw.d ?? '';
    const bd = b.raw.d ?? '';
    return ad < bd ? 1 : ad > bd ? -1 : 0;
  });
  const sessionByExternal = new Map<string, Workout>();
  const caloriesByExternal: Record<string, number> = {};
  for (const s of sessionLive.data ?? []) {
    sessionByExternal.set(s.external_id, s);
    if (s.calories > 0) caloriesByExternal[s.external_id] = s.calories;
  }
  const [selected, setSelected] = useState<DocWorkoutRow | null>(null);
  const [names, setNames] = useState<Record<string, string>>({});
  const [og, setOg] = useState<OgPlane | null>(null);
  const [annotation, setAnnotation] = useState('');
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { if (refreshError) setError(refreshError); }, [refreshError]);
  const handleError = (e: unknown) => {
    if (e instanceof ApiError && e.status === 401 && e.code === 'unauthenticated') {
      onSessionExpired('Your Recuerdos session has expired or was revoked. Please log in again.');
    }
    setError(readableTrainingError(e));
  };
  // Exercise names come from the vendored catalogue, loaded lazily with the
  // modal (the 1.2 MB chunk never touches the shell — ADR 0026 S1). The
  // Speediance→openGym map joins the same lazy namespace: it is the render
  // authority for the exercise rows (owner decision 2026-12-30).
  const open = async (row: DocWorkoutRow) => {
    setSelected(row);
    setAnnotation('');
    try {
      const [doc, lib, ogMap] = await Promise.all([getTrainingDoc(), catalogue(), speedianceMap()]);
      const map: Record<string, string> = {};
      for (const ex of lib.allExercises(doc.state as unknown as Parameters<typeof lib.allExercises>[0])) {
        map[String(ex.id)] = ex.n ?? String(ex.id);
      }
      setNames(map);
      setOg({ map: ogMap, figure: ogMap.figureOf(asLibState(doc.state)) });
    } catch (e) { handleError(e); }
  };
  const addAnnotation = async () => {
    const sessionId = selected?.speedianceId;
    if (!sessionId || !annotation.trim()) return;
    try {
      await annotateWorkout(sessionId, annotation);
      setAnnotation('');
      void refresh();
    } catch (e) { handleError(e); }
  };
  const joined = selected ? sessionByExternal.get(selected.speedianceId ?? '') ?? null : null;

  // ADR 0026 S3b — the log flow: one set into today's (or a named) workout,
  // written through the engine with baseRev and one conflict re-read.
  const [logOpen, setLogOpen] = useState(false);
  const [logBusy, setLogBusy] = useState(false);
  const [logDate, setLogDate] = useState('');
  const [logName, setLogName] = useState('');
  const [logExercise, setLogExercise] = useState<string | null>(null);
  const [logKind, setLogKind] = useState<'reps' | 'timed' | 'cardio'>('reps');
  const [logW, setLogW] = useState<number | string>(0);
  const [logR, setLogR] = useState<number | string>(0);
  const [logSec, setLogSec] = useState<number | string>(45);
  const [logMin, setLogMin] = useState<number | string>(20);
  const [logSpeed, setLogSpeed] = useState<number | string>(8);
  const [logError, setLogError] = useState<string | null>(null);
  const [nameToId, setNameToId] = useState<Record<string, string>>({});
  const openLog = async () => {
    const today = new Date().toISOString().slice(0, 10);
    const todayName = rows.find((r) => r.d === today)?.name ?? '';
    setLogDate(today); setLogName(todayName); setLogExercise(null); setLogError(null);
    setLogOpen(true);
    if (Object.keys(nameToId).length === 0) {
      try {
        const { EXDB } = await exerciseData();
        const map: Record<string, string> = {};
        for (const ex of EXDB as Array<{ id: number | string; n: string }>) {
          if (!(ex.n in map)) map[ex.n] = String(ex.id);
        }
        setNameToId(map);
      } catch (e) { handleError(e); }
    }
  };
  // The domain's primary action on the phone (walker #12, taken as a
  // product call): the log dialog. Desktop keeps the header button and
  // the FAB is hiddenFrom sm, so both devices carry the same action.
  const fabAction = useMemo<PrimaryActionDef>(
    () => ({
      label: 'Log a set',
      icon: <Plus size={26} aria-hidden="true" />,
      onPress: () => void openLog(),
    }),
    // openLog closes over the live rows (today's workout name) and
    // the catalogue map: re-register when either moves, never per render.
    [rows, nameToId],
  );
  usePrimaryAction(fabAction);
  const submitLog = async () => {
    const id = logExercise ? nameToId[logExercise.trim()] : undefined;
    if (!logDate || !logName.trim() || !id) {
      setLogError('Date, workout name and an exercise are required.');
      return;
    }
    const set: DocSet = logKind === 'reps'
      ? { w: Number(logW) || 0, r: Number(logR) || 0 }
      : logKind === 'timed'
        ? { sec: Number(logSec) || 0, w: Number(logW) || 0 }
        : { min: Number(logMin) || 0, speed: Number(logSpeed) || 0 };
    setLogBusy(true); setLogError(null);
    try {
      for (let attempt = 0; ; attempt += 1) {
        const doc = await getTrainingDoc();
        const res = appendSet(doc.state ?? {}, { date: logDate, name: logName.trim(), entryId: id, set });
        try {
          await putTrainingDoc(res.state, doc.rev);
          void refresh();
          setLogOpen(false);
          return;
        } catch (e) {
          if (e instanceof ApiError && e.status === 409 && attempt === 0) continue;
          throw e;
        }
      }
    } catch (e) { handleError(e); setLogError(readableTrainingError(e)); }
    finally { setLogBusy(false); }
  };
  // ADR 0026 S4b — the adapt trigger: "Ask the coach" on an exercise of
  // TODAY's session (their WorkoutCoachSheet's mid-workout question). The
  // proposal waits on the Coach page, where the accepted changes land on
  // this same workout; the server never holds the session, so it rides
  // along in the request.
  const [adaptFor, setAdaptFor] = useState<{ entry: number; name: string } | null>(null);
  const [adaptReason, setAdaptReason] = useState<string>('other');
  const [adaptText, setAdaptText] = useState('');
  const [adaptBusy, setAdaptBusy] = useState(false);
  const [adaptNotice, setAdaptNotice] = useState<string | null>(null);
  const ADAPT_REASONS = [
    { value: 'pain', label: 'It hurts' },
    { value: 'busy', label: 'No time' },
    { value: 'short', label: 'Too short' },
    { value: 'great', label: 'Feeling great' },
    { value: 'tired', label: 'Tired' },
    { value: 'other', label: 'Other' },
  ];
  const sendAdapt = async () => {
    if (!selected || !adaptFor) return;
    setAdaptBusy(true); setError(null); setAdaptNotice(null);
    try {
      const doc = await getTrainingDoc();
      const workout = ((doc.state ?? {}) as DocState).workouts?.find((w) => w.id === selected.raw.id);
      if (!workout) throw new ApiError(400, 'nostate', 'That workout is no longer in the document.');
      await requestAdapt({
        today: { id: workout.id, entries: workout.entries ?? [] },
        entry: adaptFor.entry,
        reason: adaptReason,
        text: adaptText.trim(),
        activeId: workout.id,
      });
      setAdaptNotice(`The Coach is rethinking ${adaptFor.name}. Its card waits on the Coach page.`);
      setAdaptFor(null); setAdaptText(''); setSelected(null);
    } catch (e) {
      if (e instanceof ApiError && ['busy', 'cap', 'off', 'consent'].includes(e.code)) setError(jobErrorText(e.code, e.message));
      else handleError(e);
    } finally { setAdaptBusy(false); }
  };
  return (
    <div className="rz-stack" data-testid="training-workouts">
      <div className="rz-page-head">
        <div>
          <h1 className="rz-page-title">Workout history</h1>
          <p className="rz-page-sub">Current sessions, the planned week, and every logged set.</p>
        </div>
        <div className="rz-actions">
          <Button onClick={() => void openLog()} disabled={!navigator.onLine} data-testid="training-log-open">Log a set</Button>
          <Button variant="light" onClick={() => void refresh()} loading={refreshing} disabled={!navigator.onLine}>Refresh</Button>
        </div>
      </div>
      {error && <Alert color="red">{error}</Alert>}
      {adaptNotice && <Alert color="green" onClose={() => setAdaptNotice(null)} data-testid="adapt-notice">{adaptNotice}</Alert>}
      {!navigator.onLine && <Alert color="yellow">Showing cached workout summaries, which may be stale. Last refresh: {lastRefreshed ? new Date(lastRefreshed).toLocaleString() : 'unknown'}.</Alert>}
      {!persisted && <Alert color="yellow">Browser offline storage is unavailable; training history is memory-only in this tab.</Alert>}
      <CurrentCard onSessionExpired={onSessionExpired} />
      <section className="rz-panel" aria-labelledby="workout-history-title">
        <div className="rz-panel-head">
          <h2 className="rz-section-title" id="workout-history-title">History</h2>
        </div>
        <p className="rz-panel-sub">Your training history is the record. Calories and volume are the machine's numbers for the sessions synced from it.</p>
        {rows.length === 0 && !refreshing ? (
          <div className="rz-empty" style={{ marginTop: 12 }}>
            <span className="rz-empty-title">No workouts logged yet</span>
            <span className="rz-empty-body">Use Log a set to record your first exercise; this history starts filling in right away.</span>
          </div>
        ) : (
          <Table.ScrollContainer minWidth={720} className="rz-history-scroll">
            <Table striped highlightOnHover className="rz-history-table">
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>Date</Table.Th>
                  <Table.Th>Workout</Table.Th>
                  <Table.Th>Sets</Table.Th>
                  <Table.Th>Duration</Table.Th>
                  <Table.Th>Volume</Table.Th>
                  <Table.Th>Calories</Table.Th>
                  <Table.Th>Source</Table.Th>
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {rows.map((row) => (
                  <Table.Tr key={row.id} onClick={() => void open(row)} style={{ cursor: 'pointer' }}>
                    <Table.Td>{row.d}</Table.Td>
                    <Table.Td>
                      <button
                        type="button"
                        className="rz-row-link"
                        onClick={(event) => { event.stopPropagation(); void open(row); }}
                      >
                        {row.name}
                      </button>
                    </Table.Td>
                    <Table.Td>{row.setsDone}</Table.Td>
                    <Table.Td>{row.durationSecs ? `${Math.round(row.durationSecs / 60)} min` : '—'}</Table.Td>
                    <Table.Td>{row.volume ? Math.round(row.volume) : '—'}</Table.Td>
                    <Table.Td>{joinCalories(caloriesByExternal, row.raw) ?? '—'}</Table.Td>
                    <Table.Td>
                      <Badge variant="light" color={row.provenance === 'speediance' ? 'blue' : row.provenance === 'manual' ? 'gray' : 'grape'}>
                        {row.provenance === 'speediance' ? 'Speediance' : row.provenance === 'manual' ? 'Manual' : 'Imported'}
                      </Badge>
                    </Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          </Table.ScrollContainer>
        )}
      </section>
      <Modal opened={selected !== null} onClose={() => setSelected(null)} title={selected?.name || 'Workout detail'} size="lg" closeButtonProps={{ 'aria-label': 'Close' }}>
        {selected && (
          <div className="rz-stack">
            <div className="rz-detail-meta">
              <span>{selected.raw.d}</span>
              <span>{selected.provenance === 'speediance' ? 'Synced from Speediance' : selected.provenance === 'manual' ? 'Logged manually' : 'Imported'}</span>
              {selected.note && <span>Note: {selected.note}</span>}
              {joined && <span>Sidecar: {joined.calories} kcal, volume {joined.volume}</span>}
            </div>
            {(selected.raw.entries ?? []).map((entry, i, all) => {
              // The machine's own exercise rows (the sidecar) carry the
              // Speediance names; they join the document's entries by position
              // only when the counts agree — the import files one entry per
              // machine exercise, in order. A row without that join renders as
              // it always has (the catalogue name, or the raw id).
              const side = joined?.exercises && joined.exercises.length === all.length ? joined.exercises[i] : undefined;
              const resolved = side && og ? og.map.resolveExercise(side.name) : undefined;
              const still = resolved?.ex && og ? og.map.stillOf(resolved.ex, og.figure) : null;
              return (
                <section className="rz-workout-entry" key={entry.id}>
                  {side
                    ? <ExerciseRow order={i} name={side.name} resolved={resolved} still={still} />
                    : <p className="rz-workout-entry-name">{i + 1}. {names[entry.id] ?? entry.id}</p>}
                  <div className="rz-set-list">
                    {(entry.sets ?? []).map((set, s) => (
                      <div className="rz-set-row" key={s}>
                        <span className="rz-set-index">Set {s + 1}</span>
                        <span>
                          {set.sec ? `${set.sec}s timed` : set.r ? `${set.r} reps × ${set.w ?? 0} kg` : `${set.min ?? 0} min @ ${set.speed ?? 0} km/h`}
                          {set.done === false ? ' (not done)' : ''}
                        </span>
                        {set.note && <span className="rz-set-note">{set.note}</span>}
                      </div>
                    ))}
                  </div>
                  {selected.raw.d === localISO() && (
                    <div className="rz-actions">
                      <Button
                        size="xs"
                        variant="light"
                        onClick={() => {
                          setAdaptFor({ entry: i, name: names[entry.id] ?? entry.id });
                          setAdaptReason('other');
                          setAdaptText('');
                        }}
                        disabled={!navigator.onLine}
                        data-testid={`adapt-ask-${i}`}
                      >Ask coach</Button>
                    </div>
                  )}
                </section>
              );
            })}
            {adaptFor && (
              <section className="rz-panel rz-adapt-composer" data-testid="adapt-composer">
                <p className="rz-coach-ask-title">Ask the Coach about {adaptFor.name}</p>
                <div className="rz-form-stack">
                  <Select label="Why" data={ADAPT_REASONS} value={adaptReason} onChange={(v) => setAdaptReason(v ?? 'other')} />
                  <Textarea label="Anything else? (optional)" value={adaptText} onChange={(e) => setAdaptText(e.currentTarget.value)} />
                  <div className="rz-actions rz-actions-end">
                    <Button size="xs" variant="default" onClick={() => setAdaptFor(null)}>Cancel</Button>
                    <Button size="xs" onClick={() => void sendAdapt()} loading={adaptBusy} disabled={!navigator.onLine}>Send to the Coach</Button>
                  </div>
                </div>
              </section>
            )}
            {joined && (
              <section className="rz-detail-section">
                <p className="rz-panel-sub">The machine recorded this session as #{joined.external_id}; the annotations you add below live in the document.</p>
                <Textarea label="Add a separate note or feedback" value={annotation} onChange={(e) => setAnnotation(e.currentTarget.value)} />
                <div className="rz-actions">
                  <Button onClick={() => void addAnnotation()} disabled={!navigator.onLine || !annotation.trim()}>Save annotation</Button>
                </div>
                {joined.annotations?.map((a) => (
                  <p className="rz-footnote" key={a.id}>{new Date(a.created_at).toLocaleString()}: {a.body}</p>
                ))}
              </section>
            )}
          </div>
        )}
      </Modal>
      <Modal opened={logOpen} onClose={() => setLogOpen(false)} title="Log a set" size="md" closeButtonProps={{ 'aria-label': 'Close' }}>
        <div className="rz-form-stack" data-testid="training-log-form">
          <div className="rz-form-row">
            <TextInput label="Date" type="date" value={logDate} onChange={(e) => setLogDate(e.currentTarget.value)} />
            <TextInput label="Workout" value={logName} onChange={(e) => setLogName(e.currentTarget.value)} />
          </div>
          <Autocomplete
            label="Exercise"
            placeholder="Catalogue name…"
            data={Object.keys(nameToId)}
            value={logExercise ?? undefined}
            onChange={setLogExercise}
          />
          <SegmentedControl
            data={[{ value: 'reps', label: 'Reps' }, { value: 'timed', label: 'Timed' }, { value: 'cardio', label: 'Cardio' }]}
            value={logKind}
            onChange={(v) => setLogKind(v as typeof logKind)}
          />
          {logKind !== 'cardio' && <NumberInput label="Weight (kg)" value={logW} onChange={(v) => setLogW(v ?? 0)} min={0} />}
          {logKind === 'reps' && <NumberInput label="Reps" value={logR} onChange={(v) => setLogR(v ?? 0)} min={0} />}
          {logKind === 'timed' && <NumberInput label="Seconds" value={logSec} onChange={(v) => setLogSec(v ?? 0)} min={1} />}
          {logKind === 'cardio' && (
            <div className="rz-form-row">
              <NumberInput label="Minutes" value={logMin} onChange={(v) => setLogMin(v ?? 0)} min={1} />
              <NumberInput label="Speed (km/h)" value={logSpeed} onChange={(v) => setLogSpeed(v ?? 0)} min={0} />
            </div>
          )}
          {logError && <Alert color="yellow">{logError}</Alert>}
          <div className="rz-actions rz-actions-end">
            <Button onClick={() => void submitLog()} loading={logBusy} disabled={!navigator.onLine}>Log it</Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}

function PlansPage({ onSessionExpired }: { onSessionExpired: (reason: string) => void }) {
  const { runtime, refresh, refreshing, lastRefreshed, refreshError, persisted } = useTrainingData();
  const live = useLiveQuery((q) => q.from({ plans: runtime.plans }));
  const plans = [...live.data];
  const [library, setLibrary] = useState<LibraryExercise[]>([]);
  const [libraryFilter, setLibraryFilter] = useState('');
  // The catalogue moved behind a drawer (the owner could not tell what the
  // tab's cards were for): the browse control is its door, and the rows keep
  // the same lazy openGym boundary — the og plane and the exercises-data
  // chunk load with the document effect below, never in the shell bundle.
  const [catalogueOpen, setCatalogueOpen] = useState(false);
  // The Speediance→openGym render authority for exercise rows, behind the
  // same lazy boundary as the catalogue (loaded with the document below).
  const [og, setOg] = useState<OgPlane | null>(null);
  // ADR 0026 S3d — the engine document's routines: lazy lib computation,
  // Mantine paint; writes ride the same baseRev loop as the log flow (one
  // 409 re-read). The week grid moved to the Workouts page's Current card.
  const [routinesDoc, setRoutinesDoc] = useState<RoutinesDoc | null>(null);
  const [docNonce, setDocNonce] = useState(0);
  const [docError, setDocError] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(null);
  const [addingEx, setAddingEx] = useState<{ id: string; name: string | null; sets: number | string; reps: number | string } | null>(null);
  const [nameToId, setNameToId] = useState<Record<string, string>>({});
  useEffect(() => {
    let live = true;
    (async () => {
      try {
        const [doc, dp, names, ogMap] = await Promise.all([getTrainingDoc(), dayPlan(), exerciseData(), speedianceMap()]);
        if (!live) return;
        const state = (doc.state ?? {}) as DocState;
        const lib = asLibState(state);
        const nameOf = new Map((names.EXDB as Array<{ id: number | string; n: string }>).map((e) => [String(e.id), e.n]));
        const routines = ((state.routines ?? []) as DocRoutine[]).map((r) => ({
          id: r.id,
          name: r.name,
          emoji: r.emoji ?? '',
          ex: (r.ex ?? []).map((slot) => {
            const target = dp.viewTarget(lib, slot.id, slot) as { sets?: number; reps?: number; sec?: number; w?: number } | null;
            return { id: slot.id, name: nameOf.get(slot.id) ?? slot.id, target };
          }),
        }));
        const map: Record<string, string> = {};
        for (const e of names.EXDB as Array<{ id: number | string; n: string }>) {
          if (!(e.n in map)) map[e.n] = String(e.id);
        }
        setNameToId(map);
        setOg({ map: ogMap, figure: ogMap.figureOf(asLibState(state)) });
        setRoutinesDoc({ routines });
      } catch (e) {
        if (live) setDocError(e instanceof Error ? e.message : 'the document could not load');
      }
    })();
    return () => { live = false; };
  }, [docNonce]);
  const writeDoc = async (mutate: (state: DocState) => DocState, noticeMsg?: string) => {
    setBusy(true);
    try {
      for (let attempt = 0; ; attempt += 1) {
        const doc = await getTrainingDoc();
        const next = mutate((doc.state ?? {}) as DocState);
        try {
          await putTrainingDoc(next, doc.rev);
          setDocNonce((n) => n + 1);
          if (noticeMsg) { setNotice(noticeMsg); setError(null); }
          return;
        } catch (e) {
          if (e instanceof ApiError && e.status === 409 && attempt === 0) continue;
          throw e;
        }
      }
    } catch (e) { handleError(e); } finally { setBusy(false); }
  };
  const [editing, setEditing] = useState<TrainingPlan | null>(null);
  const [name, setName] = useState('');
  const [exerciseJSON, setExerciseJSON] = useState('[\n  {"id":"434","title":"Seated Dual-Handle Lat Pulldown","objective":"Horizontal pull; upper back","sets":[{"reps":12,"weight":20,"mode":1,"rest":75}]}\n]');
  const [preview, setPreview] = useState<{ plan: TrainingPlan; value: PublishPreview } | null>(null);
  const [history, setHistory] = useState<{ plan: TrainingPlan; versions: TrainingPlanVersion[] } | null>(null);
  const [publishDate, setPublishDate] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (refreshError) setError(refreshError); }, [refreshError]);
  const handleError = (e: unknown) => {
    if (e instanceof ApiError && e.status === 401 && e.code === 'unauthenticated') {
      onSessionExpired('Your Recuerdos session has expired or was revoked. Please log in again.');
    }
    setError(readableTrainingError(e));
  };
  const loadLibrary = async () => {
    setBusy(true); setError(null);
    try { setLibrary(await listExerciseLibrary()); }
    catch (e) { handleError(e); }
    finally { setBusy(false); }
  };
  const beginEdit = (plan: TrainingPlan) => {
    setEditing(plan); setName(plan.name); setExerciseJSON(JSON.stringify(plan.exercises, null, 2));
  };
  const save = async () => {
    if (!navigator.onLine) {
      setError('Connect to the server before saving a plan. Unsaved editor text is only held in this tab.');
      return;
    }
    let exercises: PlanExercise[];
    try { exercises = JSON.parse(exerciseJSON) as PlanExercise[]; }
    catch { setError('Exercises must be valid JSON.'); return; }
    setBusy(true); setError(null); setNotice(null);
    try {
      if (editing) await updatePlan(editing.id, { name, exercises, revision: editing.revision });
      else await createPlan({ name, exercises });
      setEditing(null); setName('');
      setNotice('Plan saved in Recuerdos. It has not been published to Speediance.');
      await refresh();
    } catch (e) { handleError(e); }
    finally { setBusy(false); }
  };
  const doPreview = async (plan: TrainingPlan, date = '') => {
    if (!navigator.onLine) return;
    setBusy(true); setError(null); setPublishDate(date);
    try { setPreview({ plan, value: await previewPlan(plan.id, date) }); }
    catch (e) { handleError(e); }
    finally { setBusy(false); }
  };
  const showHistory = async (plan: TrainingPlan) => {
    if (!navigator.onLine) return;
    setBusy(true); setError(null);
    try { setHistory({ plan, versions: await listPlanVersions(plan.id) }); }
    catch (e) { handleError(e); }
    finally { setBusy(false); }
  };
  const doPublish = async () => {
    if (!navigator.onLine || !preview || !window.confirm(`Publish “${preview.plan.name}” to your Speediance account? This creates a future workout template; it does not edit completed sessions.`)) return;
    setBusy(true); setError(null);
    try {
      const result = await publishPlan(preview.plan.id, publishDate, preview.value.revision);
      setNotice(`Published plan revision ${result.revision} as Speediance template ${result.template_code}.`);
      setPreview(null); await refresh();
    } catch (e) { handleError(e); await refresh(); }
    finally { setBusy(false); }
  };
  return (
    <div className="rz-stack" data-testid="training-plans">
      <div className="rz-page-head">
        <div>
          <h1 className="rz-page-title">Workout plans</h1>
          <p className="rz-page-sub">Author plans from your routine building blocks, then publish a future template to Speediance.</p>
        </div>
        <div className="rz-actions">
          <Button variant="light" onClick={() => void refresh()} loading={refreshing} disabled={!navigator.onLine}>Refresh</Button>
          <Button
            data-testid="training-plans-browse"
            variant="light"
            onClick={() => { setCatalogueOpen(true); void loadLibrary(); }}
            loading={busy}
            disabled={!navigator.onLine}
          >Browse exercises</Button>
        </div>
      </div>
      {error && <Alert color="red">{error}</Alert>}
      {notice && <Alert color="green">{notice}</Alert>}
      <p className="rz-panel-sub">Plans are Recuerdos-owned and editable. Publishing creates a future Speediance program; it never changes completed workout history.</p>
      <Alert color="yellow">Real-account publishing compatibility is not validated for Gym Monster 2. Do not publish until the owner-supervised checks in ADR 0021 pass.</Alert>
      {!navigator.onLine && <Alert color="yellow">Plans are cached for reading. Creating or editing plans requires a connection. Last refresh: {lastRefreshed ? new Date(lastRefreshed).toLocaleString() : 'unknown'}.</Alert>}
      {!persisted && <Alert color="yellow">Browser offline storage is unavailable; cached plans are memory-only in this tab.</Alert>}
      <Sheet
        opened={catalogueOpen}
        onClose={() => setCatalogueOpen(false)}
        title="Exercise catalogue"
        testId="training-plans-drawer"
        error={error}
      >
        <div className="rz-form-stack">
          <p className="rz-panel-sub">The Speediance exercise library, rendered through openGym, is the authority for names, muscles, equipment and still pictures. The Speediance name stays visible as secondary text; unmapped rows keep it verbatim, marked custom.</p>
          <div className="rz-actions rz-actions-end">
            <Button size="xs" variant="light" onClick={() => void loadLibrary()} loading={busy} disabled={!navigator.onLine}>Load catalogue</Button>
          </div>
          {library.length > 0 && (
            <>
              <TextInput label="Filter exercises" value={libraryFilter} onChange={(e) => setLibraryFilter(e.currentTarget.value)} />
              <p className="rz-footnote">Catalogue uses the selected cloud device type ({library.length} entries). Compatibility with each Gym Monster model is not inferred.</p>
              <div className="rz-catalogue-list">
                {library.filter((e) => `${e.name} ${e.muscle}`.toLowerCase().includes(libraryFilter.toLowerCase())).slice(0, 20).map((exercise) => {
                  // openGym renders the row (the map is the authority); the
                  // Speediance name, muscle and ID stay visible as secondary
                  // text, and "Add to plan" keeps the plan's Speediance-id
                  // contract.
                  const resolved = og ? og.map.resolveExercise(exercise.name) : undefined;
                  const still = resolved?.ex && og ? og.map.stillOf(resolved.ex, og.figure) : null;
                  return (
                    <div className="rz-catalogue-row" key={exercise.id}>
                      <ExerciseRow name={exercise.name} resolved={resolved} still={still} detail={`${exercise.muscle || 'muscle unavailable'} · ID ${exercise.id}`} />
                      <Button
                        size="xs"
                        variant="subtle"
                        onClick={() => {
                          try {
                            const parsed = JSON.parse(exerciseJSON) as PlanExercise[];
                            parsed.push({ id: String(exercise.id), title: exercise.name, objective: '', sets: [{ reps: 10, weight: 0, mode: 1, rest: 60 }] });
                            setExerciseJSON(JSON.stringify(parsed, null, 2));
                          } catch { setError('Fix the plan JSON before adding an exercise.'); }
                        }}
                      >Add to plan</Button>
                    </div>
                  );
                })}
              </div>
            </>
          )}
          {library.length === 0 && <p className="rz-panel-sub">{busy ? 'Loading the exercise catalogue…' : 'No exercises loaded. Press Load catalogue to retry.'}</p>}
        </div>
      </Sheet>
      {docError && <Alert color="red">{docError}</Alert>}
      <div className="rz-plans-layout">
        <div className="rz-stack">
          <section className="rz-panel" aria-labelledby="plan-editor-title">
            <div className="rz-panel-head">
              <h2 className="rz-section-title" id="plan-editor-title">{editing ? 'Edit plan' : 'Create plan'}</h2>
            </div>
            <p className="rz-panel-sub">A plan is a reusable week you authored. Publishing reserves a template on the machine's calendar; it does not control the machine.</p>
            <div className="rz-form-block">
              <TextInput label="Plan name" value={name} onChange={(e) => setName(e.currentTarget.value)} />
              <Textarea label="Exercises and sets (JSON)" minRows={8} autosize value={exerciseJSON} onChange={(e) => setExerciseJSON(e.currentTarget.value)} description="Exercise IDs come from the Speediance library; plan weights use the CLI's kilogram input contract. Imported workout load units and device compatibility remain unverified." />
              <div className="rz-actions">
                <Button onClick={() => void save()} loading={busy} disabled={!navigator.onLine || !name.trim()}>{editing ? 'Save revision' : 'Create plan'}</Button>
                {editing && <Button variant="default" onClick={() => setEditing(null)}>Cancel edit</Button>}
              </div>
            </div>
          </section>
          {plans.map((plan) => (
            <section className="rz-panel rz-plan-card" key={plan.id}>
              <div className="rz-plan-head">
                <h2 className="rz-section-title">{plan.name}</h2>
                <Badge variant="light">Revision {plan.revision}</Badge>
              </div>
              <div className="rz-plan-meta">
                <span>{plan.exercises.length} exercises</span>
                <span>{plan.publish_state === 'unknown' || plan.publish_state === 'publishing' ? 'Remote publish outcome needs manual verification' : plan.published_revision === plan.revision ? `Published ${plan.published_template_code ?? ''}` : plan.published_revision ? 'Local changes not yet published' : 'Local only'}</span>
              </div>
              {plan.published_at && <p className="rz-footnote">Published {new Date(plan.published_at).toLocaleDateString()}.</p>}
              <div className="rz-plan-exercises">
                {plan.exercises.map((ex, i) => {
                  // The plan's exercises carry Speediance names; openGym renders
                  // them through the map (the plan's own contract — its Speediance
                  // ids and the JSON editor — is untouched).
                  const resolved = og ? og.map.resolveExercise(ex.title) : undefined;
                  const still = resolved?.ex && og ? og.map.stillOf(resolved.ex, og.figure) : null;
                  return <ExerciseRow key={`${plan.id}-ex-${i}`} name={ex.title} resolved={resolved} still={still} detail={setSummary(ex.sets)} />;
                })}
              </div>
              {plan.publish_state === 'unknown' && <Alert color="yellow">A previous remote publish may have completed. Verify the Speediance account before attempting another publication.</Alert>}
              <div className="rz-actions rz-plan-actions">
                <Button size="xs" variant="light" onClick={() => beginEdit(plan)} disabled={!navigator.onLine}>Edit</Button>
                <Button size="xs" variant="light" onClick={() => void showHistory(plan)} loading={busy} disabled={!navigator.onLine}>Version history</Button>
                <Button size="xs" variant="light" onClick={() => void doPreview(plan)} loading={busy} disabled={!navigator.onLine || plan.publish_state === 'unknown' || plan.publish_state === 'publishing'}>Preview publish</Button>
                <Button
                  size="xs"
                  variant="subtle"
                  color="red"
                  onClick={async () => {
                    if (window.confirm(`Delete plan “${plan.name}” from Recuerdos?`)) {
                      try { await deletePlan(plan.id, plan.revision); await refresh(); }
                      catch (e) { handleError(e); }
                    }
                  }}
                  disabled={!navigator.onLine || plan.publish_state === 'unknown' || plan.publish_state === 'publishing'}
                >Delete</Button>
              </div>
            </section>
          ))}
        </div>
        <div className="rz-stack">
          <section className="rz-panel" data-testid="doc-routines">
            <div className="rz-panel-head">
              <h2 className="rz-section-title">Routines (building blocks)</h2>
            </div>
            <p className="rz-panel-sub">Routines are the building blocks plans are made of; the engine document owns them. Renames and added exercises write through the document's rev/409 loop.</p>
            {routinesDoc && routinesDoc.routines.length === 0 && (
              <div className="rz-empty" style={{ marginTop: 12 }}>
                <span className="rz-empty-body">No routines yet. The first log seeds them, and the Coach proposes more.</span>
              </div>
            )}
            {routinesDoc?.routines.map((r) => (
              <div className="rz-routine-block" key={r.id}>
                <div className="rz-routine-head">
                  <span className="rz-routine-name">{r.emoji} {r.name}</span>
                  <Button size="xs" variant="subtle" onClick={() => setRenaming({ id: r.id, name: r.name })} disabled={busy}>Rename</Button>
                </div>
                {r.ex.length > 0 && (
                  <div className="rz-routine-ex">
                    {r.ex.map((e, j) => (
                      <div className="rz-routine-ex-row" key={`${r.id}-${e.id}-${j}`}>
                        <span>{e.name}</span>
                        {e.target && <span className="rz-routine-target">{targetLabel(e.target)}</span>}
                      </div>
                    ))}
                  </div>
                )}
                {r.ex.length === 0 && <p className="rz-footnote">Empty routine.</p>}
                <div className="rz-actions">
                  <Button size="xs" variant="light" onClick={() => setAddingEx({ id: r.id, name: null, sets: 3, reps: 10 })} disabled={busy}>Add exercise</Button>
                </div>
                {addingEx && addingEx.id === r.id && (
                  <div className="rz-form-stack rz-routine-form">
                    <TextInput
                      label="Exercise name (openGym catalogue)"
                      value={addingEx.name ?? ''}
                      onChange={(e) => setAddingEx({ ...addingEx, name: e.currentTarget.value })}
                    />
                    <Group gap={6}>
                      {Object.keys(nameToId)
                        .filter((n) => n.toLowerCase().includes((addingEx.name ?? '').toLowerCase()))
                        .slice(0, 8)
                        .map((n) => (
                          <Button key={n} size="xs" variant={addingEx.name === n ? 'filled' : 'default'} onClick={() => setAddingEx({ ...addingEx, name: n })}>
                            {n}
                          </Button>
                        ))}
                    </Group>
                    <Group align="flex-end">
                      <NumberInput label="Sets" value={addingEx.sets} onChange={(v) => setAddingEx({ ...addingEx, sets: v ?? '' })} min={1} max={20} allowDecimal={false} />
                      <NumberInput label="Reps" value={addingEx.reps} onChange={(v) => setAddingEx({ ...addingEx, reps: v ?? '' })} min={1} max={200} allowDecimal={false} />
                      <Button
                        size="xs"
                        disabled={!addingEx.name || !(addingEx.name in nameToId) || busy}
                        onClick={() => {
                          const slot = {
                            id: nameToId[addingEx.name as string],
                            sets: Number(addingEx.sets) || 3,
                            reps: Number(addingEx.reps) || 10,
                          };
                          void writeDoc((s) => appendRoutineEx(s, r.id, slot).state, `${slot.id} added to ${r.name}.`);
                          setAddingEx(null);
                        }}
                      >Add to routine</Button>
                      <Button size="xs" variant="default" onClick={() => setAddingEx(null)}>Cancel</Button>
                    </Group>
                  </div>
                )}
                {renaming && renaming.id === r.id && (
                  <Group align="flex-end" className="rz-routine-form">
                    <TextInput
                      label="Routine name"
                      value={renaming.name}
                      onChange={(e) => setRenaming({ id: r.id, name: e.currentTarget.value })}
                    />
                    <Button
                      size="xs"
                      loading={busy}
                      disabled={!renaming.name.trim()}
                      onClick={() => {
                        const next = renaming.name.trim();
                        void writeDoc((s) => renameRoutine(s, r.id, next), `“${next}” renamed in the document.`);
                        setRenaming(null);
                      }}
                    >Save name</Button>
                    <Button size="xs" variant="default" onClick={() => setRenaming(null)}>Cancel</Button>
                  </Group>
                )}
              </div>
            ))}
          </section>
        </div>
      </div>
      <Modal opened={preview !== null} onClose={() => setPreview(null)} title="Preview Speediance publication" size="lg" closeButtonProps={{ 'aria-label': 'Close' }}>
        {preview && (
          <div className="rz-form-stack">
            <Alert color="yellow">Review this exact remote payload. Changing the schedule date requires a refreshed preview before publishing.</Alert>
            <div className="rz-train-meta">
              <span>Plan: {preview.plan.name}</span>
              <span>Recuerdos revision {preview.value.revision}</span>
            </div>
            <TextInput
              label="Optional future calendar date (YYYY-MM-DD)"
              value={publishDate}
              onChange={(e) => setPublishDate(e.currentTarget.value)}
              placeholder="Leave blank to create without scheduling"
            />
            {publishDate !== (preview.value.date ?? '') && (
              <div className="rz-actions">
                <Button variant="light" onClick={() => void doPreview(preview.plan, publishDate)} loading={busy} disabled={!navigator.onLine}>Refresh exact preview</Button>
              </div>
            )}
            <Code block>{JSON.stringify(preview.value.payload, null, 2)}</Code>
            <div className="rz-actions rz-actions-end">
              <Button variant="default" onClick={() => setPreview(null)}>Cancel</Button>
              <Button onClick={() => void doPublish()} loading={busy} disabled={!navigator.onLine || publishDate !== (preview.value.date ?? '')}>Confirm publish</Button>
            </div>
          </div>
        )}
      </Modal>
      <Modal opened={history !== null} onClose={() => setHistory(null)} title={`${history?.plan.name ?? 'Plan'} revision history`} size="lg" closeButtonProps={{ 'aria-label': 'Close' }}>
        {history && (
          <div className="rz-stack">
            {history.versions.map((version) => (
              <section className="rz-history-version" key={version.revision}>
                <div className="rz-history-version-head">
                  <span className="rz-history-version-title">Revision {version.revision}</span>
                  <Badge>{version.source}</Badge>
                </div>
                <p className="rz-footnote">Saved {new Date(version.created_at).toLocaleString()}. {version.exercises.length} exercises.</p>
                <Code block>{JSON.stringify(version.exercises, null, 2)}</Code>
              </section>
            ))}
          </div>
        )}
      </Modal>
    </div>
  );
}

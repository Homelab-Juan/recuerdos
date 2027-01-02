// CoachPanel.tsx — the proposal-card surface (ADR 0026 S4, D4).
//
// One AI in one app: the coach is the training plane's conversational
// surface, and the card is where its proposals land. The porting rules
// are openGym's (CoachChat.jsx / CoachActions.jsx / coach-api.js):
//
//   - Polling only while this screen is on it — fast (3s) while a job
//     runs, slow (60s) when idle; a feature nobody is looking at must
//     not cost battery. Status errors are swallowed, never announced.
//   - Nothing writes until a decision: every change carries its own
//     accept/reject, the create card owns the "add to my week" switch,
//     ask-actions open a preview and write only on confirm.
//   - A job the server already finished is a real state (a provider
//     refusing the connection answers in milliseconds): the awaited id
//     is compared against the server's last outcome, so "running, then
//     gone" still tells the person what happened.
//   - The consent gate is the server's (403 consent); the card here is
//     the door it sends you to — the agreement rides in the document,
//     like everything else the coach owns.

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActionIcon, Alert, Badge, Button, Loader, Modal, Switch, TextInput,
} from '@mantine/core';
import {
  ArrowCounterClockwise, ChatCircleText, ClipboardText, Crosshair,
  ListPlus, NotePencil, Notebook, X,
} from '@phosphor-icons/react';
import { ApiError } from '../auth/client';
import {
  actionLook, bundleWeekRows, changeLine, jobErrorText, proposalHeadline,
  selectionRows, toolLine,
  getCoachAccount, getCoachStatus, requestAsk, requestDebrief,
  requestPlan, requestReview, resolveCoachPending, undoCoach,
  type CoachAction, type CoachAccount, type CoachChange,
  type CoachProposedTool, type CoachProposal,
  type CoachStatus,
} from './coach';
import {
  appendCoachNote, appendCustomEx, applyAdaptChanges, latestWorkout,
  localISO, startBuiltSession, type DocState,
} from './doc';
import { getTrainingDoc, putTrainingDoc, readableTrainingError } from './api';
import { exerciseData } from '../vendor/opengym/load';

const POLL_RUNNING_MS = 3_000;
const POLL_IDLE_MS = 60_000;

/** One EXDB row (the generated catalogue data). */
interface ExRow {
  id: string | number;
  n: string;
  bp?: string;
  eq?: string;
  mg?: string;
  sm?: string[];
}

/** The status poll (their useCoachStatus): fast only while a job runs,
 *  slow while the screen is open, silent on errors. */
function useCoachStatus(active: boolean, onSessionExpired: (reason: string) => void) {
  const [status, setStatus] = useState<CoachStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const seq = useRef(0);

  const refresh = useCallback(async (): Promise<CoachStatus | null> => {
    const mine = ++seq.current;
    try {
      const s = await getCoachStatus();
      if (mine !== seq.current) return null; // a newer request owns the state now
      setStatus(s);
      return s;
    } catch (e) {
      if (mine === seq.current) {
        if (e instanceof ApiError && e.code === 'unauthenticated') {
          onSessionExpired('Your session has expired or was revoked. Please log in again.');
        }
      }
      return null; // swallowed on purpose: a status call failing mid-workout is no interruption
    } finally {
      if (mine === seq.current) setLoading(false);
    }
  }, [onSessionExpired]);

  useEffect(() => {
    if (!active) return;
    let stopped = false;
    let timer = 0;
    const tick = async () => {
      const s = await refresh();
      if (stopped) return;
      timer = window.setTimeout(() => void tick(), s?.running ? POLL_RUNNING_MS : POLL_IDLE_MS);
    };
    void tick();
    const refetch = () => {
      if (document.visibilityState === 'visible' || navigator.onLine) void refresh();
    };
    window.addEventListener('online', refetch);
    document.addEventListener('visibilitychange', refetch);
    return () => {
      stopped = true;
      window.clearTimeout(timer);
      window.removeEventListener('online', refetch);
      document.removeEventListener('visibilitychange', refetch);
    };
  }, [active, refresh]);

  return { status, loading, refresh };
}

/** What the Coach sees (GET /coach/account): the disclosure the consent
 *  card and the header show — who it talks to and what it may read. */
function AccountDisclosure({ account }: { account: CoachAccount | null }) {
  if (!account) return null;
  if (!account.configured) {
    return (
      <p className="rz-footnote" data-testid="coach-disclosure">
        Not configured. No AI provider is wired on this instance yet.
      </p>
    );
  }
  return (
    <p className="rz-footnote" data-testid="coach-disclosure">
      {account.model || account.provider}
      {account.host ? ` at ${account.host}` : ''}. Reads {account.categories.join(', ') || 'your training document'}.
    </p>
  );
}

type Selection = Record<string, 'accepted' | 'rejected'>;

/** The per-change accept/reject list (review/create/adapt, ask answers
 *  whose actions became changes, and a toolplan's planned calls). Stale
 *  rows start rejected — the plan moved under them. */
function useSelection(pending: CoachProposal | null) {
  const [selection, setSelection] = useState<Selection>({});
  useEffect(() => {
    if (!pending) { setSelection({}); return; }
    const init: Selection = {};
    for (const r of selectionRows(pending)) init[r.id] = r.status === 'stale' ? 'rejected' : 'accepted';
    setSelection(init);
  }, [pending?.id, pending?.changes, pending?.toolCalls]);
  const set = (id: string, value: 'accepted' | 'rejected') =>
    setSelection((s) => ({ ...s, [id]: value }));
  const rows = pending ? selectionRows(pending) : [];
  const accepted = rows.filter((r) => selection[r.id] === 'accepted').map((r) => r.id);
  const rejected = rows.filter((r) => selection[r.id] === 'rejected').map((r) => r.id);
  return { selection, set, accepted, rejected };
}

function ChangeRow({
  change, value, onSet, exName,
}: {
  change: CoachChange;
  value: 'accepted' | 'rejected' | undefined;
  onSet: (v: 'accepted' | 'rejected') => void;
  exName?: (id: string) => string | undefined;
}) {
  const stale = change.status === 'stale';
  return (
    <div className="rz-row rz-coach-change" data-testid={`coach-change-${change.id}`}>
      <div className="rz-coach-change-main">
        <span className="rz-coach-change-line">
          {changeLine(change, exName)}
          {stale && <Badge size="xs" variant="light" color="yellow" ml={6}>stale</Badge>}
        </span>
        {change.why && <span className="rz-coach-change-why">{change.why}</span>}
      </div>
      <div className="rz-coach-btn-row">
        <Button
          size="xs"
          variant={value === 'accepted' ? 'filled' : 'default'}
          color="green"
          aria-pressed={value === 'accepted'}
          onClick={() => onSet('accepted')}
          disabled={stale}
        >Yes</Button>
        <Button
          size="xs"
          variant={value === 'rejected' ? 'filled' : 'default'}
          color="red"
          aria-pressed={value === 'rejected'}
          onClick={() => onSet('rejected')}
        >No</Button>
      </div>
    </div>
  );
}

/** One planned tool call's row on a toolplan card (ADR 0026 S5b): the
 *  same Yes/No decision shape as a change row, the tool's own line as
 *  its label. Nothing writes until the decision — the server executes
 *  the accepted calls on confirm. */
function ToolRow({
  tool, value, onSet,
}: {
  tool: CoachProposedTool;
  value: 'accepted' | 'rejected' | undefined;
  onSet: (v: 'accepted' | 'rejected') => void;
}) {
  return (
    <div className="rz-row rz-coach-change" data-testid={`coach-tool-${tool.id}`}>
      <span className="rz-coach-change-line">{toolLine(tool)}</span>
      <div className="rz-coach-btn-row">
        <Button
          size="xs"
          variant={value === 'accepted' ? 'filled' : 'default'}
          color="green"
          aria-pressed={value === 'accepted'}
          onClick={() => onSet('accepted')}
        >Yes</Button>
        <Button
          size="xs"
          variant={value === 'rejected' ? 'filled' : 'default'}
          color="red"
          aria-pressed={value === 'rejected'}
          onClick={() => onSet('rejected')}
        >No</Button>
      </div>
    </div>
  );
}

/** The pending proposal, card by kind (proposal.go's matrix). */
function ProposalCard({
  pending, exName, routines, onDecided, onActionWrite, busy,
}: {
  pending: CoachProposal;
  exName: (id: string) => string | undefined;
  routines: Array<{ id: string; name: string }>;
  onDecided: (body: { accepted?: string[]; rejected?: string[]; dismissed?: boolean; schedule?: boolean }) => void;
  onActionWrite: (action: CoachAction) => void;
  busy: boolean;
}) {
  const { selection, set, accepted, rejected } = useSelection(pending);
  const [schedule, setSchedule] = useState(false);
  useEffect(() => setSchedule(false), [pending.id]);
  const hasChanges = (pending.changes ?? []).length > 0;

  return (
    <section className="rz-panel rz-proposal" data-testid="coach-proposal">
      <div className="rz-stack">
        <div className="rz-panel-head rz-proposal-head">
          <h2 className="rz-section-title">{proposalHeadline(pending)}</h2>
          <div className="rz-row-badges">
            {pending.trigger === 'scheduled' && <Badge size="xs" variant="light">scheduled</Badge>}
            {pending.planMoved && <Badge size="xs" variant="light" color="orange">plan moved</Badge>}
          </div>
        </div>

        {pending.summary && <p className="rz-proposal-summary">{pending.summary}</p>}

        {pending.evidence && (
          <p className="rz-footnote">
            Based on {pending.evidence.sessions ?? 0} session{(pending.evidence.sessions ?? 0) === 1 ? '' : 's'}
            {pending.evidence.from ? `, moving ${pending.evidence.from} → ${pending.evidence.to ?? '?'}` : ''}.
          </p>
        )}

        {/* create: the plan preview + the week switch */}
        {pending.kind === 'create' && pending.bundle && (
          <div className="rz-stack rz-coach-bundle">
            <div>
              <h3 className="rz-coach-bundle-name">{pending.bundle.name}</h3>
              {pending.bundle.summary && <p className="rz-panel-sub">{pending.bundle.summary}</p>}
            </div>
            {pending.bundle.basedOn && <p className="rz-footnote">Based on: {pending.bundle.basedOn}</p>}
            <div className="rz-coach-week">
              {bundleWeekRows(pending.bundle, (id) => pending.bundle?.routines.find((r) => r.id === id)?.name).map((row) => (
                <p className="rz-coach-week-row" key={row.weekday}>
                  <strong>{row.day}:</strong> {row.name}
                </p>
              ))}
            </div>
            {(pending.bundle.routines ?? []).map((r) => (
              <div className="rz-coach-routine" key={r.id}>
                <div className="rz-coach-routine-head">
                  <span className="rz-coach-routine-name">{r.emoji} {r.name}</span>
                  {r.why && <span className="rz-coach-why">{r.why}</span>}
                </div>
                {(r.ex ?? []).map((slot, j) => {
                  const id = typeof slot.id === 'string' ? slot.id : '';
                  const sets = typeof slot.sets === 'number' ? slot.sets : '?';
                  const reps = typeof slot.reps === 'number' ? slot.reps
                    : typeof slot.sec === 'number' ? `${slot.sec}s` : '?';
                  return (
                    <div className="rz-coach-routine-ex" key={`${r.id}-${j}`}>
                      <span>{exName(id) || id}</span>
                      <span>{sets}×{reps}</span>
                    </div>
                  );
                })}
              </div>
            ))}
            {(pending.bundle.customEx ?? []).map((ce) => (
              <p className="rz-footnote" key={ce.id}>New exercise: {ce.n}{ce.bp ? ` (${ce.bp})` : ''}</p>
            ))}
            <Switch
              label="Add to my week"
              checked={schedule}
              onChange={(e) => setSchedule(e.currentTarget.checked)}
              data-testid="coach-schedule-switch"
            />
          </div>
        )}

        {/* debrief: the reading, kept in the decision log */}
        {pending.kind === 'debrief' && (
          <div className="rz-stack rz-coach-debrief">
            <div className="rz-coach-score">
              {pending.score != null && (
                <Badge size="lg" variant="light" color={pending.score >= 7 ? 'green' : pending.score >= 4 ? 'yellow' : 'red'}>
                  {pending.score}/10
                </Badge>
              )}
              {pending.workout?.name && (
                <span className="rz-coach-change-line">
                  {pending.workout.name}
                  {pending.workout.date ? ` (${pending.workout.date})` : ''}
                </span>
              )}
            </div>
            {(pending.highlights ?? []).length > 0 && (
              <ul className="rz-coach-list rz-coach-highlights">
                {(pending.highlights ?? []).map((h, i) => <li key={`h${i}`}>{h}</li>)}
              </ul>
            )}
            {(pending.watch ?? []).length > 0 && (
              <ul className="rz-coach-list rz-coach-watch">
                {(pending.watch ?? []).map((w, i) => <li key={`w${i}`}>{w}</li>)}
              </ul>
            )}
            {(pending.nextTime ?? []).length > 0 && (
              <ul className="rz-coach-list rz-coach-next">
                {(pending.nextTime ?? []).map((n, i) => <li key={`n${i}`}>{n}</li>)}
              </ul>
            )}
          </div>
        )}

        {/* ask: the answer in words */}
        {pending.kind === 'ask' && pending.answer && (
          <p className="rz-coach-answer">{pending.answer}</p>
        )}

        {/* adapt: the exercise it is about and why */}
        {pending.kind === 'adapt' && pending.focus && (
          <Alert color="blue" variant="light" icon={<Crosshair size={16} />}>
            About <strong>{typeof pending.focus.name === 'string' ? pending.focus.name : exName(pending.focus.exId) || pending.focus.exId}</strong>: {pending.focus.reason}.
          </Alert>
        )}

        {(pending.notes ?? []).map((n, i) => <p className="rz-footnote" key={`note${i}`}>{n}</p>)}

        {/* the change list (review/create/adapt, and ask answers whose
            actions became changes) */}
        {hasChanges && (
          <div className="rz-list rz-coach-changes" data-testid="coach-changes">
            {(pending.changes ?? []).map((c) => (
              <ChangeRow key={c.id} change={c} value={selection[c.id]} onSet={(v) => set(c.id, v)} exName={exName} />
            ))}
          </div>
        )}

        {/* toolplan: the planned openGym writes (ADR 0026 S5b) — the
            same Yes/No decision shape, the tool's line as its label */}
        {pending.kind === 'toolplan' && (
          <div className="rz-list rz-coach-changes" data-testid="coach-tools">
            {(pending.toolCalls ?? []).map((t) => (
              <ToolRow key={t.id} tool={t} value={selection[t.id]} onSet={(v) => set(t.id, v)} />
            ))}
          </div>
        )}

        {/* ask-action cards: previews that write only on confirm */}
        {(pending.actions ?? []).length > 0 && (
          <div className="rz-stack rz-coach-actions" data-testid="coach-actions">
            {(pending.actions ?? []).map((a, i) => {
              const look = actionLook(a, routines);
              if (!look) return null;
              return (
                <button
                  type="button"
                  className="rz-action-row"
                  key={`act${i}`}
                  onClick={() => onActionWrite(a)}
                >
                  <NotePencil size={16} aria-hidden="true" className="rz-action-icon" />
                  <span className="rz-action-main">
                    <span className="rz-action-title">{look.title}</span>
                    {look.sub && <span className="rz-action-sub">{look.sub}</span>}
                  </span>
                </button>
              );
            })}
          </div>
        )}

        <div className="rz-actions rz-actions-end">
          <Button
            size="xs"
            variant="subtle"
            onClick={() => onDecided({ dismissed: true })}
            disabled={busy}
            data-testid="coach-dismiss"
          >
            Dismiss
          </Button>
          {pending.kind === 'debrief' ? (
            <Button size="xs" onClick={() => onDecided({})} loading={busy} data-testid="coach-keep">
              Keep in my log
            </Button>
          ) : pending.kind === 'ask' && !hasChanges ? (
            <Button size="xs" onClick={() => onDecided({})} loading={busy} data-testid="coach-ack">
              Got it
            </Button>
          ) : (
            <Button
              size="xs"
              onClick={() => onDecided({ accepted, rejected, ...(pending.kind === 'create' ? { schedule } : {}) })}
              loading={busy}
              data-testid="coach-decide"
            >
              Apply decision
            </Button>
          )}
        </div>
      </div>
    </section>
  );
}

function routineNameOf(state: DocState, routineId?: string): string | null {
  const r = (state.routines ?? []).find((x) => x.id === routineId);
  return r?.name ?? null;
}

export function CoachPanel({ onSessionExpired }: { onSessionExpired: (reason: string) => void }) {
  const { status, loading, refresh } = useCoachStatus(true, onSessionExpired);
  const [account, setAccount] = useState<CoachAccount | null>(null);
  const [routines, setRoutines] = useState<Array<{ id: string; name: string }>>([]);
  const [askText, setAskText] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [consentOpen, setConsentOpen] = useState(false);
  const [consentBusy, setConsentBusy] = useState(false);
  const [showModal, setShowModal] = useState<{ title: string; lines: string[] } | null>(null);
  // No provider on this instance: the enqueue routes answer 503 and the
  // disclosure says so — the triggers must not pretend otherwise.
  const coachOff = account !== null && !account.configured;
  const awaited = useRef<string | null>(null);
  const exdbRef = useRef<ExRow[]>([]);

  // The catalogue, lazily (the same boundary every screen uses): ids
  // resolve to names through EXDB, and the show action reads its rows.
  useEffect(() => {
    let live = true;
    void exerciseData().then((data) => {
      if (live && data.EXDB) exdbRef.current = data.EXDB as ExRow[];
    }).catch(() => { /* names stay unresolved; ids show instead */ });
    return () => { live = false; };
  }, []);

  const exName = useCallback((id: string) => {
    const row = exdbRef.current.find((ex) => String(ex.id) === id);
    return row?.n;
  }, []);

  const loadRoutines = useCallback(async () => {
    try {
      const doc = await getTrainingDoc();
      setRoutines((((doc.state ?? {}) as DocState).routines ?? []).map((r) => ({ id: r.id, name: r.name })));
    } catch { /* the action cards fall back to "this routine" */ }
  }, []);

  useEffect(() => {
    void getCoachAccount().then(setAccount).catch(() => { /* disclosure is a nicety */ });
    void loadRoutines();
  }, [loadRoutines]);

  const handleError = (e: unknown) => {
    if (e instanceof ApiError && e.code === 'consent') {
      setConsentOpen(true);
      return;
    }
    if (e instanceof ApiError && (e.code === 'busy' || e.code === 'cap' || e.code === 'off')) {
      setError(jobErrorText(e.code, e.message));
      return;
    }
    setError(readableTrainingError(e));
    if (e instanceof ApiError && e.code === 'unauthenticated') {
      onSessionExpired('Your session has expired or was revoked. Please log in again.');
    }
  };

  /** Run a trigger, then watch for its job: the awaited id is compared
   *  against the server's last outcome so a millisecond failure still
   *  tells its story (their track/awaitedJob). */
  const trigger = async (fn: () => Promise<{ job: { id: string } }>) => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fn();
      awaited.current = res.job.id;
      await refresh();
    } catch (e) {
      handleError(e);
    } finally {
      setBusy(false);
    }
  };

  // A job we started that the server says already ended: surface its
  // outcome, then forget it.
  useEffect(() => {
    const id = awaited.current;
    if (!id || !status || status.running) return;
    if (status.last?.id === id) {
      if (status.last.outcome === 'failed') {
        setError(jobErrorText(status.last.errorClass, status.last.message));
      } else if (status.last.reading) {
        setNotice(status.last.reading);
      }
      awaited.current = null;
    }
  }, [status]);

  /** The consent door: the agreement rides in the document (the same
   *  rev/409 loop as every other write), then the coach may run. */
  const agreeConsent = async () => {
    setConsentBusy(true);
    setError(null);
    try {
      for (let attempt = 0; ; attempt += 1) {
        const doc = await getTrainingDoc();
        const state = (doc.state ?? {}) as DocState;
        const coach = (state.coach ?? {}) as Record<string, unknown>;
        const next: DocState = {
          ...state,
          coach: { ...coach, consent: { agreedAt: new Date().toISOString() } },
        };
        try {
          await putTrainingDoc(next, doc.rev);
          setConsentOpen(false);
          await refresh();
          setNotice('The Coach has your go-ahead.');
          return;
        } catch (e) {
          if (e instanceof ApiError && e.status === 409 && attempt === 0) continue;
          throw e;
        }
      }
    } catch (e) {
      handleError(e);
    } finally {
      setConsentBusy(false);
    }
  };

  const decide = async (body: { accepted?: string[]; rejected?: string[]; dismissed?: boolean; schedule?: boolean }) => {
    const pending = status?.pending;
    if (!pending) return;
    setBusy(true);
    setError(null);
    try {
      const result = await resolveCoachPending({ id: pending.id, ...body });
      setNotice(result.ok
        ? `${result.applied} applied, ${result.rejected} rejected.`
        : 'That proposal had already moved on.');
      await refresh();
    } catch (e) {
      handleError(e);
    } finally {
      setBusy(false);
    }
  };

  const doUndo = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await undoCoach();
      setNotice(res.reverted ? 'Reverted. The document is back before the applied proposal.' : 'Nothing to revert.');
      await refresh();
    } catch (e) {
      handleError(e);
    } finally {
      setBusy(false);
    }
  };

  /** An ask-action's write, confirmed here (their runAction): each one
   *  lands in the document over the same rev/409 loop. */
  const actionWrite = async (a: CoachAction) => {
    setBusy(true);
    setError(null);
    try {
      for (let attempt = 0; ; attempt += 1) {
        const doc = await getTrainingDoc();
        const state = (doc.state ?? {}) as DocState;
        let next = state;
        let message = '';
        switch (a.type) {
          case 'note':
            next = appendCoachNote(state, a.text ?? '');
            message = 'Saved to what the Coach knows about you.';
            break;
          case 'exercise': {
            const res = appendCustomEx(state, { n: a.name ?? '', bp: a.bp });
            next = res.state;
            message = res.added ? `“${a.name}” is one of your exercises now.` : 'Already one of your exercises.';
            break;
          }
          case 'workout':
          case 'start': {
            const items = a.type === 'workout'
              ? (a.items ?? []).map((it) => ({ id: it.id, sets: it.sets, mode: it.mode, reps: it.reps, sec: it.sec, weight: it.weight }))
              : ((state.routines ?? []).find((r) => r.id === a.routineId)?.ex ?? []).map((slot) => ({
                  id: slot.id,
                  sets: slot.sets ?? 3,
                  mode: typeof slot.sec === 'number' ? 'time' : 'reps',
                  reps: slot.reps,
                  sec: typeof slot.sec === 'number' ? slot.sec : undefined,
                }));
            if (!items.length) { message = 'That routine is empty.'; break; }
            const name = a.type === 'workout'
              ? (a.name ?? 'Coach session')
              : (routineNameOf(state, a.routineId) ?? 'Coach session');
            const res = startBuiltSession(state, { date: localISO(), name, items });
            next = res.state;
            message = res.newWorkout ? `“${name}” is in today's document.` : 'Already in today’s session.';
            break;
          }
          case 'show': {
            const row = exdbRef.current.find((ex) => String(ex.id) === (a.exId ?? ''));
            setShowModal({
              title: row?.n ?? a.exId ?? 'Exercise',
              lines: [
                row?.eq ? `Equipment: ${row.eq}` : '',
                row?.bp ? `Body part: ${row.bp}` : '',
                row?.mg ? `Works: ${row.mg}` : '',
                row?.sm?.length ? `Also works: ${row.sm.join(', ')}` : '',
                ...(!row ? ['Not in the catalogue; the id is what the coach named.'] : []),
              ].filter(Boolean),
            });
            break; // showing writes nothing
          }
          case 'import':
            message = 'The routines library is not in this build yet.';
            break;
          default:
            message = 'The coach noted that one.';
        }
        try {
          if (next !== state) await putTrainingDoc(next, doc.rev);
          setNotice(message);
          await refresh();
          void loadRoutines();
          return;
        } catch (e) {
          if (e instanceof ApiError && e.status === 409 && attempt === 0) continue;
          throw e;
        }
      }
    } catch (e) {
      handleError(e);
    } finally {
      setBusy(false);
    }
  };

  /** The adapt card's decision: the accepted changes land on today's
   *  session first (their applyAdapt), then the decision is recorded. */
  const decideAdapt = async (accepted: string[], rejected: string[]) => {
    const pending = status?.pending;
    if (!pending) return;
    setBusy(true);
    setError(null);
    try {
      const doc = await getTrainingDoc();
      const state = (doc.state ?? {}) as DocState;
      const today = localISO();
      const workout = (state.workouts ?? []).filter((w) => w.d === today).at(-1);
      if (workout) {
        const changes = (pending.changes ?? []).map((c) => ({ ...c, accepted: accepted.includes(c.id) }));
        const res = applyAdaptChanges(state, workout.id, changes);
        await putTrainingDoc(res.state, doc.rev);
        setNotice(res.applied.length
          ? `${res.applied.length} change${res.applied.length === 1 ? '' : 's'} applied to today's session.`
          : 'Nothing could be applied. The session moved on.');
      } else {
        setNotice('There is no session today to apply to. The decision is recorded.');
      }
      await resolveCoachPending({ id: pending.id, accepted, rejected });
      await refresh();
    } catch (e) {
      handleError(e);
    } finally {
      setBusy(false);
    }
  };

  const offline = !navigator.onLine;
  const running = status?.running ?? null;
  const pending = status?.pending ?? null;
  const last = status?.last ?? null;

  return (
    <div className="rz-stack">
      <div className="rz-page-head">
        <div>
          <h1 className="rz-page-title">Coach</h1>
          <div className="rz-page-disclosure">
            <AccountDisclosure account={account} />
          </div>
        </div>
        <div className="rz-actions">
          <ChatCircleText size={22} aria-hidden="true" />
        </div>
      </div>

      {offline && <Alert color="yellow">The Coach needs a connection. Everything here reads cached state until you are back.</Alert>}
      {notice && <Alert color="green" onClose={() => setNotice(null)} data-testid="coach-notice">{notice}</Alert>}
      {error && <Alert color="red" onClose={() => setError(null)} data-testid="coach-error">{error}</Alert>}
      {coachOff && (
        <Alert color="yellow" data-testid="coach-unconfigured">
          The Coach isn&apos;t configured on this instance. The operator needs to wire an AI provider
          (AI_PROVIDER_BASE_URL and a model) on the server. Until then the Coach can&apos;t look around.
        </Alert>
      )}

      {/* the triggers */}
      <section className="rz-panel rz-coach-triggers">
        <div className="rz-panel-head">
          <h2 className="rz-section-title">Ask, or let the Coach look around</h2>
        </div>
        <div className="rz-stack">
          <div className="rz-coach-ask">
            <TextInput
              aria-label="Ask the coach about your training"
              placeholder="Ask the coach about your training…"
              value={askText}
              onChange={(e) => setAskText(e.currentTarget.value)}
              className="rz-coach-ask-input"
              data-testid="coach-ask-input"
              maxLength={status?.maxMessageLen || 2000}
            />
            <Button
              onClick={() => { void trigger(() => requestAsk(askText.trim())); setAskText(''); }}
              disabled={offline || busy || !!running || coachOff || !askText.trim()}
              data-testid="coach-ask-send"
            >Ask</Button>
          </div>
          <div className="rz-actions">
            <Button
              variant="light"
              leftSection={<ClipboardText size={16} aria-hidden="true" />}
              onClick={() => void trigger(() => requestReview())}
              disabled={offline || busy || !!running || coachOff}
              data-testid="coach-review"
            >Review my plan</Button>
            <Button
              variant="light"
              leftSection={<ListPlus size={16} aria-hidden="true" />}
              onClick={() => void trigger(() => requestPlan({}))}
              disabled={offline || busy || !!running || coachOff}
              data-testid="coach-plan"
            >New plan</Button>
            <Button
              variant="light"
              leftSection={<Notebook size={16} aria-hidden="true" />}
              onClick={() => void trigger(async () => {
                const doc = await getTrainingDoc();
                const latest = latestWorkout((doc.state ?? {}) as DocState);
                if (!latest) throw new ApiError(400, 'noworkout', 'There’s no workout to look at yet.');
                return requestDebrief(latest.id);
              })}
              disabled={offline || busy || !!running || coachOff}
              data-testid="coach-debrief"
            >Debrief my last workout</Button>
          </div>
        </div>
      </section>

      {/* the running job */}
      {running && (
        <section className="rz-panel rz-coach-running" data-testid="coach-running">
          <Loader size="sm" />
          <p className="rz-coach-running-text">
            The Coach is {running.kind === 'review' ? 'reviewing your plan'
              : running.kind === 'create' ? 'building a plan'
              : running.kind === 'debrief' ? 'reading your last workout'
              : running.kind === 'adapt' ? 'rethinking today’s session'
              : 'answering'}…
            {running.trigger === 'scheduled' ? ' (a scheduled check-in)' : ''}
            {status?.etaHint != null ? `, about ${status.etaHint}s` : ''}
          </p>
        </section>
      )}

      {/* the pending proposal */}
      {pending && (
        pending.kind === 'adapt' ? (
          <ProposalCard
            key={pending.id}
            pending={pending}
            exName={exName}
            routines={routines}
            busy={busy || offline}
            onDecided={(body) => {
              if (body.dismissed) void decide(body);
              else void decideAdapt(body.accepted ?? [], body.rejected ?? []);
            }}
            onActionWrite={() => { /* adapt answers carry no action cards */ }}
          />
        ) : (
          <ProposalCard
            pending={pending}
            exName={exName}
            routines={routines}
            busy={busy || offline}
            onDecided={(body) => void decide(body)}
            onActionWrite={(a) => void actionWrite(a)}
          />
        )
      )}

      {/* loading the very first status */}
      {loading && !status && (
        <div className="rz-loading"><Loader size="sm" /><span>Asking the Coach…</span></div>
      )}

      {/* the last outcome, in the Coach's own bubble */}
      {last && !pending && (
        <section className="rz-panel rz-coach-last" data-testid="coach-last">
          <div className="rz-coach-last-row">
            <div className="rz-coach-change-main">
              <p className="rz-coach-last-text">
                {last.outcome === 'failed'
                  ? jobErrorText(last.errorClass, last.message)
                  : last.outcome === 'dismissed'
                    ? 'You dismissed the last proposal.'
                    : last.reading || last.message || `The coach's ${last.kind} settled.`}
              </p>
              {last.outcome === 'failed' && last.message && (
                <p className="rz-footnote">{last.message}</p>
              )}
            </div>
            <ActionIcon
              variant="subtle"
              onClick={() => void doUndo()}
              loading={busy}
              disabled={offline}
              aria-label="Undo the last applied proposal"
            >
              <ArrowCounterClockwise size={16} aria-hidden="true" />
            </ActionIcon>
          </div>
        </section>
      )}

      {/* the consent door (403 consent) */}
      <Modal
        opened={consentOpen}
        onClose={() => { if (!consentBusy) setConsentOpen(false); }}
        title="The Coach needs your go-ahead"
        size="md"
        closeButtonProps={{ 'aria-label': 'Close' }}
      >
        <div className="rz-stack">
          <p className="rz-proposal-summary">
            The Coach reads your training document (workouts, routines, weigh-ins and the plan)
            and sends it to {account ? `${account.model || account.provider}${account.host ? ` at ${account.host}` : ''}` : 'its model on your own network'} to answer.
            Nothing leaves your server; the agreement is kept in your document, like everything else.
          </p>
          <AccountDisclosure account={account} />
          <div className="rz-actions rz-actions-end">
            <Button variant="default" onClick={() => setConsentOpen(false)} disabled={consentBusy}>Not now</Button>
            <Button onClick={() => void agreeConsent()} loading={consentBusy} data-testid="coach-consent-agree">I agree</Button>
          </div>
        </div>
      </Modal>

      {/* an exercise's detail (the show action) */}
      <Modal opened={showModal !== null} onClose={() => setShowModal(null)} title={showModal?.title ?? ''} size="sm" closeButtonProps={{ 'aria-label': 'Close' }}>
        <div className="rz-stack">
          {(showModal?.lines ?? []).map((l, i) => <p className="rz-proposal-text" key={i}>{l}</p>)}
          <div className="rz-actions rz-actions-end">
            <Button variant="default" onClick={() => setShowModal(null)} leftSection={<X size={14} aria-hidden="true" />}>Close</Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}

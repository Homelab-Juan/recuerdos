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
  ActionIcon, Alert, Badge, Button, Card, Group, Loader, Modal,
  SimpleGrid, Stack, Switch, Text, TextInput, Title,
} from '@mantine/core';
import {
  ArrowCounterClockwise, ChatCircleText, ClipboardText, Crosshair,
  Notebook, Sparkle, X,
} from '@phosphor-icons/react';
import { ApiError } from '../auth/client';
import {
  actionLook, bundleWeekRows, changeLine, jobErrorText, proposalHeadline,
  toolLine,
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
      <Text size="xs" c="dimmed" data-testid="coach-disclosure">
        Not configured — no AI provider is wired on this instance yet.
      </Text>
    );
  }
  return (
    <Text size="xs" c="dimmed" data-testid="coach-disclosure">
      {account.model || account.provider}
      {account.host ? ` at ${account.host}` : ''} — reads {account.categories.join(', ') || 'your training document'}.
    </Text>
  );
}

type Selection = Record<string, 'accepted' | 'rejected'>;

/** The rows a proposal's decision list renders: review/create/adapt
 *  rows are its changes; a toolplan's rows are its planned openGym tool
 *  calls (ADR 0026 S5b). One pass serves both shapes — they carry the
 *  same id/status decision fields. */
function selectionRows(pending: CoachProposal): Array<{ id: string; status?: string }> {
  return pending.kind === 'toolplan' ? pending.toolCalls ?? [] : pending.changes ?? [];
}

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
    <Group justify="space-between" wrap="nowrap" gap="xs" data-testid={`coach-change-${change.id}`}>
      <Stack gap={0} style={{ minWidth: 0 }}>
        <Text size="sm">
          {changeLine(change, exName)}
          {stale && <Badge size="xs" variant="light" color="yellow" ml={6}>stale</Badge>}
        </Text>
        {change.why && <Text size="xs" c="dimmed">{change.why}</Text>}
      </Stack>
      <Group gap={4} wrap="nowrap">
        <Button
          size="xs"
          variant={value === 'accepted' ? 'filled' : 'default'}
          color="green"
          onClick={() => onSet('accepted')}
          disabled={stale}
        >Yes</Button>
        <Button
          size="xs"
          variant={value === 'rejected' ? 'filled' : 'default'}
          color="red"
          onClick={() => onSet('rejected')}
        >No</Button>
      </Group>
    </Group>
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
    <Group justify="space-between" wrap="nowrap" gap="xs" data-testid={`coach-tool-${tool.id}`}>
      <Text size="sm">{toolLine(tool)}</Text>
      <Group gap={4} wrap="nowrap">
        <Button
          size="xs"
          variant={value === 'accepted' ? 'filled' : 'default'}
          color="green"
          onClick={() => onSet('accepted')}
        >Yes</Button>
        <Button
          size="xs"
          variant={value === 'rejected' ? 'filled' : 'default'}
          color="red"
          onClick={() => onSet('rejected')}
        >No</Button>
      </Group>
    </Group>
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
    <Card withBorder data-testid="coach-proposal">
      <Stack gap="sm">
        <Group justify="space-between" wrap="nowrap">
          <Title order={3}>{proposalHeadline(pending)}</Title>
          <Group gap="xs" wrap="nowrap">
            {pending.trigger === 'scheduled' && <Badge size="xs" variant="light">scheduled</Badge>}
            {pending.planMoved && <Badge size="xs" variant="light" color="orange">plan moved</Badge>}
          </Group>
        </Group>

        {pending.summary && <Text size="sm">{pending.summary}</Text>}

        {pending.evidence && (
          <Text size="xs" c="dimmed">
            Based on {pending.evidence.sessions ?? 0} session{(pending.evidence.sessions ?? 0) === 1 ? '' : 's'}
            {pending.evidence.from ? `, moving ${pending.evidence.from} → ${pending.evidence.to ?? '?'}` : ''}.
          </Text>
        )}

        {/* create: the plan preview + the week switch */}
        {pending.kind === 'create' && pending.bundle && (
          <Stack gap="xs">
            <Text size="sm" fw={600}>{pending.bundle.name}</Text>
            {pending.bundle.summary && <Text size="sm" c="dimmed">{pending.bundle.summary}</Text>}
            {pending.bundle.basedOn && <Text size="xs" c="dimmed">Based on: {pending.bundle.basedOn}</Text>}
            <SimpleGrid cols={{ base: 1, sm: 2 }}>
              {bundleWeekRows(pending.bundle, (id) => pending.bundle?.routines.find((r) => r.id === id)?.name).map((row) => (
                <Text key={row.weekday} size="xs">
                  <Text span fw={600}>{row.day}:</Text> {row.name}
                </Text>
              ))}
            </SimpleGrid>
            {(pending.bundle.routines ?? []).map((r) => (
              <Card key={r.id} withBorder p="xs">
                <Stack gap={2}>
                  <Text size="sm" fw={600}>{r.emoji} {r.name}{r.why ? ` — ${r.why}` : ''}</Text>
                  {(r.ex ?? []).map((slot, j) => {
                    const id = typeof slot.id === 'string' ? slot.id : '';
                    const sets = typeof slot.sets === 'number' ? slot.sets : '?';
                    const reps = typeof slot.reps === 'number' ? slot.reps
                      : typeof slot.sec === 'number' ? `${slot.sec}s` : '?';
                    return <Text key={`${r.id}-${j}`} size="xs">{exName(id) || id} · {sets}×{reps}</Text>;
                  })}
                </Stack>
              </Card>
            ))}
            {(pending.bundle.customEx ?? []).map((ce) => (
              <Text key={ce.id} size="xs" c="dimmed">New exercise: {ce.n}{ce.bp ? ` (${ce.bp})` : ''}</Text>
            ))}
            <Switch
              label="Add to my week"
              checked={schedule}
              onChange={(e) => setSchedule(e.currentTarget.checked)}
              data-testid="coach-schedule-switch"
            />
          </Stack>
        )}

        {/* debrief: the reading, kept in the decision log */}
        {pending.kind === 'debrief' && (
          <Stack gap="xs">
            {pending.score != null && (
              <Group gap="xs">
                <Badge size="lg" variant="light" color={pending.score >= 7 ? 'green' : pending.score >= 4 ? 'yellow' : 'red'}>
                  {pending.score}/10
                </Badge>
                {pending.workout?.name && (
                  <Text size="sm">{pending.workout.name}{pending.workout.date ? ` · ${pending.workout.date}` : ''}</Text>
                )}
              </Group>
            )}
            {(pending.highlights ?? []).map((h, i) => <Text key={`h${i}`} size="sm">✦ {h}</Text>)}
            {(pending.watch ?? []).map((w, i) => <Text key={`w${i}`} size="sm" c="dimmed">◉ {w}</Text>)}
            {(pending.nextTime ?? []).map((n, i) => <Text key={`n${i}`} size="sm">→ {n}</Text>)}
          </Stack>
        )}

        {/* ask: the answer in words */}
        {pending.kind === 'ask' && pending.answer && (
          <Text size="sm" style={{ whiteSpace: 'pre-line' }}>{pending.answer}</Text>
        )}

        {/* adapt: the exercise it is about and why */}
        {pending.kind === 'adapt' && pending.focus && (
          <Alert color="blue" variant="light" icon={<Crosshair size={16} />}>
            About <Text span fw={600}>{typeof pending.focus.name === 'string' ? pending.focus.name : exName(pending.focus.exId) || pending.focus.exId}</Text>
            {' — '}{pending.focus.reason}.
          </Alert>
        )}

        {(pending.notes ?? []).map((n, i) => <Text key={`note${i}`} size="xs" c="dimmed">{n}</Text>)}

        {/* the change list (review/create/adapt, and ask answers whose
            actions became changes) */}
        {hasChanges && (
          <Stack gap="xs" data-testid="coach-changes">
            {(pending.changes ?? []).map((c) => (
              <ChangeRow key={c.id} change={c} value={selection[c.id]} onSet={(v) => set(c.id, v)} exName={exName} />
            ))}
          </Stack>
        )}

        {/* toolplan: the planned openGym writes (ADR 0026 S5b) — the
            same Yes/No decision shape, the tool's line as its label */}
        {pending.kind === 'toolplan' && (
          <Stack gap="xs" data-testid="coach-tools">
            {(pending.toolCalls ?? []).map((t) => (
              <ToolRow key={t.id} tool={t} value={selection[t.id]} onSet={(v) => set(t.id, v)} />
            ))}
          </Stack>
        )}

        {/* ask-action cards: previews that write only on confirm */}
        {(pending.actions ?? []).length > 0 && (
          <Stack gap="xs" data-testid="coach-actions">
            {(pending.actions ?? []).map((a, i) => {
              const look = actionLook(a, routines);
              if (!look) return null;
              return (
                <Card key={`act${i}`} withBorder p="xs" role="button" style={{ cursor: 'pointer' }} onClick={() => onActionWrite(a)}>
                  <Group gap="xs" wrap="nowrap">
                    <Sparkle size={16} />
                    <Stack gap={0} style={{ minWidth: 0 }}>
                      <Text size="sm" fw={600}>{look.title}</Text>
                      {look.sub && <Text size="xs" c="dimmed">{look.sub}</Text>}
                    </Stack>
                  </Group>
                </Card>
              );
            })}
          </Stack>
        )}

        <Group justify="flex-end" gap="xs">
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
        </Group>
      </Stack>
    </Card>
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
      setNotice(res.reverted ? 'Reverted — the document is back before the applied proposal.' : 'Nothing to revert.');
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
                ...(!row ? ['Not in the catalogue — the id is what the coach named.'] : []),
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
          : 'Nothing could be applied — the session moved on.');
      } else {
        setNotice('There is no session today to apply to — the decision is recorded.');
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
    <Stack gap="md">
      <Group justify="space-between" wrap="nowrap">
        <Stack gap={2}>
          <Group gap="sm" wrap="nowrap">
            <Title order={1}>Coach</Title>
            <ChatCircleText size={22} />
          </Group>
          <AccountDisclosure account={account} />
        </Stack>
      </Group>

      {offline && <Alert color="yellow">The Coach needs a connection. Everything here reads cached state until you are back.</Alert>}
      {notice && <Alert color="green" onClose={() => setNotice(null)} data-testid="coach-notice">{notice}</Alert>}
      {error && <Alert color="red" onClose={() => setError(null)} data-testid="coach-error">{error}</Alert>}
      {coachOff && (
        <Alert color="yellow" data-testid="coach-unconfigured">
          The Coach isn&apos;t configured on this instance — the operator needs to wire an AI provider
          (AI_PROVIDER_BASE_URL and a model) on the server. Until then the Coach can&apos;t look around.
        </Alert>
      )}

      {/* the triggers */}
      <Card withBorder>
        <Stack gap="sm">
          <Title order={3}>Ask, or let the Coach look around</Title>
          <Group gap="xs">
            <TextInput
              placeholder="Ask the coach about your training…"
              value={askText}
              onChange={(e) => setAskText(e.currentTarget.value)}
              style={{ flex: 1 }}
              data-testid="coach-ask-input"
              maxLength={status?.maxMessageLen || 2000}
            />
            <Button
              onClick={() => { void trigger(() => requestAsk(askText.trim())); setAskText(''); }}
              disabled={offline || busy || !!running || coachOff || !askText.trim()}
              data-testid="coach-ask-send"
            >Ask</Button>
          </Group>
          <Group gap="xs">
            <Button
              variant="light"
              leftSection={<ClipboardText size={16} />}
              onClick={() => void trigger(() => requestReview())}
              disabled={offline || busy || !!running || coachOff}
              data-testid="coach-review"
            >Review my plan</Button>
            <Button
              variant="light"
              leftSection={<Sparkle size={16} />}
              onClick={() => void trigger(() => requestPlan({}))}
              disabled={offline || busy || !!running || coachOff}
              data-testid="coach-plan"
            >New plan</Button>
            <Button
              variant="light"
              leftSection={<Notebook size={16} />}
              onClick={() => void trigger(async () => {
                const doc = await getTrainingDoc();
                const latest = latestWorkout((doc.state ?? {}) as DocState);
                if (!latest) throw new ApiError(400, 'noworkout', 'There’s no workout to look at yet.');
                return requestDebrief(latest.id);
              })}
              disabled={offline || busy || !!running || coachOff}
              data-testid="coach-debrief"
            >Debrief my last workout</Button>
          </Group>
        </Stack>
      </Card>

      {/* the running job */}
      {running && (
        <Card withBorder data-testid="coach-running">
          <Group gap="sm">
            <Loader size="sm" />
            <Text size="sm">
              The Coach is {running.kind === 'review' ? 'reviewing your plan'
                : running.kind === 'create' ? 'building a plan'
                : running.kind === 'debrief' ? 'reading your last workout'
                : running.kind === 'adapt' ? 'rethinking today’s session'
                : 'answering'}…
              {running.trigger === 'scheduled' ? ' (a scheduled check-in)' : ''}
              {status?.etaHint != null ? ` · about ${status.etaHint}s` : ''}
            </Text>
          </Group>
        </Card>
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
        <Group gap="sm"><Loader size="sm" /><Text size="sm" c="dimmed">Asking the Coach…</Text></Group>
      )}

      {/* the last outcome, in the Coach's own bubble */}
      {last && !pending && (
        <Card withBorder data-testid="coach-last">
          <Group justify="space-between" wrap="nowrap" gap="xs">
            <Stack gap={2} style={{ minWidth: 0 }}>
              <Text size="sm" fw={600}>
                {last.outcome === 'failed'
                  ? jobErrorText(last.errorClass, last.message)
                  : last.outcome === 'dismissed'
                    ? 'You dismissed the last proposal.'
                    : last.reading || last.message || `The coach's ${last.kind} settled.`}
              </Text>
              {last.outcome === 'failed' && last.message && (
                <Text size="xs" c="dimmed">{last.message}</Text>
              )}
            </Stack>
            <ActionIcon
              variant="subtle"
              onClick={() => void doUndo()}
              loading={busy}
              disabled={offline}
              aria-label="Undo the last applied proposal"
            >
              <ArrowCounterClockwise size={16} />
            </ActionIcon>
          </Group>
        </Card>
      )}

      {/* the consent door (403 consent) */}
      <Modal
        opened={consentOpen}
        onClose={() => { if (!consentBusy) setConsentOpen(false); }}
        title="The Coach needs your go-ahead"
        size="md"
        closeButtonProps={{ 'aria-label': 'Close' }}
      >
        <Stack gap="sm">
          <Text size="sm">
            The Coach reads your training document — workouts, routines, weigh-ins and the plan —
            and sends it to {account ? `${account.model || account.provider}${account.host ? ` at ${account.host}` : ''}` : 'its model on your own network'} to answer.
            Nothing leaves your server; the agreement is kept in your document, like everything else.
          </Text>
          <AccountDisclosure account={account} />
          <Group justify="flex-end" gap="xs">
            <Button variant="default" onClick={() => setConsentOpen(false)} disabled={consentBusy}>Not now</Button>
            <Button onClick={() => void agreeConsent()} loading={consentBusy} data-testid="coach-consent-agree">I agree</Button>
          </Group>
        </Stack>
      </Modal>

      {/* an exercise's detail (the show action) */}
      <Modal opened={showModal !== null} onClose={() => setShowModal(null)} title={showModal?.title ?? ''} size="sm" closeButtonProps={{ 'aria-label': 'Close' }}>
        <Stack gap="xs">
          {(showModal?.lines ?? []).map((l, i) => <Text key={i} size="sm">{l}</Text>)}
          <Group justify="flex-end">
            <Button variant="default" onClick={() => setShowModal(null)}><X size={14} /> Close</Button>
          </Group>
        </Stack>
      </Modal>
    </Stack>
  );
}
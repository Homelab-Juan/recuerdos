// coach.ts — the Coach client and its pure card helpers (ADR 0026 S4).
//
// The types mirror server/internal/coach's JSON 1:1 (proposal.go,
// service.go, http.go): the Go coach owns the pipeline, the proposal
// shape and the decision semantics; this file is the typed door plus
// the rendering helpers the proposal card needs. The polling rule is
// openGym's (lib/coach-api.js): poll fast (3s) only while a job is
// running, slowly (60s) while the Coach screen is open, and never from
// a screen that is not on it — a feature nobody is looking at must not
// cost battery. The hook that enforces that lives in CoachPanel.
//
// Failure classes are the server's (failure.go classifies a provider
// failure; routes.js answers the enqueue refusals); the lines below are
// the port of JOB_ERRORS — what a lifter needs to know and whether
// trying again will help. The provider's own words go to the log, not
// to the chat.

import { ApiError, authedFetch } from '../auth/client';

// ---------- the proposal shape (proposal.go) ----------

/** What one pending proposal carries, whichever kind it is. Kind
 *  discriminates the populated fields (see proposal.go's matrix). */
export interface CoachProposal {
  id: string;
  kind: 'review' | 'create' | 'debrief' | 'ask' | 'adapt' | 'toolplan' | string;
  createdAt: number;
  expiresAt: number;
  planHash?: string;
  iteration?: number;
  /** "scheduled" when nobody asked for it (the server's tick). */
  trigger?: string;
  /** An ask that turned into a plan/change-set. */
  from?: string;
  // review / create / adapt:
  summary?: string;
  evidence?: CoachEvidence | null;
  changes?: CoachChange[];
  notes?: string[];
  // toolplan (ADR 0026 S5b): the planned openGym writes waiting for the
  // same decision door; Resolve executes the accepted ones.
  toolCalls?: CoachProposedTool[];
  // create:
  bundle?: CoachPlanBundle | null;
  // debrief:
  score?: number | null;
  highlights?: string[];
  watch?: string[];
  nextTime?: string[];
  workout?: CoachWorkoutMeta | null;
  // ask:
  answer?: string;
  actions?: CoachAction[];
  // adapt:
  focus?: CoachAdaptFocus | null;
  activeId?: string;
  /** The proposal an ask/adapt question was asked beside (pending.js
   *  waitingProposal); comes back once it is read. */
  prev?: CoachProposal | null;
  /** Computed server-side on read, never stored. */
  planMoved?: boolean;
}

export interface CoachEvidence {
  from: string | null;
  to: string | null;
  sessions: number | null;
}

export interface CoachChangeTarget {
  routineId?: string;
  exId?: string;
  weekday?: number;
  programmeId?: string;
}

/** One proposed change. Review changes carry Target/Before/After;
 *  adapt changes carry the flat fields. `status` is computed on read:
 *  "proposed" or "stale" (the plan moved under it). */
export interface CoachChange {
  id: string;
  type: string;
  target: CoachChangeTarget;
  before?: unknown;
  after?: unknown;
  why?: string;
  routineName?: string;
  status?: string;
  // adapt-kind flat fields:
  entry?: number;
  exId?: string;
  name?: string;
  to?: string;
  toName?: string;
  sets?: number;
  reps?: number;
  sec?: number;
  weight?: number;
  pct?: number;
  place?: string;
  rest?: number;
}

export interface CoachAdaptFocus {
  entry: number;
  exId: string;
  name: unknown;
  reason: string;
}

/** One planned openGym tool call inside a toolplan proposal (the
 *  foundation's write intent, ADR 0026 S5b): what the card asks the
 *  person to confirm, and what the server executes on their yes.
 *  `status` is computed on read for change-shaped rows; planned tool
 *  calls carry none — the optional field keeps one useSelection pass
 *  serving both shapes. */
export interface CoachProposedTool {
  id: string;
  tool: string;
  args?: Record<string, unknown>;
  idempotencyKey?: string;
  description?: string;
  status?: string;
}

/** The rows a proposal's decision list renders: review/create/adapt
 *  rows are its changes; a toolplan's rows are its planned openGym tool
 *  calls (ADR 0026 S5b). One pass serves both shapes — they carry the
 *  same id/status decision fields. (Lives here, not in CoachPanel.tsx,
 *  so the decision-list logic is unit-tested — xhigh review of
 *  6cb016ed, finding 4.) */
export function selectionRows(pending: CoachProposal): Array<{ id: string; status?: string }> {
  return pending.kind === 'toolplan' ? pending.toolCalls ?? [] : pending.changes ?? [];
}

export interface CoachActionItem {
  id: string;
  sets: number;
  mode: string;
  reps?: number;
  sec?: number;
  weight?: number;
}

/** One thing the coach may do from the chat (ask-actions.js). None of
 *  them writes anything: each becomes a preview the person confirms. */
export interface CoachAction {
  type: string;
  name?: string;
  routineId?: string;
  exId?: string;
  to?: string;
  libraryId?: string;
  text?: string;
  why?: string;
  bp?: string;
  mode?: string;
  day?: number;
  sets?: number;
  reps?: number;
  sec?: number;
  items?: CoachActionItem[];
  title?: string;
}

export interface CoachPlanBundle {
  opengym_plan: number;
  name: string;
  summary: string;
  basedOn: string;
  week: Record<string, string>;
  routines: CoachBundleRoutine[];
  customEx: CoachBundleCustomEx[];
}

export interface CoachBundleRoutine {
  id: string;
  name: string;
  emoji: string;
  prog?: string;
  why?: string;
  ex: Array<Record<string, unknown>>;
}

export interface CoachBundleCustomEx {
  id: string;
  n: string;
  bp: string;
  desc?: string;
  eq?: string;
  primaries?: string[];
  secondaries?: string[];
  mv?: number;
  aliases?: string[];
}

export interface CoachWorkoutMeta {
  id?: string;
  name?: string;
  date?: string;
  [key: string]: unknown;
}

// ---------- the status/decision shapes (service.go, http.go) ----------

export interface CoachRunningJob {
  id: string;
  kind: string;
  state: string;
  trigger?: string;
  startedAt: number;
}

export interface CoachLastOutcome {
  id: string;
  kind: string;
  outcome: string;
  errorClass?: string;
  message?: string;
  reading?: string;
  trigger?: string;
  at: number;
}

/** What the client polls (StatusResponse). */
export interface CoachStatus {
  running: CoachRunningJob | null;
  pending: CoachProposal | null;
  last: CoachLastOutcome | null;
  etaHint: number | null;
  maxMessageLen: number;
}

/** The disclosure route's answer: who the coach talks to, what it reads.
 *  `configured` false means the instance has no provider wired: the routes
 *  answer honestly (503 on enqueue) and the panel says so instead of
 *  pretending. */
export interface CoachAccount {
  provider: string;
  model: string;
  host: string;
  categories: string[];
  version: number;
  configured: boolean;
}

export interface CoachResolveBody {
  id?: string;
  accepted?: string[];
  rejected?: string[];
  dismissed?: boolean;
  /** Moves a created plan's week into the document — the card's
   *  "add to my week" switch. Only meaningful for kind create. */
  schedule?: boolean;
}

export interface CoachResolveResult {
  ok: boolean;
  applied: number;
  rejected: number;
}

// ---------- the client ----------

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await authedFetch(path, {
    ...init,
    headers: {
      ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
      ...(init?.headers as Record<string, string> | undefined),
    },
  });
  if (!res.ok) {
    let code = 'internal_error';
    let message = `Request failed (${res.status})`;
    try {
      const body = (await res.json()) as { code?: string; message?: string };
      code = body.code ?? code;
      message = body.message ?? message;
    } catch {
      // Generic fallback only.
    }
    throw new ApiError(res.status, code, message);
  }
  return (await res.json()) as T;
}

export function getCoachStatus(signal?: AbortSignal) {
  return request<CoachStatus>('/api/v1/coach/status', { signal });
}

export function getCoachProposal(signal?: AbortSignal) {
  return request<{ proposal: CoachProposal | null }>('/api/v1/coach/proposal', { signal });
}

export function getCoachAccount(signal?: AbortSignal) {
  return request<CoachAccount>('/api/v1/coach/account', { signal });
}

function post<T>(path: string, body: unknown) {
  return request<T>(path, { method: 'POST', body: JSON.stringify(body) });
}

/** The enqueue answer: 202 + the job id. The refusals arrive as
 *  ApiError codes (off/busy/cap/consent/invalid) — see jobErrorText. */
export interface CoachEnqueueAnswer {
  job: { id: string };
}

export function requestPlan(body: { intake?: Record<string, unknown> | null; refine?: string }) {
  return post<CoachEnqueueAnswer>('/api/v1/coach/plan', body);
}

export function requestReview(note?: string) {
  return post<CoachEnqueueAnswer>('/api/v1/coach/review', { note: note ?? '' });
}

export function requestDebrief(workoutId?: string | null) {
  return post<CoachEnqueueAnswer>('/api/v1/coach/debrief', { workoutId: workoutId ?? null });
}

/** A question in the chat. The session running here goes along when
 *  there is one — the server never holds it. */
export function requestAsk(text: string, today?: Record<string, unknown> | null) {
  return post<CoachEnqueueAnswer>('/api/v1/coach/ask', { text, today: today ?? null });
}

export interface CoachAdaptBody {
  today: Record<string, unknown>;
  entry: number;
  reason?: string;
  text?: string;
  activeId?: string | null;
}

export function requestAdapt(body: CoachAdaptBody) {
  return post<CoachEnqueueAnswer>('/api/v1/coach/adapt', {
    today: body.today,
    entry: body.entry,
    reason: body.reason ?? 'other',
    text: body.text ?? '',
    activeId: body.activeId ?? null,
  });
}

export function resolveCoachPending(body: CoachResolveBody) {
  return post<CoachResolveResult>('/api/v1/coach/pending/resolve', body);
}

export function undoCoach() {
  return post<{ ok: boolean; reverted: boolean }>('/api/v1/coach/undo', {});
}

// ---------- the pure card helpers ----------

/** The failure lines (JOB_ERRORS in coach-api.js), in our voice: what
 *  the class means for the lifter and whether trying again helps. */
export const JOB_ERROR_LINES: Record<string, string> = {
  off: 'The Coach isn’t set up on this instance.',
  busy: 'The Coach is already thinking about your training.',
  cap: 'The Coach is taking a rest day. Try again tomorrow.',
  consent: 'The Coach needs your go-ahead first.',
  timeout: 'The Coach took too long and gave up.',
  auth: 'The Coach couldn’t sign in to its provider. The instance owner needs to check its setup.',
  missing: 'The Coach isn’t installed properly on this instance.',
  provider: 'The Coach couldn’t run. The instance owner needs to check its setup.',
  quota: 'The Coach hit its AI provider’s limit. Try again later, or the instance owner needs to check the plan or key.',
  schema: 'The Coach’s AI provider rejected the request format. The instance owner needs to try another model.',
  outage: 'The Coach’s AI provider is having an outage. Try again in a little while.',
  unreachable: 'The Coach couldn’t reach its AI provider. The instance owner needs to check the endpoint and the network.',
  cutoff: 'The connection to the AI provider dropped while the Coach was thinking. Try again, ideally on Wi-Fi.',
  unusable: 'The Coach answered with something the app couldn’t use.',
  restart: 'The server restarted while the Coach was thinking.',
  nostate: 'The Coach couldn’t read your training data.',
  noworkout: 'There’s no workout to look at yet. Log one first.',
  internal: 'Something went wrong on the server.',
};

/** The line the person sees for a failed job; an unknown class falls
 *  back to the server's own message, then to the internal line. */
export function jobErrorText(errorClass: string | undefined | null, serverMessage?: string): string {
  const own = errorClass ? JOB_ERROR_LINES[errorClass] : undefined;
  return own ?? (serverMessage && serverMessage.trim() ? serverMessage.trim() : JOB_ERROR_LINES.internal);
}

export const WEEKDAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'] as const;

/** The weekday name for a 0–6 day number (0 is Sunday, the document's
 *  week basis); '' for anything else. */
export function weekdayName(day: number | undefined | null): string {
  if (day === undefined || day === null || !Number.isInteger(day) || day < 0 || day > 6) return '';
  return WEEKDAY_NAMES[day];
}

/** One line describing a change, for the card's list. Two vocabularies
 *  meet here: the review/plan change types (apply.go's switch — they
 *  carry Target/Before/After) and the adapt change types (validate.go's
 *  AdaptTypes — flat fields). `exName` resolves an exercise id to its
 *  catalogue name when the caller has one. Unknown types render as
 *  their own name: honest, never a wrong guess. */
export function changeLine(c: CoachChange, exName?: (id: string) => string | undefined): string {
  const subject = c.routineName
    || (c.target?.routineId ? `routine ${c.target.routineId}` : '')
    || (c.exId ? (exName?.(c.exId) ?? c.exId) : '')
    || (c.name ? String(c.name) : '');
  const at = subject ? ` on ${subject}` : '';
  const num = (v: unknown): string => {
    if (typeof v === 'number') return String(v);
    if (typeof v === 'string' && v.trim()) return v.trim();
    return '';
  };
  /** The exercise id an After object carries (add/swap-exercise's target). */
  const afterId = (): string => {
    const a = c.after;
    return a && typeof a === 'object' && typeof (a as { id?: unknown }).id === 'string'
      ? (a as { id: string }).id
      : '';
  };
  const exOfAfter = afterId();
  switch (c.type) {
    case 'sets': return `Change to ${num(c.after ?? c.sets) || '?'} sets${at}`;
    case 'reps': return `Change to ${num(c.after ?? c.reps) || '?'} reps${at}`;
    case 'repsMin': return `Change to at least ${num(c.after) || '?'} reps${at}`;
    case 'repsMax': return `Change to at most ${num(c.after) || '?'} reps${at}`;
    case 'sec': return `Change to ${num(c.after ?? c.sec) || '?'}s per set${at}`;
    case 'inc': return `Increase by ${num(c.after) || '?'}${at}`;
    case 'weight': return `Change to ${num(c.after ?? c.weight) || '?'} load${at}`;
    case 'pct': return `Change to ${num(c.after ?? c.pct) || '?'}% of target${at}`;
    case 'rest': return `Change rest to ${num(c.after ?? c.rest) || '?'}s${at}`;
    case 'move': return `Move${c.place ? ` ${c.place}` : ''}${at}`;
    case 'swap': return `Swap${at} for ${c.toName || (c.to ? (exName?.(c.to) ?? c.to) : '?')}`;
    case 'swap-exercise': {
      const inName = c.toName || (exOfAfter ? (exName?.(exOfAfter) ?? exOfAfter) : '') || (c.to ? (exName?.(c.to) ?? c.to) : '');
      return `Swap in ${inName || '?'}${at}`;
    }
    case 'add': return `Add ${c.toName || (c.to ? (exName?.(c.to) ?? c.to) : 'an exercise')}${at}`;
    case 'add-exercise': return `Add ${c.toName || (exOfAfter ? (exName?.(exOfAfter) ?? exOfAfter) : 'an exercise')}${at}`;
    case 'add-routine': return `Add a routine${at}`;
    case 'remove-exercise': {
      const id = c.target?.exId;
      return `Remove ${id ? (exName?.(id) ?? id) : 'the exercise'}${at}`;
    }
    case 'remove-routine': return `Remove the routine${at}`;
    case 'rename-routine': return `Rename to ${num(c.after) || '?'}${at}`;
    case 'skip': return `Skip${at}`;
    case 'reorder': return `Reorder${c.place ? ` ${c.place}` : ''}${at}`;
    case 'superset': return `Superset${at}`;
    default: return `${c.type}${at}`;
  }
}

/** The short verb each openGym write tool earns on the card — the
 *  fallback when a planned call carries no description (older records,
 *  or a tool named without its label). Mirrors the foundation's
 *  openGymWriteVerbs (internal/ai/toolplan.go). */
export const TOOL_VERBS: Record<string, string> = {
  log_workout: 'Log a workout',
  create_routine: 'Create a routine',
  update_routine: 'Update a routine',
  delete_routine: 'Delete a routine',
  create_exercise: 'Add an exercise',
  log_bodyweight: 'Log a weigh-in',
};

/** One line describing a planned tool call (S5b): the description the
 *  foundation attached, else the verb table, else the tool's own name —
 *  honest, never a wrong guess (the changeLine rule). */
export function toolLine(t: CoachProposedTool): string {
  const desc = t.description?.trim();
  if (desc) return desc;
  return TOOL_VERBS[t.tool] ?? t.tool;
}

/** A created plan's week as ordered rows (weekday number → routine
 *  name), for the card's schedule preview. */
export function bundleWeekRows(
  bundle: CoachPlanBundle | null | undefined,
  routineName: (id: string) => string | undefined,
): Array<{ weekday: number; day: string; routineId: string; name: string }> {
  const week = bundle?.week ?? {};
  return Object.keys(week)
    .map((k) => Number(k))
    .filter((n) => Number.isInteger(n) && n >= 0 && n <= 6)
    .sort((a, b) => a - b)
    .map((n) => {
      const routineId = week[String(n)];
      return {
        weekday: n,
        day: weekdayName(n),
        routineId,
        name: routineName(routineId) || routineId || '—',
      };
    });
}

/** The card's headline for a pending proposal, per kind. */
export function proposalHeadline(p: CoachProposal | null | undefined): string {
  if (!p) return '';
  switch (p.kind) {
    case 'review': return p.trigger === 'scheduled' ? 'Scheduled review — the Coach has suggestions' : 'Review — the Coach has suggestions';
    case 'create': return p.bundle?.name ? `New plan: ${p.bundle.name}` : 'New plan from the Coach';
    case 'debrief': return p.workout?.name ? `Debrief: ${p.workout.name}` : 'Workout debrief';
    case 'ask': return p.from ? `The Coach’s answer${p.from ? ` to “${p.from}”` : ''}` : 'The Coach’s answer';
    case 'adapt': return 'Mid-workout adjustments';
    case 'toolplan': return 'Waiting for your confirmation';
    default: return 'The Coach’s proposal';
  }
}

/** The action card's title and subtitle (CoachActions.jsx `look`):
 *  null when the type has no card of its own — routine/schedule/swap/
 *  target actions arrive as changes on the review/plan card instead. */
export function actionLook(
  a: CoachAction,
  routines?: Array<{ id: string; name: string }>,
): { title: string; sub?: string } | null {
  switch (a.type) {
    case 'workout':
      return { title: `Start “${a.name ?? 'this workout'}” now`, sub: `${a.items?.length ?? 0} exercise${(a.items?.length ?? 0) === 1 ? '' : 's'}` };
    case 'start': {
      const r = routines?.find((x) => x.id === a.routineId);
      return { title: `Start “${r?.name ?? 'this routine'}” now` };
    }
    case 'note':
      return { title: 'Remember this', sub: a.text };
    case 'exercise':
      return { title: `Add “${a.name ?? 'an exercise'}” to your exercises` };
    case 'show':
      return { title: a.exId ? `How ${a.exId} is done` : 'How it’s done' };
    case 'import':
      return { title: `Add “${a.title ?? 'this plan'}” to my plan`, sub: 'From the routines library' };
    default:
      return null;
  }
}
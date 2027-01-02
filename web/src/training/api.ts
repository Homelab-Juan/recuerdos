import { ApiError, authedFetch } from '../auth/client';
import { docWorkouts, rowOf, type DocState, type DocWorkoutRow } from './doc';

export interface TrainingStatus {
  connected: boolean;
  connection?: {
    region: string;
    device_type: number;
    state: string;
    sync_state: string;
    remember_credentials: boolean;
    last_sync_at?: string | null;
  } | null;
  last_sync_at?: string | null;
  sync_state: string;
  requires_action?: string;
  credentials_saved: boolean;
  credential_storage: boolean;
  session_count: number;
  covered_windows: number;
  plan_count: number;
  last_fetched: number;
  last_imported: number;
  last_updated: number;
  last_failed: number;
  last_skipped: number;
}

export interface TrainingSet {
  position: number;
  target_reps?: number | null;
  reps?: number | null;
  weight?: number | null;
  weight_reported?: string | null;
  weight_unit?: string | null;
  weight_unit_status?: string;
  seconds?: number | null;
  completion_method?: number | null;
  rest_secs?: number | null;
  provider_reported?: Record<string, unknown>;
}

export interface TrainingExercise {
  id: string;
  position: number;
  external_group_id: string;
  name: string;
  muscle: string;
  provider_reported?: Record<string, unknown>;
  sets: TrainingSet[];
}

export interface LibraryExercise {
  id: number;
  name: string;
  muscle: string;
  tab: string;
}

export interface TrainingAnnotation {
  id: string;
  body: string;
  created_at: string;
}

export interface Workout {
  id: string;
  external_id: string;
  session_type: number;
  kind: string;
  title: string;
  workout_type: string;
  start_ts: number;
  end_ts: number;
  start_time?: string | null;
  end_time?: string | null;
  duration_secs: number;
  calories: number;
  volume: string;
  local_date?: string | null;
  detail_state: string;
  exercises?: TrainingExercise[];
  annotations?: TrainingAnnotation[];
}

export interface PlanSet {
  reps: number;
  weight: number;
  mode?: number | null;
  rest?: number | null;
  seconds?: number;
}

export interface PlanExercise {
  id: string;
  title: string;
  objective?: string;
  sets: PlanSet[];
}

export interface TrainingPlan {
  id: string;
  name: string;
  exercises: PlanExercise[];
  revision: number;
  published_revision?: number | null;
  published_template_code?: string | null;
  published_at?: string | null;
  publish_state?: string;
  created_at: string;
  updated_at: string;
}

export interface TrainingPlanVersion {
  revision: number;
  name: string;
  exercises: PlanExercise[];
  source: 'user' | 'ai';
  created_at: string;
}

export interface TrainingPreference {
  id: string;
  kind: 'avoid_exercise' | 'equipment' | 'note';
  subject: string;
  value: string;
  created_at: string;
}

export interface SyncResult {
  imported: number;
  updated: number;
  replayed: number;
  details: number;
  skipped: number;
  covered_from: string;
  covered_to: string;
  last_sync_at: string;
  status: string;
}

export interface PublishPreview {
  payload: unknown;
  plan_id: string;
  revision: number;
  date?: string;
}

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
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

export function getTrainingStatus(signal?: AbortSignal) {
  return request<TrainingStatus>('/api/v1/training/status', { signal });
}

// The "Current" feed (the Workouts page's Current card): what the machine
// recorded recently, and the templates this account reserved on its calendar.
export interface CurrentSession {
  training_id: number;
  title: string;
  date: string | null;
  duration_secs: number;
  calories: number;
  volume: number;
  type: string;
  kind: 'program' | 'course' | 'free' | '';
}

export interface CurrentReserve {
  plan_id: string;
  plan_name: string;
  template_code: string;
  scheduled_date: string;
  state: string;
  revision: number;
}

export interface CurrentFeed {
  as_of: string;
  days: number;
  sessions: CurrentSession[];
  reserved: CurrentReserve[];
}

export function getCurrent(days = 7, signal?: AbortSignal) {
  return request<CurrentFeed>(`/api/v1/training/current?days=${days}`, { signal });
}
export function connectSpeediance(
  email: string,
  password: string,
  region: 'Global' | 'EU',
  deviceType: number,
  remember = false,
) {
  return request<TrainingStatus['connection']>('/api/v1/training/connect', {
    method: 'POST', body: JSON.stringify({ email, password, region, device_type: deviceType, remember }),
  });
}
export function disconnectSpeediance() {
  return request<{ disconnected: boolean }>('/api/v1/training/connection', { method: 'DELETE' });
}
export function syncTraining(days = 7) {
  return request<SyncResult>('/api/v1/training/sync', { method: 'POST', body: JSON.stringify({ days }) });
}
export function listWorkouts(limit = 50, signal?: AbortSignal) {
  return request<Workout[]>(`/api/v1/training/workouts?limit=${limit}`, { signal });
}
export function listExerciseLibrary(signal?: AbortSignal) {
  return request<LibraryExercise[]>('/api/v1/training/library', { signal });
}
export function getWorkout(id: string, signal?: AbortSignal) {
  return request<Workout>(`/api/v1/training/workouts/${encodeURIComponent(id)}`, { signal });
}
export function annotateWorkout(id: string, body: string) {
  return request<TrainingAnnotation>(`/api/v1/training/workouts/${encodeURIComponent(id)}/annotations`, {
    method: 'POST', body: JSON.stringify({ body }),
  });
}
export function listPlans(signal?: AbortSignal) {
  return request<TrainingPlan[]>('/api/v1/training/plans', { signal });
}
export function listPlanVersions(id: string, signal?: AbortSignal) {
  return request<TrainingPlanVersion[]>(`/api/v1/training/plans/${encodeURIComponent(id)}/versions`, { signal });
}
export function createPlan(plan: Pick<TrainingPlan, 'name' | 'exercises'>) {
  return request<TrainingPlan>('/api/v1/training/plans', { method: 'POST', body: JSON.stringify(plan) });
}
export function updatePlan(id: string, plan: Pick<TrainingPlan, 'name' | 'exercises'> & { revision: number }) {
  return request<TrainingPlan>(`/api/v1/training/plans/${encodeURIComponent(id)}`, { method: 'PUT', body: JSON.stringify(plan) });
}
export function deletePlan(id: string, revision: number) {
  return request<{ deleted: boolean }>(`/api/v1/training/plans/${encodeURIComponent(id)}`, { method: 'DELETE', body: JSON.stringify({ revision }) });
}
export function previewPlan(id: string, date = '') {
  return request<PublishPreview>(`/api/v1/training/plans/${encodeURIComponent(id)}/preview`, {
    method: 'POST', body: JSON.stringify({ date }),
  });
}
export function publishPlan(id: string, date = '', expectedRevision: number) {
  return request<{ template_code: string; scheduled_date?: string | null; revision: number }>(
    `/api/v1/training/plans/${encodeURIComponent(id)}/publish`,
    { method: 'POST', body: JSON.stringify({ date, expected_revision: expectedRevision, authorize: true }) },
  );
}
export function listPreferences(signal?: AbortSignal) {
  return request<TrainingPreference[]>('/api/v1/training/preferences', { signal });
}
export function setPreference(pref: Pick<TrainingPreference, 'kind' | 'subject' | 'value'>) {
  return request<TrainingPreference>('/api/v1/training/preferences', { method: 'POST', body: JSON.stringify(pref) });
}

export interface OpenGymFeedReport {
  pushed: number;
  replaced: number;
  preserved: number;
  unchanged: boolean;
  revBefore: number;
  revAfter: number;
  attempts: number;
}
// ADR 0025 E2a: the manual trigger for the openGym inbound feed (the M13
// pattern — a button, not a cron). Pushes the house's weight into the
// embedded training plane's chart.
export function feedOpenGymWeight(signal?: AbortSignal) {
  return request<OpenGymFeedReport>('/api/v1/integrations/opengym/feed', { method: 'POST', signal });
}

// ADR 0026 S2/S3 — the engine document: the openGym state document verbatim,
// owned by Recuerdos' engine. rev is the write currency; a 409 carries the
// current rev + state for merge-and-retry.
export interface TrainingDocState {
  state: Record<string, unknown> | null;
  rev: number;
}

export function getTrainingDoc(signal?: AbortSignal) {
  return request<TrainingDocState>('/api/v1/trainingdoc/state', { signal });
}

export function putTrainingDoc(state: Record<string, unknown>, baseRev: number) {
  return request<{ rev: number; unchanged: boolean }>('/api/v1/trainingdoc/state', {
    method: 'PUT',
    body: JSON.stringify({ state, baseRev }),
  });
}

/** The document's workouts, flattened to list rows (the collection queryFn). */
export async function listDocWorkouts(): Promise<DocWorkoutRow[]> {
  const doc = await getTrainingDoc();
  return docWorkouts(doc.state as DocState | null).map(rowOf);
}

export function readableTrainingError(error: unknown): string {
  if (error instanceof ApiError && error.code === 'reconnect_required') {
    return 'Your Speediance session expired. Reconnect the account to resume synchronization.';
  }
  if (error instanceof ApiError && error.code === 'credential_storage_unavailable') {
    return 'Encrypted credential storage is not configured on the server. Connect without remembering credentials.';
  }
  if (error instanceof ApiError && error.code === 'upstream_failed') {
    return 'Speediance could not provide a complete response. This sync was not marked complete; retry later.';
  }
  if (error instanceof ApiError && error.code === 'reservation_failed') {
    return 'The Speediance template was created, but calendar reservation failed. The published template is recorded in Recuerdos; do not retry create blindly.';
  }
  return error instanceof Error ? error.message : 'Training request failed.';
}

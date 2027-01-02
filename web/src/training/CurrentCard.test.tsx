/**
 * CurrentCard.test.tsx — the Current card at its fetch boundary. The repo's
 * suite pattern is hermetic rendering (ExerciseRow.test.tsx), but this card
 * is async — its honest states arrive through effects — so the suite drives
 * the REAL component in happy-dom with React's act and mocks the module
 * boundaries the card crosses: ./api (status + current feed + document) and
 * the lazy openGym load (dayPlan). The week-grid computation itself is also
 * pinned pure over a stubbed doc + lib, and the moved grid's DOM (the seven
 * day cards, the grape "edited" badge, "Rest or free day") with it.
 */
// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MantineProvider } from '@mantine/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../auth/client';
import {
  computeCurrentWeek,
  reserveStateColor,
  sessionKindColor,
  CurrentCard,
} from './CurrentCard';
import { getCurrent, getTrainingDoc, getTrainingStatus, type CurrentFeed, type TrainingStatus } from './api';
import { localISO } from './doc';
import { dayPlan } from '../vendor/opengym/load';

vi.mock('./api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./api')>()),
  getTrainingStatus: vi.fn(),
  getCurrent: vi.fn(),
  getTrainingDoc: vi.fn(),
}));
vi.mock('../vendor/opengym/load', () => ({ dayPlan: vi.fn() }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const statusOf = (over: Partial<TrainingStatus> = {}): TrainingStatus => ({
  connected: true,
  connection: null,
  last_sync_at: null,
  sync_state: 'idle',
  credentials_saved: false,
  credential_storage: true,
  session_count: 0,
  covered_windows: 0,
  plan_count: 0,
  last_fetched: 0,
  last_imported: 0,
  last_updated: 0,
  last_failed: 0,
  last_skipped: 0,
  ...over,
});

const feedOf = (over: Partial<CurrentFeed> = {}): CurrentFeed => ({
  as_of: '2026-12-31T12:00:00Z',
  days: 7,
  sessions: [],
  reserved: [],
  ...over,
});

/** A day-plan stub: the two functions computeCurrentWeek calls. */
const stubDayPlan = (over: {
  effectiveRoutineIds?: (...args: never[]) => string[];
  dayOverridden?: (...args: never[]) => boolean;
} = {}): Awaited<ReturnType<typeof dayPlan>> => ({
  effectiveRoutineIds: over.effectiveRoutineIds ?? (() => []),
  dayOverridden: over.dayOverridden ?? (() => false),
} as Awaited<ReturnType<typeof dayPlan>>);

const onExpired = vi.fn();
let container: HTMLDivElement;
let root: Root | null = null;

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(getTrainingStatus).mockResolvedValue(statusOf());
  vi.mocked(getCurrent).mockResolvedValue(feedOf());
  vi.mocked(getTrainingDoc).mockResolvedValue({ state: { routines: [] }, rev: 1 });
  vi.mocked(dayPlan).mockResolvedValue(stubDayPlan());
  container = document.createElement('div');
  document.body.appendChild(container);
});

afterEach(() => {
  root?.unmount();
  root = null;
  container.remove();
});

/** Mount the card and let its mount effect settle. */
async function renderCard() {
  root = createRoot(container);
  await act(async () => {
    root?.render(<MantineProvider><CurrentCard onSessionExpired={onExpired} /></MantineProvider>);
  });
  return container;
}

const byTestId = (id: string) => container.querySelector(`[data-testid="${id}"]`);

describe('CurrentCard — honest states', () => {
  it('shows a dimmed loading line while the feed loads', async () => {
    let release: ((s: TrainingStatus) => void) | null = null;
    vi.mocked(getTrainingStatus).mockImplementationOnce(
      () => new Promise<TrainingStatus>((resolve) => { release = resolve; }),
    );
    root = createRoot(container);
    await act(async () => {
      root?.render(<MantineProvider><CurrentCard onSessionExpired={onExpired} /></MantineProvider>);
    });
    expect(container.textContent).toContain('Loading current…');
    await act(async () => { release?.(statusOf()); });
    expect(container.textContent).not.toContain('Loading current…');
  });

  it('asks to connect when the account is not connected', async () => {
    vi.mocked(getTrainingStatus).mockResolvedValue(statusOf({ connected: false }));
    await renderCard();
    expect(byTestId('training-current-not-connected')?.textContent)
      .toContain('Connect your Speediance account to see current sessions.');
    const link = container.querySelector('a[href="/training/settings"]');
    expect(link?.textContent).toBe('Connect account');
    // The feed is not asked of a disconnected account.
    expect(getCurrent).not.toHaveBeenCalled();
  });

  it('maps a 409 not_connected to the connect state', async () => {
    vi.mocked(getCurrent).mockRejectedValue(new ApiError(409, 'not_connected', 'no Speediance connection'));
    await renderCard();
    expect(byTestId('training-current-not-connected')?.textContent)
      .toContain('Connect your Speediance account to see current sessions.');
  });

  it('shows the reconnect alert when Speediance auth expired', async () => {
    vi.mocked(getCurrent).mockRejectedValue(new ApiError(401, 'reconnect_required', 'token expired'));
    await renderCard();
    expect(byTestId('training-current-reconnect')?.textContent)
      .toContain('Speediance authentication expired. Reconnect to resume synchronization.');
    expect(container.querySelector('a[href="/training/settings"]')?.textContent).toBe('Connect account');
  });

  it('hands an expired Recuerdos session to onSessionExpired', async () => {
    vi.mocked(getCurrent).mockRejectedValue(new ApiError(401, 'unauthenticated', 'session expired'));
    await renderCard();
    expect(onExpired).toHaveBeenCalledWith(expect.stringContaining('log in again'));
  });

  it('shows any other failure in the card\'s own alert', async () => {
    vi.mocked(getCurrent).mockRejectedValue(new ApiError(500, 'internal_error', 'the machine did not answer'));
    await renderCard();
    expect(byTestId('training-current-error')?.textContent).toBe('the machine did not answer');
  });

  it('Refresh re-runs the feed only', async () => {
    await renderCard();
    expect(getCurrent).toHaveBeenCalledTimes(1);
    const button = byTestId('training-current-refresh');
    expect(button).not.toBeNull();
    await act(async () => { (button as HTMLButtonElement).click(); });
    expect(getCurrent).toHaveBeenCalledTimes(2);
    expect(getTrainingStatus).toHaveBeenCalledTimes(1);
  });
});

describe('CurrentCard — the ready card', () => {
  it('labels the card and its three sections', async () => {
    await renderCard();
    expect(byTestId('training-current')).not.toBeNull();
    expect(byTestId('training-current-sessions')?.textContent).toContain('Recent from Speediance');
    expect(byTestId('training-current-week')?.textContent)
      .toContain("The engine document's week; openGym computes each day's routines.");
    expect(byTestId('training-current-reserved')?.textContent)
      .toContain('Templates this account published with a calendar date.');
  });

  it('paints each session with its facts and kind badge', async () => {
    vi.mocked(getCurrent).mockResolvedValue(feedOf({
      sessions: [
        { training_id: 1, title: 'Pull day', date: '2026-12-31', duration_secs: 2100, calories: 200, volume: 516.4, type: 'Program', kind: 'program' },
        { training_id: 2, title: 'Course ride', date: null, duration_secs: 90, calories: 0, volume: 0, type: 'Course', kind: 'course' },
      ],
    }));
    await renderCard();
    const sessions = byTestId('training-current-sessions');
    expect(sessions?.textContent).toContain('as of');
    expect(sessions?.textContent).toContain('last 7 days');
    expect(sessions?.textContent).toContain('Pull day');
    expect(sessions?.textContent).toContain('2026-12-31');
    expect(sessions?.textContent).toContain('35 min');
    expect(sessions?.textContent).toContain('200 kcal');
    expect(sessions?.textContent).toContain('516');
    expect(sessions?.textContent).toContain('program');
    expect(sessions?.textContent).toContain('Course ride');
    // A null date stays a dash, not a fake day; a zero volume stays a dash.
    expect(sessions?.textContent).toContain('—');
  });

  it('paints each reserved template with its state badge', async () => {
    vi.mocked(getCurrent).mockResolvedValue(feedOf({
      reserved: [
        { plan_id: 'p1', plan_name: 'Leg day', template_code: '1212345', scheduled_date: '2027-01-02', state: 'published', revision: 1 },
        { plan_id: 'p2', plan_name: 'Old plan', template_code: '7654321', scheduled_date: '2027-01-05', state: 'unknown', revision: 2 },
      ],
    }));
    await renderCard();
    const reserved = byTestId('training-current-reserved');
    expect(reserved?.textContent).toContain('2027-01-02');
    expect(reserved?.textContent).toContain('Leg day');
    expect(reserved?.textContent).toContain('template 1212345');
    expect(reserved?.textContent).toContain('published');
    expect(reserved?.textContent).toContain('unknown');
  });

  it('keeps the honest empty texts for an empty feed', async () => {
    await renderCard();
    expect(byTestId('training-current-sessions')?.textContent)
      .toContain('Nothing recorded in the last 7 days.');
    expect(byTestId('training-current-reserved')?.textContent)
      .toContain('No templates reserved yet — publish a plan with a date.');
  });

  it('computes the week grid from the document and paints the seven days', async () => {
    const todayIso = localISO();
    vi.mocked(getTrainingDoc).mockResolvedValue({
      state: { routines: [{ id: 'r1', name: 'Push day', ex: [] }] },
      rev: 1,
    });
    vi.mocked(dayPlan).mockResolvedValue(stubDayPlan({
      effectiveRoutineIds: (_lib: unknown, iso: string) => (iso === todayIso ? ['r1'] : []),
      dayOverridden: (_lib: unknown, iso: string) => iso === todayIso,
    }));
    await renderCard();
    const grid = byTestId('doc-week');
    expect(grid).not.toBeNull();
    expect((grid as HTMLElement).children).toHaveLength(7);
    expect(grid?.textContent).toContain('Push day');
    expect(grid?.textContent).toContain('edited');
    expect(grid?.textContent).toContain('Rest or free day');
    expect(grid?.textContent).toContain(todayIso.slice(5));
  });

  it('keeps the feed when only the document week fails', async () => {
    vi.mocked(dayPlan).mockRejectedValue(new Error('the chunk is missing'));
    await renderCard();
    expect(byTestId('training-current-sessions')).not.toBeNull();
    expect(byTestId('training-current-week')?.textContent).toContain('the chunk is missing');
  });
});

describe('computeCurrentWeek — the moved week computation', () => {
  const dp = stubDayPlan({
    effectiveRoutineIds: () => ['r1', 'ghost'],
    dayOverridden: () => true,
  });

  it('resolves routine names and falls back to raw ids', () => {
    const week = computeCurrentWeek({ routines: [{ id: 'r1', name: 'Push day' }] }, dp);
    expect(week).toHaveLength(7);
    expect(week[0].routines).toEqual(['Push day', 'ghost']);
    expect(week[0].overridden).toBe(true);
  });

  it('walks seven consecutive local days from today', () => {
    const week = computeCurrentWeek(null, dp);
    expect(week).toHaveLength(7);
    expect(week[0].iso).toBe(localISO());
    for (let i = 1; i < 7; i += 1) {
      expect(week[i].iso > week[i - 1].iso).toBe(true);
    }
  });
});

describe('CurrentCard — badge colour decisions', () => {
  it('colours the session kind: program blue, course teal, free/empty gray', () => {
    expect(sessionKindColor('program')).toBe('blue');
    expect(sessionKindColor('course')).toBe('teal');
    expect(sessionKindColor('free')).toBe('gray');
    expect(sessionKindColor('')).toBe('gray');
  });

  it('colours the reserve state: published green, unknown yellow, else gray', () => {
    expect(reserveStateColor('published')).toBe('green');
    expect(reserveStateColor('unknown')).toBe('yellow');
    expect(reserveStateColor('something_else')).toBe('gray');
  });
});
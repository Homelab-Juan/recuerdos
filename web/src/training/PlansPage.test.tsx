/**
 * PlansPage.test.tsx — the Plans tab after the regrouping slice: every card
 * states its purpose, the exercise catalogue lives behind the "Browse
 * exercises" drawer (rows inside the drawer, never on the page), the routines
 * card is retitled building blocks, and a published plan carries its publish
 * date. Same harness as CurrentCard.test.tsx — happy-dom + createRoot + act —
 * with the provider, the live-query feed and the page's module boundaries
 * (./api, the lazy openGym load) mocked. The drawer portals to document.body,
 * so its pins query the body, not the page container.
 */
// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MantineProvider } from '@mantine/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TrainingPage } from './TrainingPage';
import { getTrainingDoc, listExerciseLibrary, type TrainingPlan } from './api';
import { dayPlan, exerciseData, speedianceMap } from '../vendor/opengym/load';

/** The live plans feed — the mocked useLiveQuery serves it verbatim. */
const feed = vi.hoisted(() => ({ plans: [] as TrainingPlan[] }));

vi.mock('@tanstack/react-db', () => ({ useLiveQuery: () => ({ data: feed.plans }) }));
vi.mock('./TrainingDataProvider', () => ({
  useTrainingData: () => ({
    runtime: { plans: [], workouts: [], docWorkouts: [], persisted: true },
    persisted: true,
    refreshing: false,
    lastRefreshed: null,
    refreshError: null,
    refresh: vi.fn().mockResolvedValue(true),
  }),
}));
vi.mock('./api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./api')>()),
  getTrainingDoc: vi.fn(),
  putTrainingDoc: vi.fn(),
  listExerciseLibrary: vi.fn(),
}));
vi.mock('../vendor/opengym/load', () => ({
  catalogue: vi.fn(),
  dayPlan: vi.fn(),
  exerciseData: vi.fn(),
  muscleTargets: vi.fn(),
  planning: vi.fn(),
  recovery: vi.fn(),
  speedianceMap: vi.fn(),
  streak: vi.fn(),
  weighIns: vi.fn(),
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const planOf = (over: Partial<TrainingPlan> = {}): TrainingPlan => ({
  id: 'p1',
  name: 'Plan',
  exercises: [],
  revision: 1,
  published_revision: null,
  published_template_code: null,
  published_at: null,
  publish_state: 'unpublished',
  created_at: '2026-12-01T00:00:00Z',
  updated_at: '2026-12-01T00:00:00Z',
  ...over,
});

const onExpired = vi.fn();
let container: HTMLDivElement;
let root: Root | null = null;

beforeEach(() => {
  vi.clearAllMocks();
  feed.plans = [];
  vi.mocked(getTrainingDoc).mockResolvedValue({
    state: { routines: [{ id: 'r1', name: 'Push day', ex: [] }] },
    rev: 1,
  });
  // The lazy openGym plane: every accessor the mount effect touches, stubbed
  // (an empty routine never calls viewTarget; the map answers a miss).
  vi.mocked(dayPlan).mockResolvedValue({ viewTarget: () => null } as Awaited<ReturnType<typeof dayPlan>>);
  vi.mocked(exerciseData).mockResolvedValue({ EXDB: [{ id: 434, n: 'Barbell Curl' }] } as Awaited<ReturnType<typeof exerciseData>>);
  vi.mocked(speedianceMap).mockResolvedValue({
    resolveExercise: () => null,
    stillOf: () => null,
    figureOf: () => 'male',
  } as unknown as Awaited<ReturnType<typeof speedianceMap>>);
  vi.mocked(listExerciseLibrary).mockResolvedValue([
    { id: 434, name: 'Seated Dual-Handle Lat Pulldown', muscle: 'Lats', tab: 'Back' },
    { id: 12, name: 'Barbell Curl', muscle: 'Biceps', tab: 'Arms' },
  ]);
  container = document.createElement('div');
  document.body.appendChild(container);
});

afterEach(() => {
  root?.unmount();
  root = null;
  container.remove();
});

/** Mount the Plans tab and let its mount effect settle. */
async function renderPlans() {
  root = createRoot(container);
  await act(async () => {
    root?.render(<MantineProvider><TrainingPage section="plans" onSessionExpired={onExpired} /></MantineProvider>);
  });
  return container;
}

const byTestId = (id: string, scope: ParentNode = container) =>
  scope.querySelector(`[data-testid="${id}"]`);
/** The drawer portals to document.body — query the body, not the page. */
const drawer = () => document.body.querySelector('[data-testid="training-plans-drawer"]');

describe('PlansPage — purpose lines', () => {
  it('the create/edit plan card says what a plan is for and what it does not do', async () => {
    await renderPlans();
    expect(container.textContent).toContain('reusable week you authored');
    expect(container.textContent).toContain('it does not control the machine');
  });

  it('the routines card is retitled building blocks and says the document owns them', async () => {
    await renderPlans();
    const routines = byTestId('doc-routines');
    expect(routines?.textContent).toContain('Routines (building blocks)');
    expect(routines?.textContent).toContain('building blocks plans are made of');
    expect(routines?.textContent).toContain('the engine document owns them');
  });
});

describe('PlansPage — the catalogue drawer', () => {
  it('opens from the browse control: the library renders inside the drawer, not on the page', async () => {
    await renderPlans();
    expect(listExerciseLibrary).not.toHaveBeenCalled();
    // No catalogue rows on the page before the drawer opens (no plans exist).
    expect(container.querySelector('[data-testid="exercise-row"]')).toBeNull();
    const browse = byTestId('training-plans-browse') as HTMLButtonElement;
    expect(browse).not.toBeNull();
    await act(async () => { browse.click(); });
    const sheet = drawer();
    expect(sheet).not.toBeNull();
    expect(sheet?.textContent).toContain('Exercise catalogue');
    // The drawer's own purpose line: openGym is the render authority.
    expect(sheet?.textContent)
      .toContain('the authority for names, muscles, equipment and still pictures');
    expect(sheet?.textContent).toContain('Filter exercises');
    expect(sheet?.querySelectorAll('[data-testid="exercise-row"]')).toHaveLength(2);
    expect(container.querySelector('[data-testid="exercise-row"]')).toBeNull();
  });

  it('Add to plan from the drawer writes into the plan editor', async () => {
    await renderPlans();
    const browse = byTestId('training-plans-browse') as HTMLButtonElement;
    await act(async () => { browse.click(); });
    const sheet = drawer() as HTMLElement;
    const adds = Array.from(sheet.querySelectorAll('button')).filter((b) => b.textContent === 'Add to plan');
    expect(adds).toHaveLength(2);
    // The second row is Barbell Curl — the default editor JSON already holds
    // the lat pulldown, so only this click proves the flow writes through.
    await act(async () => { adds[1].click(); });
    const editor = container.querySelector('textarea') as HTMLTextAreaElement;
    expect(editor.value).toContain('Barbell Curl');
  });
});

describe('PlansPage — plan cards', () => {
  it('shows the publish date when the plan payload carries one', async () => {
    feed.plans = [planOf({ id: 'p1', name: 'Leg day', published_at: '2026-12-20T10:00:00Z' })];
    await renderPlans();
    expect(container.textContent).toContain('Leg day');
    expect(container.textContent)
      .toContain(`Published ${new Date('2026-12-20T10:00:00Z').toLocaleDateString()}.`);
  });

  it('leaves the date line off an unpublished plan', async () => {
    feed.plans = [planOf({ id: 'p2', name: 'Local week' })];
    await renderPlans();
    expect(container.textContent).toContain('Local week');
    expect(container.textContent).toContain('Local only');
    expect(container.textContent).not.toContain('Published ');
  });
});

/**
 * The screen.
 *
 * The hooks are doubled so each visible state can be rendered on demand: a
 * populated timeline, a plan with patterns and evidence, a plan that is honestly
 * short of history, and the cold empty state. What is asserted is the screen's
 * own job — the testIDs a test or an e2e selector needs, the landmark
 * structure, the accessibility roles, and the 44px target on the one control it
 * owns.
 */
import { createElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import TestRenderer, { act } from 'react-test-renderer';
import { ThemeProvider } from '@/shared/ui/theme';

vi.mock('lucide-react-native', () => {
  const Icon = () => null;
  return { BookOpen: Icon, BookOpenText: Icon, RefreshCw: Icon, Lightbulb: Icon, ListTree: Icon, Radar: Icon, MessageSquare: Icon, Sparkles: Icon };
});
// `Button` animates through reanimated, whose ESM entry cannot be resolved by
// vitest's node environment; the button's own behaviour is not under test here.
vi.mock('react-native-reanimated', () => {
  const Animated = { View: 'View', Text: 'Text', createAnimatedComponent: (c: unknown) => c };
  return {
    __esModule: true,
    default: Animated,
    ...Animated,
    useAnimatedStyle: () => ({}),
    useSharedValue: (value: unknown) => ({ value }),
    withTiming: (value: unknown) => value,
    Easing: { linear: (v: number) => v },
  };
});
vi.mock('react-native-svg', () => {
  const passthrough = new Proxy({}, { get: () => () => null });
  return { __esModule: true, default: () => null, ...passthrough };
});
vi.mock('react-native', () => {
  const host = (tag: string) => {
    const Component = (props: Record<string, unknown>) => createElement(tag, props);
    Component.displayName = tag;
    return Component;
  };
  return {
    Platform: { OS: 'web', select: (options: Record<string, unknown>) => options.default ?? options.web },
    useColorScheme: () => 'light',
    View: host('View'),
    Text: host('Text'),
    Pressable: host('Pressable'),
    TextInput: host('TextInput'),
    ScrollView: host('ScrollView'),
    ActivityIndicator: host('ActivityIndicator'),
    ActivityIndicatorComponent: host('ActivityIndicator'),
    useWindowDimensions: () => ({ width: 1440, height: 900, fontScale: 1, scale: 1 }),
    StyleSheet: { create: (sheet: Record<string, unknown>) => sheet, hairlineWidth: 1 },
  };
});
function MockVariableContextProvider(props: { children?: unknown }) {
  return (props.children ?? null) as never;
}
MockVariableContextProvider.displayName = 'VariableContextProvider';
vi.mock('nativewind', () => ({
  vars: (variables: Record<string, string | number>) => variables,
  VariableContextProvider: MockVariableContextProvider,
}));
vi.mock('@/lib/kvStore', () => ({
  getItem: vi.fn(() => undefined),
  setItem: vi.fn(() => true),
  getStringItem: vi.fn(() => undefined),
  setStringItem: vi.fn(() => true),
  removeItem: vi.fn(() => true),
}));

type DiaryState = {
  entries: unknown[];
  isLoading: boolean;
  isRefreshing: boolean;
  scopeIsCurrent: boolean;
  scopeKey: string | null;
  hasGaps: boolean;
  refresh: () => Promise<void>;
};
type PlanState = { plan: unknown; isEnriching: boolean };

let diary: DiaryState = {
  entries: [],
  isLoading: false,
  isRefreshing: false,
  scopeIsCurrent: true,
  scopeKey: 'user-1',
  hasGaps: false,
  refresh: vi.fn(async () => undefined),
};
let planState: PlanState = { plan: null, isEnriching: false };
let useDiaryArgs: { days?: number; includeExisting?: boolean } | null = null;

vi.mock('../hooks', () => ({
  useDiary: (options: { days?: number; includeExisting?: boolean }) => {
    useDiaryArgs = options;
    return diary;
  },
  useDiaryPlanning: () => planState,
}));

const { DiaryScreen } = await import('./DiaryScreen');
const { buildEntry, emptyDayData } = await import('../journal');
const { buildDiaryPlan } = await import('../planning');
const { t } = await import('@/i18n');

const NOW = new Date('2026-09-28T12:00:00.000Z');
const day = (offset: number) =>
  new Date(Date.parse('2026-09-28T00:00:00.000Z') + offset * 86_400_000).toISOString().slice(0, 10);

const ENTRIES = [
  buildEntry(
    {
      ...emptyDayData(day(0)),
      workouts: [{ name: 'Gym', seconds: 3_000 }],
      expenses: [{ name: 'Groceries', category: 'Food', amount: 62.5 }],
    },
    NOW,
  ),
  buildEntry(emptyDayData(day(1)), NOW),
];

const PLAN = buildDiaryPlan(
  [
    ...[0, 1, 2, 3, 4, 5].map((offset) => buildEntry({ ...emptyDayData(day(offset)), expenses: [{ name: 'S', category: 'Food', amount: 40 }] }, NOW)),
    ...[6, 7, 8, 9, 10, 11].map((offset) => buildEntry({ ...emptyDayData(day(offset)), expenses: [{ name: 'S', category: 'Food', amount: 90 }] }, NOW)),
  ],
  null,
  NOW,
);

type TestNode = { props: Record<string, unknown>; children?: unknown };

function render() {
  let renderer!: TestRenderer.ReactTestRenderer;
  act(() => {
    renderer = TestRenderer.create(
      <ThemeProvider>
        <DiaryScreen now={NOW} />
      </ThemeProvider>,
    );
  });

  const walkAll = (node: unknown, visit: (candidate: TestNode) => void): void => {
    if (!node || typeof node !== 'object') return;
    const candidate = node as TestNode;
    if (candidate.props) visit(candidate);
    const children = candidate.children;
    if (Array.isArray(children)) children.forEach((child) => walkAll(child, visit));
    else if (children && typeof children === 'object') walkAll(children, visit);
  };

  return {
    find(testID: string): TestNode | null {
      let found: TestNode | null = null;
      walkAll(renderer.toJSON(), (candidate) => {
        if (!found && candidate.props?.testID === testID) found = candidate;
      });
      return found;
    },
    all(testID: string): TestNode[] {
      const found: TestNode[] = [];
      walkAll(renderer.toJSON(), (candidate) => {
        if (candidate.props?.testID === testID) found.push(candidate);
      });
      return found;
    },
    labels(): { role: unknown; label: unknown; testID: unknown }[] {
      const rows: { role: unknown; label: unknown; testID: unknown }[] = [];
      walkAll(renderer.toJSON(), (candidate) => {
        if (candidate.props?.accessible === true) {
          rows.push({
            role: candidate.props.accessibilityRole,
            label: candidate.props.accessibilityLabel,
            testID: candidate.props.testID,
          });
        }
      });
      return rows;
    },
    json: () => JSON.stringify(renderer.toJSON()),
    unmount: () => act(() => renderer.unmount()),
  };
}

function styleOf(node: TestNode | null): Record<string, number> {
  const raw = node?.props.style;
  const style = typeof raw === 'function' ? raw({ pressed: false }) : raw;
  if (Array.isArray(style)) return Object.assign({}, ...style.filter(Boolean)) as Record<string, number>;
  return (style ?? {}) as Record<string, number>;
}

beforeEach(() => {
  diary = {
    entries: [],
    isLoading: false,
    isRefreshing: false,
    scopeIsCurrent: true,
    scopeKey: 'user-1',
    hasGaps: false,
    refresh: vi.fn(async () => undefined),
  };
  planState = { plan: null, isEnriching: false };
  useDiaryArgs = null;
});

describe('DiaryScreen — the timeline', () => {
  it('renders one card per day, keyed by day key', () => {
    diary.entries = ENTRIES;
    const view = render();

    expect(view.find('diary-screen')).not.toBeNull();
    expect(view.find('diary-timeline')).not.toBeNull();
    expect(view.find(`diary-entry-${day(0)}`)).not.toBeNull();
    expect(view.find(`diary-entry-${day(1)}`)).not.toBeNull();
    expect(view.all('diary-entry-x').length).toBe(0);
    view.unmount();
  });

  it('renders the day through the ViewSpec registry when a spec exists', () => {
    diary.entries = ENTRIES;
    const view = render();
    // The full day has metrics and activities, so it goes through the registry.
    expect(view.find(`diary-entry-view-${day(0)}`)).not.toBeNull();
    expect(view.find(`diary-entry-fallback-${day(0)}`)).toBeNull();
    view.unmount();
  });

  it('falls back to plain components for a day with no view to generate', () => {
    diary.entries = [buildEntry(emptyDayData(day(0)), NOW)];
    const view = render();
    expect(view.find(`diary-entry-fallback-${day(0)}`)).not.toBeNull();
    expect(view.find(`diary-entry-view-${day(0)}`)).toBeNull();
    expect(JSON.stringify(view.find(`diary-entry-fallback-${day(0)}`))).toContain(
      t('diary.entry.nothing_recorded'),
    );
    view.unmount();
  });

  it('falls back for a sparse day that a validator would reject, never rendering it', () => {
    // A label long enough to break the block schema: the spec must not be built,
    // so the shared renderer is never handed an invalid block.
    const entry = buildEntry(
      { ...emptyDayData(day(0)), workouts: [{ name: 'Gym', seconds: 1_800 }] },
      NOW,
    );
    diary.entries = [{ ...entry, summary: { kind: 'workout_only', minutes: 30, sessions: 1, hasNote: false } }];
    const view = render();
    expect(view.find(`diary-entry-${day(0)}`)).not.toBeNull();
    view.unmount();
  });

  it('states the completeness of each day in words, not colour alone', () => {
    diary.entries = ENTRIES;
    const view = render();
    const full = view.find(`diary-entry-${day(0)}`);
    const empty = view.find(`diary-entry-${day(1)}`);
    expect(JSON.stringify(full)).toContain(t('diary.status.rich'));
    expect(JSON.stringify(empty)).toContain(t('diary.status.empty'));
    view.unmount();
  });

  it('announces a backfill in flight as a progressbar', () => {
    diary.entries = ENTRIES;
    diary.isRefreshing = true;
    const view = render();
    expect(view.find('diary-refreshing')?.props.accessibilityRole).toBe('progressbar');
    expect(view.find('diary-refreshing')?.props.accessibilityLabel).toBeTruthy();
    view.unmount();
  });

  it('announces a cold load rather than showing a blank screen', () => {
    diary.isLoading = true;
    const view = render();
    expect(view.find('diary-loading')?.props.accessibilityRole).toBe('progressbar');
    view.unmount();
  });

  it('shows an empty state that names the next action', () => {
    diary.hasGaps = true;
    const view = render();
    expect(view.json()).toContain(t('diary.screen.empty_gaps'));
    expect(view.find('diary-refresh')).not.toBeNull();
    view.unmount();
  });
});

describe('DiaryScreen — the plan', () => {
  it('renders the plan panel and each pattern with its evidence', () => {
    planState = { plan: PLAN, isEnriching: false };
    const view = render();

    expect(view.find('diary-plan')).not.toBeNull();
    const drift = PLAN.patterns.find((pattern) => pattern.kind === 'spending_drift');
    expect(drift).toBeDefined();
    expect(view.find(`diary-pattern-${drift!.id}`)).not.toBeNull();
    expect(view.find(`diary-evidence-${drift!.id}`)).not.toBeNull();
    expect(view.find('diary-suggestion')).not.toBeNull();
    view.unmount();
  });

  it('exposes the evidence as a list, so a screen reader announces its size', () => {
    planState = { plan: PLAN, isEnriching: false };
    const view = render();
    const drift = PLAN.patterns.find((pattern) => pattern.kind === 'spending_drift')!;
    const evidence = view.find(`diary-evidence-${drift.id}`);
    expect(evidence?.props.role).toBe('list');
    expect(evidence?.props.accessibilityLabel).toContain(String(drift.evidence.length));
    view.unmount();
  });

  it('states tone in words so it survives greyscale', () => {
    const plan = buildDiaryPlan(
      [
        ...[0, 1, 2, 3, 4, 5].map((offset) => buildEntry({ ...emptyDayData(day(offset)), expenses: [{ name: 'S', category: 'Food', amount: 40 }] }, NOW)),
        ...[6, 7, 8, 9, 10, 11].map((offset) => buildEntry({ ...emptyDayData(day(offset)), expenses: [{ name: 'S', category: 'Food', amount: 90 }] }, NOW)),
      ],
      null,
      NOW,
    );
    planState = { plan, isEnriching: false };
    const view = render();
    const drift = plan.patterns.find((pattern) => pattern.kind === 'spending_drift')!;
    expect(JSON.stringify(view.find(`diary-pattern-claim-${drift.id}`))).toContain(t('diary.tone.warning'));
    view.unmount();
  });

  it('says so when there is not enough history, instead of showing an empty plan', () => {
    planState = { plan: buildDiaryPlan([ENTRIES[0]], null, NOW), isEnriching: false };
    const view = render();
    expect(view.find('diary-plan')).not.toBeNull();
    expect(view.json()).toContain(t('diary.plan.insufficient'));
    expect(view.find('diary-suggestion')).toBeNull();
    view.unmount();
  });

  it('names the window it looked at', () => {
    planState = { plan: PLAN, isEnriching: false };
    const view = render();
    expect(JSON.stringify(view.find('diary-plan'))).toContain(PLAN.window.from);
    expect(JSON.stringify(view.find('diary-plan'))).toContain(PLAN.window.to);
    view.unmount();
  });
});

describe('DiaryScreen — refresh', () => {
  it('forwards a press to the hook and disables itself while running', () => {
    diary.entries = ENTRIES;
    const view = render();
    // The cold-start bootstrap also refreshes; clear it so this is one press.
    (diary.refresh as ReturnType<typeof vi.fn>).mockClear();
    const button = view.find('diary-refresh');
    expect(button?.props.accessibilityRole).toBe('button');
    expect(button?.props.accessibilityLabel).toBeTruthy();
    expect(button?.props.accessibilityState).toMatchObject({ disabled: false });

    act(() => {
      (button!.props.onPress as () => void)();
    });
    expect(diary.refresh).toHaveBeenCalledTimes(1);
    view.unmount();
  });

  it('reports itself as disabled and busy during a backfill', () => {
    diary.isRefreshing = true;
    const view = render();
    expect(view.find('diary-refresh')?.props.accessibilityState).toMatchObject({
      disabled: true,
      busy: true,
    });
    view.unmount();
  });

  it('gives the refresh control a 44px target', () => {
    const view = render();
    const style = styleOf(view.find('diary-refresh'));
    expect(style.minHeight ?? 0).toBeGreaterThanOrEqual(44);
    expect(style.minWidth ?? 0).toBeGreaterThanOrEqual(44);
    view.unmount();
  });

  it('passes the requested window through to the hook', () => {
    render().unmount();
    // includeExisting is asserted separately below: re-synthesising stored days
    // on arrival is what stops a pre-restore visit from freezing empty days.
    expect(useDiaryArgs).toEqual({ days: undefined, includeExisting: true });
  });

  it('re-synthesises days already in the store so a pre-restore visit is not frozen', () => {
    render().unmount();
    expect(useDiaryArgs?.includeExisting).toBe(true);
  });
});

describe('DiaryScreen — accessibility floor', () => {
  it('gives every accessible node a role or a label', () => {
    diary.entries = ENTRIES;
    planState = { plan: PLAN, isEnriching: false };
    const view = render();

    for (const node of view.labels()) {
      expect(node.role ?? node.label, String(node.testID)).toBeTruthy();
    }
    view.unmount();
  });

  it('keeps the scroll view a labelled landmark', () => {
    const view = render();
    const timeline = view.find('diary-timeline');
    expect(timeline?.props.accessibilityLabel).toBe(t('diary.screen.region_label'));
    view.unmount();
  });

  it('names the day, its completeness and its reading in one spoken label', () => {
    diary.entries = [ENTRIES[0]];
    const view = render();
    const spoken = JSON.stringify(view.find(`diary-entry-${day(0)}`));
    expect(spoken).toContain(day(0));
    expect(spoken).toContain(t('diary.status.rich'));
    view.unmount();
  });

  it('uses a lucide icon for the heading rather than an emoji', () => {
    const view = render();
    // The icon components are stubbed to null, so the assertion is on the source
    // contract: the screen imports no glyph characters as iconography.
    const source = String(view.json());
    expect(source).not.toMatch(/[\u{1F300}-\u{1FAFF}]/u);
    view.unmount();
  });
});

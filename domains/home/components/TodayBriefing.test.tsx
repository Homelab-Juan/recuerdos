import { createElement } from 'react';
import { describe, expect, it, vi } from 'vitest';
import TestRenderer, { act, create } from 'react-test-renderer';
import { ThemeProvider } from '@/shared/ui/theme';
import { buildBriefing, localizeRow, type BriefingInput } from '../briefing';
import { TodayBriefing } from './TodayBriefing';
import type { HomeBriefingRow } from '../hooks/useHomeData';

/**
 * The real `react-native` (Flow source) cannot be parsed by the test env's
 * vite SSR transform, `nativewind`'s dist is not loadable either, and
 * `lucide-react-native`'s CJS build reaches into react-native internals that
 * the module mock does not cover — all three are mocked the way
 * `shared/ui/theme/ThemeProvider.test.tsx` does it. The component only needs
 * `Platform.OS`, a renderable `View`, and the icon it draws.
 */
vi.mock('lucide-react-native', () => {
  const Icon = () => null;
  return { ChevronRight: Icon, Sparkles: Icon, SendHorizontal: Icon, Eraser: Icon };
});

vi.mock('react-native', () => {
  // Host stubs so `toJSON()` still exposes the props (testID, accessibility*)
  // the assertions read.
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
    // Style-only values: the assertions cover structure and a11y props, not layout.
    StyleSheet: { create: (sheet: Record<string, unknown>) => sheet, hairlineWidth: 1 },
  };
});

function MockVariableContextProvider(props: { value?: Record<string, unknown>; children?: React.ReactNode }) {
  return props.children ?? null;
}
MockVariableContextProvider.displayName = 'VariableContextProvider';

vi.mock('nativewind', () => ({
  vars: (variables: Record<string, string | number>) =>
    Object.fromEntries(
      Object.entries(variables).map(([key, value]) => [key.startsWith('--') ? key : `--${key}`, String(value)]),
    ),
  VariableContextProvider: MockVariableContextProvider,
}));

function baseInput(overrides: Partial<BriefingInput> = {}): BriefingInput {
  return {
    todayKey: '2026-09-28',
    hasFinanceData: true,
    formatCurrency: (value) => `${value.toFixed(2)} €`,
    formatNumber: (value) => String(Math.round(value)),
    routine: { resolved: true, name: 'Push', done: false },
    steps: { tracked: true, value: 4200, goal: 8000 },
    spendToday: { resolved: true, total: 31.4, count: 2 },
    recurringDue: [],
    loanAlerts: { overdue: 0, review: 0 },
    hasHealthTrackers: true,
    ...overrides,
  };
}

type TestNode = { props: Record<string, unknown> };

function collect(renderer: TestRenderer.ReactTestRenderer, testID: string): TestNode[] {
  const found: TestNode[] = [];
  const walk = (node: unknown) => {
    if (!node || typeof node !== 'object') return;
    const candidate = node as { props?: Record<string, unknown>; children?: unknown };
    if (candidate.props && candidate.props.testID === testID) found.push(candidate as TestNode);
    const children = candidate.children;
    if (Array.isArray(children)) children.forEach(walk);
    else if (children && typeof children === 'object') walk(children);
  };
  walk(renderer.toJSON());
  return found;
}

function renderBriefing(input: BriefingInput, isLoading = false) {
  const briefing = buildBriefing(input);
  const rows: HomeBriefingRow[] = briefing.rows.map((row) => ({ ...row, ...localizeRow(row) }));
  let renderer!: TestRenderer.ReactTestRenderer;
  act(() => {
    renderer = create(
      <ThemeProvider>
        <TodayBriefing
          briefing={briefing}
          rows={rows}
          dateLabel="28/09/2026"
          isLoading={isLoading}
          onOpen={() => undefined}
        />
      </ThemeProvider>,
    );
  });
  return {
    json: () => JSON.stringify(renderer.toJSON()),
    byTestID: (testID: string) => collect(renderer, testID),
    unmount: () => act(() => renderer.unmount()),
  };
}

describe('TodayBriefing', () => {
  it('renders the hero, the steps gauge and every briefing row', () => {
    const view = renderBriefing(baseInput());
    expect(view.byTestID('home-briefing')).toHaveLength(1);
    expect(view.byTestID('home-briefing-headline')).toHaveLength(1);
    expect(view.byTestID('home-briefing-steps')).toHaveLength(1);
    expect(view.byTestID('home-briefing-row-routine_pending')).toHaveLength(1);
    expect(view.byTestID('home-briefing-row-spend')).toHaveLength(1);
    view.unmount();
  });

  it('exposes the gauge as a labelled progressbar with a real value', () => {
    const view = renderBriefing(baseInput());
    const [gauge] = view.byTestID('home-briefing-steps');
    expect(gauge.props.accessibilityRole).toBe('progressbar');
    expect(typeof gauge.props.accessibilityLabel).toBe('string');
    expect(String(gauge.props.accessibilityLabel).length).toBeGreaterThan(0);
    expect(gauge.props.accessibilityValue).toEqual({ min: 0, max: 100, now: 53 });
    view.unmount();
  });

  it('names each row with both its label and its value', () => {
    const view = renderBriefing(baseInput());
    const [row] = view.byTestID('home-briefing-row-routine_pending');
    expect(row.props.accessibilityRole).toBe('button');
    expect(String(row.props.accessibilityLabel)).toContain('Push');
    expect(String(row.props.accessibilityLabel)).toContain(':');
    view.unmount();
  });

  it('shows the honest empty state — no rows, no gauge, no fake zero', () => {
    const view = renderBriefing(
      baseInput({
        hasFinanceData: false,
        routine: { resolved: true, name: null, done: false },
        steps: { tracked: false, value: 0, goal: null },
        spendToday: { resolved: false, total: 0, count: 0 },
        hasHealthTrackers: false,
      }),
    );
    expect(view.byTestID('home-briefing-empty-cta')).toHaveLength(1);
    expect(view.byTestID('home-briefing-steps')).toHaveLength(0);
    expect(view.byTestID('home-briefing-row-spend_none')).toHaveLength(0);
    expect(view.byTestID('home-briefing-row-routine_none')).toHaveLength(0);
    view.unmount();
  });

  it('omits the steps gauge when there is no goal to measure against', () => {
    const view = renderBriefing(baseInput({ steps: { tracked: true, value: 4200, goal: null } }));
    expect(view.byTestID('home-briefing-steps')).toHaveLength(0);
    expect(view.byTestID('home-briefing-row-steps')).toHaveLength(1);
    view.unmount();
  });

  it('renders a loading headline and no rows while the scope is stale', () => {
    const view = renderBriefing(baseInput(), true);
    expect(view.byTestID('home-briefing-headline')).toHaveLength(1);
    expect(view.json()).not.toContain('home-briefing-row-');
    view.unmount();
  });
});

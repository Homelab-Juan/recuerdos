import { createElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import TestRenderer, { act, create } from 'react-test-renderer';
import { ThemeProvider } from '@/shared/ui/theme';

/**
 * The contract between the assistant hook and its other caller.
 *
 * `AskBar` on the home screen is the second consumer of `useAssistant`, and it
 * destructures the hook and reads `ChatTurn`/`Conversation` by hand. This file
 * renders the *real* AskBar against the *real* hook — only SQLite, the auth
 * provider and the block registry are doubled — so a change to the returned shape
 * breaks here instead of on a screen nobody was looking at.
 *
 * The env constraints are the ones documented in `AskBar.test.tsx`: the real
 * `react-native` (Flow source) and `nativewind` dist cannot be loaded here.
 */
vi.mock('lucide-react-native', () => {
  const Icon = () => null;
  return { ChevronRight: Icon, Sparkles: Icon, SendHorizontal: Icon, Eraser: Icon };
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
    ActivityIndicator: host('ActivityIndicator'),
    ScrollView: host('ScrollView'),
    AccessibilityInfo: { isReduceMotionEnabled: async () => false },
    useWindowDimensions: () => ({ width: 1440, height: 900, fontScale: 1, scale: 1 }),
    StyleSheet: { create: (sheet: Record<string, unknown>) => sheet, hairlineWidth: 1 },
  };
});
function MockVariableContextProvider(props: { children?: unknown }) {
  return props.children ?? null;
}
MockVariableContextProvider.displayName = 'VariableContextProvider';
vi.mock('nativewind', () => ({
  vars: (variables: Record<string, string | number>) => variables,
  VariableContextProvider: MockVariableContextProvider,
}));

const pushMock = vi.fn();
vi.mock('expo-router', () => ({ useRouter: () => ({ push: pushMock }) }));

vi.mock('@/lib/auth', () => ({
  useAuthState: () => ({ userId: 'user-1' as never, isLoading: false, isAuthenticated: true, isSignedOut: false }),
}));

vi.mock('@/lib/kvStore', () => ({
  getItem: vi.fn(() => undefined),
  setItem: vi.fn(() => true),
  getStringItem: vi.fn(() => undefined),
  setStringItem: vi.fn(() => true),
  removeItem: vi.fn(() => true),
}));

vi.mock('@/lib/ai/v2/sql/execute', () => ({
  runAssistantQuery: vi.fn(async (sql: string) => ({
    ok: true,
    rows: [{ total: 320, count: 4 }],
    sql,
    truncated: false,
    durationMs: 1,
  })),
}));

vi.mock('@/lib/ai/v2/blocks/registry', () => ({
  ViewSpecRenderer: (props: { spec: unknown }) => createElement('ViewSpecRenderer', { spec: props.spec }),
  formatValue: (value: unknown) => String(value),
  describeSeries: () => '',
}));

const { AskBar } = await import('@/domains/home/components/AskBar');
const { listSupportedIntents } = await import('@/lib/ai/v2/planner/deterministic');

type TestNode = { props: Record<string, unknown>; children?: unknown };

function render() {
  let renderer!: TestRenderer.ReactTestRenderer;
  act(() => {
    renderer = create(
      <ThemeProvider>
        <AskBar />
      </ThemeProvider>,
    );
  });

  const find = (testID: string): TestNode | null => {
    const box: { node: TestNode | null } = { node: null };
    const walk = (node: unknown): void => {
      if (box.node || !node || typeof node !== 'object') return;
      const candidate = node as TestNode;
      if (candidate.props && candidate.props.testID === testID) {
        box.node = candidate;
        return;
      }
      const children = candidate.children;
      if (Array.isArray(children)) children.forEach(walk);
      else if (children && typeof children === 'object') walk(children);
    };
    walk(renderer.toJSON());
    return box.node;
  };

  return {
    find,
    json: () => JSON.stringify(renderer.toJSON()),
    unmount: () => act(() => renderer.unmount()),
  };
}

beforeEach(() => {
  pushMock.mockReset();
});

describe('useAssistant — the contract AskBar depends on', () => {
  it('drives AskBar end to end through the real hook', async () => {
    const view = render();
    const intents = listSupportedIntents();

    // The composer exists with the labels and roles AskBar.test.tsx asserts.
    expect(view.find('home-ask')).not.toBeNull();
    expect(view.find('home-ask-input')?.props.accessibilityLabel).toBeTruthy();

    act(() => {
      (view.find('home-ask-input')!.props.onChangeText as (text: string) => void)('How much did I spend this week?');
    });
    expect(view.find('home-ask-send')?.props.accessibilityState).toEqual({ disabled: false });

    // A suggestion chip routes the same question through the same hook.
    act(() => {
      (view.find(`home-ask-suggestion-${intents[0].kind}`)!.props.onPress as () => void)();
    });

    // The turn came back through the real pipeline: a view, its SQL, and a turn.
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(view.find('home-ask-answer')).not.toBeNull();
    expect(view.find('home-ask-view')).not.toBeNull();
    expect(view.find('home-ask-pending')).toBeNull();

    // The source badge AskBar renders still resolves through i18n.
    expect(view.json()).toContain('home-ask-answer-text');
    view.unmount();
  });

  it('shows the coach reply on the compact surface, because it mirrors `answer`', async () => {
    const view = render();
    act(() => {
      (view.find('home-ask-input')!.props.onChangeText as (text: string) => void)('I feel tired');
    });
    act(() => {
      (view.find('home-ask-send')!.props.onPress as () => void)();
    });
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    // AskBar renders `answer` and knows nothing about `reply`, so a coaching turn
    // has to reach the user through the field that predates the coach.
    const text = view.find('home-ask-answer-text')?.children;
    expect(Array.isArray(text) ? text[0] : text).toBeTruthy();
    expect(view.find('home-ask-view')).toBeNull();
    view.unmount();
  });

  it('clears the turn through the reset AskBar exposes', () => {
    const view = render();
    act(() => {
      (view.find('home-ask-input')!.props.onChangeText as (text: string) => void)('How much did I spend this week?');
    });
    act(() => {
      (view.find('home-ask-send')!.props.onPress as () => void)();
    });
    act(() => {
      (view.find('home-ask-reset')?.props.onPress as () => void)();
    });
    expect(view.find('home-ask-answer')).toBeNull();
    view.unmount();
  });
});

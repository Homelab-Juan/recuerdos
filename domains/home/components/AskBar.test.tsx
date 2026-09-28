import { createElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import TestRenderer, { act, create } from 'react-test-renderer';
import { ThemeProvider } from '@/shared/ui/theme';
import { listSupportedIntents } from '@/lib/ai/v2/planner/deterministic';
import { AskBar } from './AskBar';
import type { ChatTurn, Conversation } from '@/domains/ai/hooks/useAssistant';

/**
 * Same test-env constraints as `TodayBriefing.test.tsx`: the real
 * `react-native` (Flow source) and `nativewind` dist cannot be loaded, and
 * `lucide-react-native` / `react-native-svg` reach into react-native internals
 * the module mock does not cover. Everything below the component under test
 * (`useAssistant`, the view registry, the router) is mocked so the assertion
 * is about the *question path*, not about the assistant.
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

const askMock = vi.fn();
const resetMock = vi.fn();
let conversation: Conversation = { turns: [], busy: false, providerLabel: 'rules' };
vi.mock('@/domains/ai/hooks/useAssistant', () => ({
  useAssistant: () => ({ conversation, ask: askMock, reset: resetMock, busy: conversation.busy }),
}));

const viewSpecRendererMock = vi.fn();
vi.mock('@/lib/ai/v2/blocks/registry', () => ({
  ViewSpecRenderer: (props: { spec: unknown }) => {
    viewSpecRendererMock(props.spec);
    return createElement('ViewSpecRenderer', { spec: props.spec });
  },
}));

type TestNode = { props: Record<string, unknown>; children?: unknown };

function turn(overrides: Partial<ChatTurn> = {}): ChatTurn {
  return {
    id: 'turn-1',
    question: 'q',
    answer: '',
    status: 'idle',
    source: 'rules',
    refinements: [],
    ...overrides,
  };
}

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
  conversation = { turns: [], busy: false, providerLabel: 'rules' };
  askMock.mockReset();
  resetMock.mockReset();
  pushMock.mockReset();
  viewSpecRendererMock.mockReset();
});

describe('AskBar', () => {
  it('exposes a named composer and a named send control', () => {
    const view = render();
    expect(view.find('home-ask')).not.toBeNull();
    const input = view.find('home-ask-input');
    expect(input?.props.accessibilityLabel).toBeTruthy();
    const send = view.find('home-ask-send');
    expect(send?.props.accessibilityRole).toBe('button');
    expect(send?.props.accessibilityLabel).toBeTruthy();
    expect(send?.props.accessibilityState).toEqual({ disabled: true });
    view.unmount();
  });

  it('carries a typed question to the assistant hook, through the same path the chat screen uses', () => {
    const view = render();
    act(() => {
      (view.find('home-ask-input')!.props.onChangeText as (text: string) => void)('  How much did I spend this week?  ');
    });
    expect(view.find('home-ask-send')?.props.accessibilityState).toEqual({ disabled: false });
    act(() => {
      (view.find('home-ask-send')!.props.onPress as () => void)();
    });
    expect(askMock).toHaveBeenCalledWith('How much did I spend this week?');
    view.unmount();
  });

  it('renders suggestions straight from listSupportedIntents() so they stay truthful', () => {
    const intents = listSupportedIntents();
    const view = render();
    act(() => {
      (view.find(`home-ask-suggestion-${intents[0].kind}`)!.props.onPress as () => void)();
    });
    expect(askMock).toHaveBeenCalledWith(intents[0].example);
    view.unmount();
  });

  it('renders the answer, its view and the source badge once a turn resolves', () => {
    const spec = { id: 'view-1', title: 'Spending', blocks: [] };
    conversation = {
      turns: [turn({ answer: '120,00 € this week.', spec: spec as never, source: 'rules' })],
      busy: false,
      providerLabel: 'rules',
    };
    const view = render();
    expect(view.find('home-ask-answer')).not.toBeNull();
    expect(view.find('home-ask-answer-text')?.children).toEqual(['120,00 € this week.']);
    expect(view.find('home-ask-view')).not.toBeNull();
    expect(viewSpecRendererMock).toHaveBeenCalledWith(spec);
    expect(view.find('home-ask-pending')).toBeNull();
    view.unmount();
  });

  it('announces a turn in flight and does not silently swallow an error', () => {
    conversation = { turns: [turn({ status: 'querying' })], busy: true, providerLabel: 'rules' };
    const pending = render();
    const progress = pending.find('home-ask-pending');
    expect(progress?.props.accessibilityRole).toBe('progressbar');
    expect(progress?.props.accessibilityLabel).toBeTruthy();
    pending.unmount();

    conversation = {
      turns: [turn({ status: 'error', error: 'Sin coincidencia.' })],
      busy: false,
      providerLabel: 'rules',
    };
    const failed = render();
    expect(failed.find('home-ask-error')?.props.accessibilityRole).toBe('alert');
    failed.unmount();
  });

  it('hands the follow-up over to the full assistant and can clear the turn', () => {
    conversation = { turns: [turn({ answer: 'ok' })], busy: false, providerLabel: 'rules' };
    const view = render();
    act(() => {
      (view.find('home-ask-open-assistant')!.props.onPress as () => void)();
    });
    expect(pushMock).toHaveBeenCalledWith('/ai');
    act(() => {
      (view.find('home-ask-reset')!.props.onPress as () => void)();
    });
    expect(resetMock).toHaveBeenCalled();
    view.unmount();
  });

  it('refuses to submit an empty question', () => {
    const view = render();
    act(() => {
      (view.find('home-ask-send')!.props.onPress as () => void)();
    });
    expect(askMock).not.toHaveBeenCalled();
    view.unmount();
  });
});

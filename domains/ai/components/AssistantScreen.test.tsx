import { createElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import TestRenderer, { act, create } from 'react-test-renderer';
import { ThemeProvider } from '@/shared/ui/theme';

import type { ChatTurn, Conversation } from '../hooks/useAssistant';

/**
 * The chat surface.
 *
 * The hook is doubled so each of the three turn shapes can be rendered on demand
 * — a coach reply, a data answer and an error are the three things the screen has
 * to make visibly different, and they only differ at the rendering layer.
 *
 * `AccessibilityInfo.isReduceMotionEnabled` answers `true` here, which is both a
 * real configuration and the deterministic one: with reduced motion on, the
 * reply must appear whole on the first render, so a test never has to race a
 * timer to read the text.
 */
vi.mock('lucide-react-native', () => {
  const Icon = () => null;
  return {
    ChevronRight: Icon, Sparkles: Icon, SendHorizontal: Icon, Eraser: Icon,
    MessageCircle: Icon, Copy: Icon, Check: Icon, Wand: Icon, ChevronDown: Icon,
    ChevronUp: Icon, Database: Icon, Cpu: Icon, Cloud: Icon, ServerOff: Icon, ArrowRight: Icon,
    // The receipt attachment's own icons.
    Paperclip: Icon, Pencil: Icon, ScanLine: Icon, X: Icon,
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
    Image: host('Image'),
    ActivityIndicator: host('ActivityIndicator'),
    ScrollView: host('ScrollView'),
    KeyboardAvoidingView: host('KeyboardAvoidingView'),
    AccessibilityInfo: { isReduceMotionEnabled: vi.fn(async (_enabled?: boolean) => true) },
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
vi.mock('react-native-reanimated', () => {
  const passthrough = (component: unknown) => component;
  return {
    __esModule: true,
    default: { createAnimatedComponent: passthrough, View: 'View' },
    createAnimatedComponent: passthrough,
    useAnimatedStyle: () => ({}),
    useSharedValue: (value: unknown) => ({ value }),
    withTiming: (value: unknown) => value,
  };
});

const setStringAsyncMock = vi.fn(async (_text: string) => true);
vi.mock('expo-clipboard', () => ({ setStringAsync: (text: string) => setStringAsyncMock(text) }));

const pushMock = vi.fn();
vi.mock('expo-router', () => ({ useRouter: () => ({ push: pushMock }) }));

const askMock = vi.fn();
const refineMock = vi.fn();
const resetMock = vi.fn();
const confirmToolProposalMock = vi.fn();
const cancelToolProposalMock = vi.fn();
let conversation: Conversation = { turns: [], busy: false, providerLabel: 'rules' };

vi.mock('../hooks/useAssistant', () => ({
  useAssistant: () => ({
    conversation,
    ask: askMock,
    refine: refineMock,
    reset: resetMock,
    confirmToolProposal: confirmToolProposalMock,
    cancelToolProposal: cancelToolProposalMock,
    busy: conversation.busy,
    engine: { id: 'rules', kind: 'rules', label: 'On-device rules', scope: 'none', available: true },
  }),
}));

/**
 * The receipt flow is doubled here for the same reason the hook above is: this
 * file is about how the screen *renders* the three kinds of turn, and the flow's
 * own capture → extract → confirm → write behaviour is asserted in
 * `domains/ai/vision/*.test.ts`. Without this the screen test would pull the
 * repositories and the driver layer in through a composer control.
 */
const receiptConfirmMock = vi.fn(async () => undefined);
const receiptAttachMock = vi.fn(async () => undefined);
const receiptCancelMock = vi.fn();
vi.mock('../vision/useReceiptCapture', () => ({
  useReceiptCapture: () => ({
    state: { kind: 'idle' },
    availability: { kind: 'unavailable', engine: { kind: 'unavailable', id: 'unavailable', label: '' }, reasonKey: 'ai.receipt_no_api_key' },
    accountName: null,
    attach: receiptAttachMock,
    confirm: receiptConfirmMock,
    cancel: receiptCancelMock,
    dismiss: receiptCancelMock,
    beginEdit: vi.fn(),
    endEdit: vi.fn(),
    busy: false,
  }),
}));

vi.mock('@/lib/ai/v2/blocks/registry', () => ({
  ViewSpecRenderer: (props: { spec: unknown }) => createElement('ViewSpecRenderer', { spec: props.spec }),
  formatValue: (value: unknown) => String(value),
  describeSeries: () => '',
}));

const { AssistantScreen } = await import('./AssistantScreen');
const { t } = await import('@/i18n');

const SPEC = {
  id: 'spend',
  title: 'Spending this week',
  summary: '320,00 € this week.',
  blocks: [{ id: 'kpi', type: 'kpi', label: 'Total', value: 320, display: '320,00 €' }],
} as never;

const SQL = "SELECT SUM(ABS(amount)) AS total FROM finance_transactions WHERE user_id = 'user-1'";

function turn(overrides: Partial<ChatTurn> = {}): ChatTurn {
  return {
    id: 'turn-1',
    question: 'How much did I spend this week?',
    answer: '',
    status: 'idle',
    source: 'rules',
    refinements: [],
    ...overrides,
  };
}

function withTurns(turns: ChatTurn[]) {
  conversation = { turns, busy: false, providerLabel: 'rules' };
}

type TestNode = { props: Record<string, unknown>; children?: unknown };

function render() {
  let renderer!: TestRenderer.ReactTestRenderer;
  act(() => {
    renderer = create(
      <ThemeProvider>
        <AssistantScreen />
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

  const all = (testID: string): TestNode[] => {
    const found: TestNode[] = [];
    const walk = (node: unknown): void => {
      if (!node || typeof node !== 'object') return;
      const candidate = node as TestNode;
      if (candidate.props && candidate.props.testID === testID) found.push(candidate);
      const children = candidate.children;
      if (Array.isArray(children)) children.forEach(walk);
      else if (children && typeof children === 'object') walk(children);
    };
    walk(renderer.toJSON());
    return found;
  };

  return { find, all, json: () => JSON.stringify(renderer.toJSON()), unmount: () => act(() => renderer.unmount()) };
}

/**
 * Flattened style values for a node. `Pressable` takes a style callback, so the
 * prop has to be invoked with a pressed state before the target size is visible.
 */
function styleOf(node: TestNode | null): Record<string, number> {
  const raw = node?.props.style;
  const style = typeof raw === 'function' ? raw({ pressed: false }) : raw;
  if (Array.isArray(style)) return Object.assign({}, ...style.filter(Boolean)) as Record<string, number>;
  return (style ?? {}) as Record<string, number>;
}

beforeEach(() => {
  askMock.mockReset();
  refineMock.mockReset();
  resetMock.mockReset();
  confirmToolProposalMock.mockReset();
  cancelToolProposalMock.mockReset();
  setStringAsyncMock.mockClear();
  withTurns([]);
});

describe('AssistantScreen — three kinds of turn, three treatments', () => {
  it('renders a coach reply as prose with the profile folded in', () => {
    withTurns([
      turn({
        id: 'coach',
        kind: 'coaching',
        question: 'I feel tired',
        answer: 'You have been consistent.',
        reply: 'You have been consistent.',
        replyFacts: ['workoutsLast30Days'],
        engine: { kind: 'rules', id: 'rules', label: 'On-device rules' },
      }),
    ]);
    const view = render();

    expect(view.find('ai-reply-coach')).not.toBeNull();
    // Reduced motion is on, so the whole reply is on screen immediately.
    expect(JSON.stringify(view.find('ai-reply-text-coach')?.children)).toContain('You have been consistent');
    // The supporting facts are a detail line, not a second paragraph.
    expect(view.find('ai-reply-facts-coach')).not.toBeNull();
    // A coaching turn has no view, and no bare answer paragraph on top of the reply.
    expect(view.find('ai-view-coach')).toBeNull();
    expect(view.find('ai-answer-coach')).toBeNull();
    view.unmount();
  });

  it('renders a data answer as a sentence over its view', () => {
    withTurns([
      turn({
        id: 'data',
        kind: 'data',
        answer: '320,00 € this week.',
        spec: SPEC,
        sql: SQL,
        intent: 'spendTotal',
        engine: { kind: 'rules', id: 'rules', label: 'On-device rules' },
      }),
    ]);
    const view = render();

    expect(view.find('ai-answer-data')).not.toBeNull();
    expect(view.find('ai-view-data')).not.toBeNull();
    expect(view.find('ai-reply-data')).toBeNull();
    view.unmount();
  });

  it('renders a mixed turn as the reply, then the view', () => {
    withTurns([
      turn({
        id: 'mixed',
        kind: 'mixed',
        answer: '320,00 € by category.',
        reply: 'Taking that as a refinement.',
        spec: SPEC,
        sql: SQL,
        engine: { kind: 'rules', id: 'rules', label: 'On-device rules' },
      }),
    ]);
    const view = render();

    const json = view.json();
    expect(view.find('ai-reply-mixed')).not.toBeNull();
    expect(view.find('ai-view-mixed')).not.toBeNull();
    // The reply is the answer, so the bare answer paragraph is not repeated.
    expect(view.find('ai-answer-mixed')).toBeNull();
    expect(json.indexOf('ai-reply-mixed')).toBeLessThan(json.indexOf('ai-view-mixed'));
    view.unmount();
  });

  it('announces a failure as an alert and keeps the reply beside it', () => {
    withTurns([
      turn({
        id: 'boom',
        kind: 'mixed',
        status: 'error',
        error: 'Query failed.',
        reply: 'Taking that as a refinement.',
        engine: { kind: 'rules', id: 'rules', label: 'On-device rules' },
      }),
    ]);
    const view = render();

    expect(view.find('ai-error-boom')?.props.accessibilityRole).toBe('alert');
    expect(view.find('ai-reply-boom')).not.toBeNull();
    // No follow-up chips on a failed turn.
    expect(view.find('ai-followups-boom')).toBeNull();
    view.unmount();
  });

  it('shows a progress indicator while a turn is in flight', () => {
    withTurns([turn({ id: 'busy', status: 'querying' })]);
    const view = render();
    expect(view.find('ai-pending-busy')?.props.accessibilityRole).toBe('progressbar');
    expect(view.find('ai-pending-busy')?.props.accessibilityLabel).toBeTruthy();
    view.unmount();
  });
});

describe('AssistantScreen — the engine indicator', () => {
  it.each([
    ['rules', 'ai.engine_rules'],
    ['localModel', 'ai.engine_local_model'],
    ['cloud', 'ai.engine_cloud'],
    ['unavailable', 'ai.engine_unavailable'],
  ] as const)('names the %s engine that answered', (kind, labelKey) => {
    withTurns([
      turn({
        id: 'e',
        kind: 'data',
        answer: 'a',
        spec: SPEC,
        sql: SQL,
        engine: { kind, id: kind, label: t(labelKey) },
      }),
    ]);
    const view = render();
    // Localized from the engine's own kind, not from a provider's raw name.
    expect(JSON.stringify(view.find('ai-engine-e'))).toContain(t(labelKey));
    view.unmount();
  });

  it('spells out why an unavailable engine could not answer', () => {
    withTurns([
      turn({
        id: 'none',
        kind: 'data',
        answer: 'a',
        spec: SPEC,
        sql: SQL,
        engine: {
          kind: 'unavailable',
          id: 'unavailable',
          label: t('ai.engine_unavailable'),
          reason: t('ai.engine_no_model_answer'),
        },
      }),
    ]);
    const view = render();
    const spoken = String(view.find('ai-engine-none')?.props.accessibilityLabel);
    expect(spoken).toContain(t('ai.engine_no_model_answer'));
    view.unmount();
  });

  it('says so when the engine the user picked did not answer', () => {
    withTurns([
      turn({
        id: 'sub',
        kind: 'data',
        answer: 'a',
        spec: SPEC,
        sql: SQL,
        engine: { kind: 'rules', id: 'rules', label: 'On-device rules', substitutedFor: 'localModel' },
      }),
    ]);
    const view = render();
    expect(view.find('ai-engine-note-sub')).not.toBeNull();
    const spoken = String(view.find('ai-engine-sub')?.props.accessibilityLabel);
    expect(spoken).toContain(t('ai.engine_substituted_detail'));
    view.unmount();
  });

  it('gives the badge a spoken label, not just a colour', () => {
    withTurns([
      turn({ id: 'lbl', kind: 'data', answer: 'a', spec: SPEC, sql: SQL, engine: { kind: 'cloud', id: 'cloud:x', label: 'External endpoint' } }),
    ]);
    const view = render();
    const badge = view.find('ai-engine-lbl');
    expect(typeof badge?.props.accessibilityLabel).toBe('string');
    expect(badge?.props.accessibilityLabel).toBeTruthy();
    view.unmount();
  });
});

describe('AssistantScreen — turn affordances', () => {
  it('previews a write and waits for explicit confirmation or discard', () => {
    withTurns([turn({
      id: 'proposal',
      kind: 'data',
      answer: t('ai.tool_proposal_ready'),
      toolProposal: {
        name: 'addTransaction',
        kind: 'transaction',
        values: { amount: 5, categoryName: 'Food', type: 'expense', accountName: 'Cash', dayKey: '2026-09-28', description: 'Coffee' },
      },
    })]);
    const view = render();

    expect(view.find('ai-tool-proposal-proposal')).not.toBeNull();
    expect(view.find('ai-tool-confirm-proposal')?.props.accessibilityLabel).toBe(t('ai.tool_confirm'));
    expect(view.find('ai-tool-cancel-proposal')?.props.accessibilityLabel).toBe(t('ai.tool_cancel'));
    expect(confirmToolProposalMock).not.toHaveBeenCalled();
    expect(cancelToolProposalMock).not.toHaveBeenCalled();
    view.unmount();
  });

  it('copies the generated view as text', async () => {
    withTurns([
      turn({
        id: 'copy',
        kind: 'data',
        answer: 'a',
        spec: SPEC,
        sql: SQL,
        engine: { kind: 'rules', id: 'rules', label: 'On-device rules' },
      }),
    ]);
    const view = render();
    await act(async () => {
      (view.find('ai-copy-copy')!.props.onPress as () => void)();
    });

    expect(setStringAsyncMock).toHaveBeenCalledTimes(1);
    const copied = setStringAsyncMock.mock.calls[0]![0] as string;
    expect(copied).toContain('Spending this week');
    expect(copied).toContain('320,00 €');
    // Copying a chart should not paste a query into a note.
    expect(copied).not.toContain('SELECT');
    view.unmount();
  });

  it('keeps the SQL behind a toggle that states its own expansion', () => {
    withTurns([
      turn({
        id: 'sql',
        kind: 'data',
        answer: 'a',
        spec: SPEC,
        sql: SQL,
        engine: { kind: 'rules', id: 'rules', label: 'On-device rules' },
      }),
    ]);
    const view = render();
    expect(view.find('ai-sql-sql')).toBeNull();

    act(() => {
      (view.find('ai-sql-toggle-sql')!.props.onPress as () => void)();
    });
    expect(JSON.stringify(view.find('ai-sql-text-sql')?.children)).toContain('finance_transactions');

    act(() => {
      (view.find('ai-sql-toggle-sql')!.props.onPress as () => void)();
    });
    expect(view.find('ai-sql-sql')).toBeNull();
    view.unmount();
  });

  it('keeps the refine affordance on the newest view only', () => {
    withTurns([
      turn({ id: 'old', kind: 'data', answer: 'a', spec: SPEC, sql: SQL, engine: { kind: 'rules', id: 'rules', label: 'On-device rules' } }),
      turn({ id: 'new', kind: 'data', answer: 'b', spec: SPEC, sql: SQL, engine: { kind: 'rules', id: 'rules', label: 'On-device rules' } }),
    ]);
    const view = render();

    expect(view.find('ai-refine-new')).not.toBeNull();
    expect(view.find('ai-refine-old')).toBeNull();

    act(() => {
      (view.find('ai-refine-new')!.props.onPress as () => void)();
    });
    expect(view.find('ai-refining-hint')).not.toBeNull();
    view.unmount();
  });

  it('offers follow-up chips that send their own question', () => {
    withTurns([
      turn({
        id: 'chips',
        kind: 'data',
        answer: 'a',
        spec: SPEC,
        sql: "SELECT t.day_key, c.name FROM finance_transactions t LEFT JOIN finance_categories c ON c.id = t.category_id WHERE t.user_id = 'u' GROUP BY category",
        engine: { kind: 'rules', id: 'rules', label: 'On-device rules' },
        suggestions: [{ id: 'byDay', kind: 'byDay', label: 'And by day?', origin: 'data' }],
      }),
    ]);
    const view = render();
    const chip = view.find('ai-followup-chips-byDay');
    expect(chip?.props.accessibilityRole).toBe('button');
    expect(chip?.props.accessibilityLabel).toBe('And by day?');

    act(() => {
      (chip!.props.onPress as () => void)();
    });
    expect(askMock).toHaveBeenCalledWith('And by day?');
    view.unmount();
  });
});

describe('AssistantScreen — accessibility floor', () => {
  it('labels every new control and gives it a 44px target', () => {
    withTurns([
      turn({
        id: 'a11y',
        kind: 'data',
        answer: 'a',
        spec: SPEC,
        sql: SQL,
        engine: { kind: 'rules', id: 'rules', label: 'On-device rules' },
        suggestions: [{ id: 'byDay', kind: 'byDay', label: 'And by day?', origin: 'data' }],
      }),
    ]);
    const view = render();

    const controls = [
      'ai-copy-a11y',
      'ai-refine-a11y',
      'ai-sql-toggle-a11y',
      'ai-followup-a11y-byDay',
      'ai-send',
      'ai-clear',
      'ai-input',
    ];

    for (const testID of controls) {
      const node = view.find(testID);
      expect(node, testID).not.toBeNull();
      expect(node!.props.accessibilityLabel ?? node!.props.accessibilityRole, testID).toBeTruthy();
    }

    for (const testID of ['ai-copy-a11y', 'ai-refine-a11y', 'ai-sql-toggle-a11y', 'ai-followup-a11y-byDay']) {
      const style = styleOf(view.find(testID));
      expect(style.minHeight ?? 0, testID).toBeGreaterThanOrEqual(44);
    }
    view.unmount();
  });

  it('keeps the transcript a single focusable landmark and announces errors', () => {
    withTurns([turn({ id: 'boom', status: 'error', error: 'Nope.' })]);
    const view = render();
    expect(view.find('ai-transcript')).not.toBeNull();
    expect(view.find('ai-error-boom')?.props.accessibilityRole).toBe('alert');
    view.unmount();
  });
});

describe('AssistantScreen — empty state', () => {
  it('starts from examples of both kinds, so no layer is a dead end', () => {
    const view = render();
    // A data example… the chip copy comes from the dictionary, so assert
    // against the resolved string rather than a hardcoded English literal.
    act(() => {
      (view.find('ai-suggestion-spendTotal')!.props.onPress as () => void)();
    });
    expect(askMock).toHaveBeenCalledWith(t('ai_gen.example.spendTotal'));
    // …and a coaching one.
    askMock.mockReset();
    act(() => {
      (view.find('ai-suggestion-planRequest')!.props.onPress as () => void)();
    });
    expect(askMock).toHaveBeenCalledWith(t('ai_gen.example.planRequest'));
    expect(view.find('ai-clear')).toBeNull();
    view.unmount();
  });
});

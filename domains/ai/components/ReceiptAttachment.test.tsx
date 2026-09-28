/**
 * The attachment tray's accessibility floor, and the controls it publishes.
 *
 * Rendered with the flow doubled, so this file is about the *surface*: that
 * every control is named for a screen reader, that every target is at least
 * 44px, and that a proposal is confirmable, editable and cancellable with the
 * three testIDs the rest of the app addresses it by. The flow's behaviour is
 * asserted in `domains/ai/vision/*.test.ts`.
 *
 * The states driven here are the ones a reader can actually be in — at rest,
 * mid-extraction, looking at a proposal, and looking at what was saved — so a
 * control cannot be added for one of them and left unlabelled in another.
 */
import React, { createElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import TestRenderer, { act, create } from 'react-test-renderer';
import { ThemeProvider } from '@/shared/ui/theme';
import { t } from '@/i18n';

vi.mock('lucide-react-native', () => {
  const Icon = () => null;
  return {
    Check: Icon, Paperclip: Icon, Pencil: Icon, ScanLine: Icon, X: Icon,
    Sparkles: Icon, Cpu: Icon, Cloud: Icon, ServerOff: Icon,
  };
});
vi.mock('react-native', () => {
  const host = (tag: string) => {
    const Component = (props: Record<string, unknown>) => createElement(tag, props);
    Component.displayName = tag;
    return Component;
  };
  return {
    Platform: { OS: 'web', select: (o: Record<string, unknown>) => o.web },
    useColorScheme: () => 'light',
    useWindowDimensions: () => ({ width: 1440, height: 900, fontScale: 1, scale: 1 }),
    View: host('View'),
    Text: host('Text'),
    Pressable: host('Pressable'),
    TextInput: host('TextInput'),
    Image: host('Image'),
    ActivityIndicator: host('ActivityIndicator'),
    ScrollView: host('ScrollView'),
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

vi.mock('@/lib/ai/v2/blocks/registry', () => ({
  ViewSpecRenderer: (props: { spec: unknown }) => createElement('ViewSpecRenderer', { spec: props.spec }),
}));

/**
 * The flow's own hook is doubled for the same reason the driver layer is
 * elsewhere: this file is about the tray's surface, and loading the real hook
 * would drag the driver, the image processor and the repositories in behind a
 * control that has a `capture` prop precisely so it does not have to. The hook
 * still has to *exist* (a component may not call it conditionally), so this
 * returns an inert flow that no assertion in this file reads.
 */
vi.mock('../vision/useReceiptCapture', () => ({
  useReceiptCapture: () => ({
    state: { kind: 'idle' },
    availability: { kind: 'probing' },
    accountName: null,
    attach: async () => undefined,
    confirm: async () => undefined,
    cancel: () => undefined,
    dismiss: () => undefined,
    beginEdit: () => undefined,
    endEdit: () => undefined,
    busy: false,
  }),
}));

const PROPOSAL = {
  amount: 24.75,
  currency: 'EUR',
  dayKey: '2026-03-07',
  occurredAt: new Date(2026, 2, 7, 21, 45).getTime(),
  transactionTime: '21:45',
  kind: 'expense' as const,
  merchantName: 'Mercadona',
  categoryId: 'cat-groceries',
  categoryName: 'Supermercado',
  receiptPath: 'file:///receipt.jpg',
  assumptions: [] as ReceiptAssumption[],
};

const ENGINE = { kind: 'localModel' as const, id: 'gemma-4-e2b-it', label: 'On-device model', reason: 'Gemma 4 E2B' };

const { ReceiptAttachment } = await import('./ReceiptAttachment');
type UseReceiptCaptureReturn = import('../vision/useReceiptCapture').UseReceiptCaptureReturn;
type ReceiptCaptureState = import('../vision/receiptState').ReceiptCaptureState;
type ReceiptAssumption = import('../vision/receiptProposal').ReceiptAssumption;

function flow(overrides: Partial<UseReceiptCaptureReturn> = {}): UseReceiptCaptureReturn {
  return {
    state: { kind: 'idle' } as ReceiptCaptureState,
    availability: { kind: 'probing' },
    accountName: null,
    attach: vi.fn(async () => undefined),
    confirm: vi.fn(async () => undefined),
    cancel: vi.fn(),
    dismiss: vi.fn(),
    beginEdit: vi.fn(),
    endEdit: vi.fn(),
    busy: false,
    ...overrides,
  };
}

type TestNode = { props: Record<string, unknown>; children?: unknown };

function render(capture: UseReceiptCaptureReturn) {
  let renderer!: TestRenderer.ReactTestRenderer;
  act(() => {
    renderer = create(
      <ThemeProvider>
        <ReceiptAttachment capture={capture} />
      </ThemeProvider>,
    );
  });

  const walk = (node: unknown, visit: (candidate: TestNode) => void) => {
    if (!node || typeof node !== 'object') return;
    const candidate = node as TestNode;
    if (candidate.props) visit(candidate);
    const children = candidate.children;
    if (Array.isArray(children)) children.forEach((child) => walk(child, visit));
    else if (children && typeof children === 'object') walk(children, visit);
  };

  return {
    find: (testID: string): TestNode | null => {
      let found: TestNode | null = null;
      walk(renderer.toJSON(), (candidate) => {
        if (!found && candidate.props?.testID === testID) found = candidate;
      });
      return found;
    },
    json: () => JSON.stringify(renderer.toJSON()),
    unmount: () => act(() => renderer.unmount()),
  };
}

/** `Pressable` takes a style callback, so it has to be invoked to be measurable. */
function styleOf(node: TestNode | null): Record<string, number> {
  const raw = node?.props.style;
  const style = typeof raw === 'function' ? raw({ pressed: false }) : raw;
  if (Array.isArray(style)) return Object.assign({}, ...style.filter(Boolean)) as Record<string, number>;
  return (style ?? {}) as Record<string, number>;
}

/**
 * Render a flow whose own controls move it between states.
 *
 * `receiptProposal.test.ts` covers what each state means; what only a real render
 * can show is the sequence — tap edit, the editor opens seeded, type, confirm
 * hands over exactly what was typed. So the harness owns the state the way the
 * real hook does, and `find` is re-run after each interaction.
 */
function renderInteractive(initial: ReceiptCaptureState) {
  const captured: { confirm: ReturnType<typeof vi.fn> } = { confirm: vi.fn(async () => undefined) };
  let renderer!: TestRenderer.ReactTestRenderer;

  function Harness() {
    const [state, setState] = React.useState<ReceiptCaptureState>(initial);
    const current = flow({
      state,
      confirm: captured.confirm,
      beginEdit: () =>
        setState((previous) =>
          previous.kind === 'proposal'
            ? { kind: 'editing', proposal: previous.proposal, engine: previous.engine }
            : previous,
        ),
    });
    return createElement(ReceiptAttachment, { capture: current });
  }

  act(() => {
    renderer = create(
      createElement(ThemeProvider, null, createElement(Harness, null)),
    );
  });

  const walk = (node: unknown, visit: (candidate: TestNode) => void) => {
    if (!node || typeof node !== 'object') return;
    const candidate = node as TestNode;
    if (candidate.props) visit(candidate);
    const children = candidate.children;
    if (Array.isArray(children)) children.forEach((child) => walk(child, visit));
    else if (children && typeof children === 'object') walk(children, visit);
  };

  return {
    confirm: captured.confirm,
    find: (testID: string): TestNode | null => {
      let found: TestNode | null = null;
      walk(renderer.toJSON(), (candidate) => {
        if (!found && candidate.props?.testID === testID) found = candidate;
      });
      return found;
    },
    // Driven off the rendered host node rather than the React tree, so the prop
    // that is called is the one the element actually renders with.
    press: (testID: string) => {
      const node = this_find(testID);
      if (!node) throw new Error(`${testID} is not on screen`);
      act(() => {
        (node.props.onPress as () => void)();
      });
    },
    type: (testID: string, text: string) => {
      const node = this_find(testID);
      if (!node) throw new Error(`${testID} is not on screen`);
      act(() => {
        (node.props.onChangeText as (value: string) => void)(text);
      });
    },
    unmount: () => act(() => renderer.unmount()),
  };

  function this_find(testID: string): TestNode | null {
    let found: TestNode | null = null;
    walk(renderer.toJSON(), (candidate) => {
      if (!found && candidate.props?.testID === testID) found = candidate;
    });
    return found;
  }
}

let pushed: ReturnType<typeof pushMock>;
beforeEach(() => {
  pushMock.mockClear();
  pushed = pushMock;
});

describe('at rest', () => {
  it('publishes the attach control and the web paste control, both named and ≥44px', () => {
    const view = render(flow());
    for (const testID of ['ai-attach', 'ai-paste-image']) {
      const node = view.find(testID);
      expect(node, testID).not.toBeNull();
      expect(typeof node!.props.accessibilityLabel, testID).toBe('string');
      expect(node!.props.accessibilityLabel, testID).not.toBe('');
      expect(node!.props.accessibilityRole, testID).toBe('button');
      const style = styleOf(node);
      expect(style.minHeight ?? 0, testID).toBeGreaterThanOrEqual(44);
      expect(style.minWidth ?? 0, testID).toBeGreaterThanOrEqual(44);
    }
    view.unmount();
  });

  it('shows no proposal and no actions before anything is attached', () => {
    const view = render(flow());
    expect(view.find('ai-receipt-preview')).toBeNull();
    expect(view.find('ai-receipt-confirm')).toBeNull();
    expect(view.find('ai-receipt-cancel')).toBeNull();
    view.unmount();
  });

  it('states which engine will read the photo, and disables the control when none can', () => {
    // Localized copy is asserted through `t()`: the wiring (which key, which
    // variable) is this file's business, the words are i18n's.
    const ready = render(flow({ availability: { kind: 'ready', engine: ENGINE } }));
    expect(ready.find('ai-receipt-engine-hint')).not.toBeNull();
    expect(String(ready.find('ai-receipt-engine-hint')?.children)).toBe(
      t('ai.receipt_engine_ready', { engine: 'Gemma 4 E2B' }),
    );
    expect(ready.find('ai-attach')?.props.accessibilityState).toMatchObject({ disabled: false });
    ready.unmount();

    const refused = render(
      flow({
        availability: {
          kind: 'unavailable',
          engine: { ...ENGINE, kind: 'unavailable' },
          reasonKey: 'ai.receipt_no_vision_model',
        },
      }),
    );
    expect(String(refused.find('ai-receipt-engine-hint')?.children)).toBe(
      t('ai.receipt_no_vision_model'),
    );
    // ...and the control that would have started it is disabled.
    expect(refused.find('ai-attach')?.props.accessibilityState).toMatchObject({ disabled: true });
    expect(refused.find('ai-paste-image')?.props.accessibilityState).toMatchObject({ disabled: true });
    refused.unmount();
  });
});

describe('mid-extraction', () => {
  it('announces progress rather than showing a proposal', () => {
    const view = render(flow({ state: { kind: 'extracting', imageUri: 'file:///receipt.jpg' }, busy: true }));
    const status = view.find('ai-receipt-status');
    expect(status).not.toBeNull();
    expect(status!.props.accessibilityLabel).toBeTruthy();
    expect(view.find('ai-receipt-preview')).toBeNull();
    // The control is busy, so it cannot be pressed into a second attachment.
    expect(view.find('ai-attach')?.props.accessibilityState).toMatchObject({ disabled: true });
    view.unmount();
  });
});

describe('a proposal on screen', () => {
  const withProposal = (state: ReceiptCaptureState) =>
    flow({ state, accountName: 'Cuenta principal' });

  it('renders the ViewSpec preview, never a bespoke card', () => {
    const view = render(withProposal({ kind: 'proposal', proposal: PROPOSAL, engine: ENGINE }));
    expect(view.find('ai-receipt-preview')).not.toBeNull();
    expect(view.json()).toContain('ViewSpecRenderer');
    view.unmount();
  });

  it('offers confirm, edit and cancel — and nothing is written until confirm', () => {
    const confirm = vi.fn(async () => undefined);
    const view = render(flow({ state: { kind: 'proposal', proposal: PROPOSAL, engine: ENGINE }, confirm }));
    for (const testID of ['ai-receipt-confirm', 'ai-receipt-edit', 'ai-receipt-cancel']) {
      expect(view.find(testID), testID).not.toBeNull();
    }
    // Rendering a proposal writes nothing at all.
    expect(confirm).not.toHaveBeenCalled();

    act(() => {
      (view.find('ai-receipt-confirm')!.props.onPress as () => void)();
    });
    expect(confirm).toHaveBeenCalledWith(undefined);
    view.unmount();
  });

  it('gives confirm, edit and cancel a name and a ≥44px target', () => {
    const view = render(flow({ state: { kind: 'proposal', proposal: PROPOSAL, engine: ENGINE } }));
    for (const testID of ['ai-receipt-confirm', 'ai-receipt-edit', 'ai-receipt-cancel']) {
      const node = view.find(testID);
      expect(typeof node?.props.accessibilityLabel, testID).toBe('string');
      expect(node?.props.accessibilityLabel, testID).not.toBe('');
      const style = styleOf(node);
      expect(style.minHeight ?? 0, testID).toBeGreaterThanOrEqual(44);
      expect(style.minWidth ?? 0, testID).toBeGreaterThanOrEqual(44);
    }
    view.unmount();
  });

  it('attributes the proposal to the vision engine, not to the rules', () => {
    const view = render(flow({ state: { kind: 'proposal', proposal: PROPOSAL, engine: ENGINE } }));
    const badge = view.find('ai-engine-receipt');
    expect(badge).not.toBeNull();
    expect(String(badge!.props.accessibilityLabel)).toContain('Gemma 4 E2B');
    view.unmount();
  });

  it('names the account the receipt will land in', () => {
    const view = render(flow({ state: { kind: 'proposal', proposal: PROPOSAL, engine: ENGINE }, accountName: 'Cuenta principal' }));
    expect(String(view.find('ai-receipt-account')?.children)).toBe(
      t('ai.receipt_target_account', { account: 'Cuenta principal' }),
    );
    view.unmount();
  });

  it('leaves the engine hint to the badge while a proposal is on screen', () => {
    const view = render(flow({ state: { kind: 'proposal', proposal: PROPOSAL, engine: ENGINE } }));
    // The badge already names the engine that read *this* photo; a second
    // statement about the next one would only compete with it.
    expect(view.find('ai-receipt-engine-hint')).toBeNull();
    expect(view.find('ai-engine-receipt')).not.toBeNull();
    view.unmount();
  });

  it('shows the photo it read, with a name rather than as decoration', () => {
    const view = render(flow({ state: { kind: 'proposal', proposal: PROPOSAL, engine: ENGINE } }));
    const thumb = view.find('ai-receipt-thumbnail');
    expect(thumb).not.toBeNull();
    expect(thumb!.props.accessible).toBe(true);
    expect(typeof thumb!.props.accessibilityLabel).toBe('string');
    view.unmount();
  });

  it('passes the typed correction to confirm rather than writing it blind', () => {
    const view = renderInteractive({ kind: 'proposal', proposal: PROPOSAL, engine: ENGINE });

    view.press('ai-receipt-edit');

    // The editor opens seeded from what the receipt read, not blank.
    expect(view.find('ai-receipt-edit-amount')?.props.value).toBe('24,75');
    expect(view.find('ai-receipt-edit-name')?.props.value).toBe('Mercadona');
    // And its two fields are named, not placeholder-only.
    expect(view.find('ai-receipt-edit-amount')?.props.accessibilityLabel).toBeTruthy();
    expect(view.find('ai-receipt-edit-name')?.props.accessibilityLabel).toBeTruthy();

    view.type('ai-receipt-edit-amount', '31,40');
    view.press('ai-receipt-confirm');

    expect(view.confirm).toHaveBeenCalledWith({ amountText: '31,40', nameText: 'Mercadona' });
    view.unmount();
  });

  it('leaves a blank field to mean "as the receipt read it"', () => {
    const view = renderInteractive({ kind: 'proposal', proposal: PROPOSAL, engine: ENGINE });
    view.press('ai-receipt-edit');
    // Half-way through typing an amount: the name is cleared to empty.
    view.type('ai-receipt-edit-amount', '31,40');
    view.type('ai-receipt-edit-name', '');
    view.press('ai-receipt-confirm');

    // An empty name is refused rather than written over the merchant, and the
    // correction is still handed over so the validation has something to judge.
    expect(view.confirm).toHaveBeenCalledWith({ amountText: '31,40', nameText: '' });
    view.unmount();
  });

  it('announces a failure as an alert and keeps the composer usable', () => {
    const view = render(
      flow({
        state: { kind: 'error', messageKey: 'errors.generic', message: 'No se pudo leer.', retry: 'extract' },
      }),
    );
    const alert = view.find('ai-receipt-error');
    expect(alert?.props.accessibilityRole).toBe('alert');
    expect(view.json()).toContain('No se pudo leer.');
    // A failure is not "still working": no spinner is left claiming otherwise,
    // and the tray does not claim to be extracting.
    expect(view.find('ai-receipt-status')).toBeNull();
    // The attach control is not disabled by a failure, or the screen is stuck.
    expect(view.find('ai-attach')?.props.accessibilityState).toMatchObject({ disabled: false });
    view.unmount();
  });

  it('says a vision model is missing, and offers the manual path instead of pretending', () => {
    const view = render(
      flow({
        state: {
          kind: 'needs_model',
          engine: { ...ENGINE, kind: 'unavailable' },
          reasonKey: 'ai.receipt_no_vision_model',
        },
      }),
    );
    expect(view.find('ai-receipt-needs-model')).not.toBeNull();
    expect(view.find('ai-receipt-preview')).toBeNull();
    // And there is no confirm to press on an image nobody read.
    expect(view.find('ai-receipt-confirm')).toBeNull();
    // The refusal is not dressed up as work in progress.
    expect(view.find('ai-receipt-status')).toBeNull();
    view.unmount();
  });
});

describe('after the write', () => {
  const saved = {
    id: 'tx-9',
    dayKey: '2026-03-07',
    amount: 24.75,
    currency: 'EUR',
    kind: 'expense' as const,
    name: 'Mercadona',
    route: '/finance',
  };

  it('reports the id and the route, so the reader can check what was written', () => {
    const view = render(flow({ state: { kind: 'saved', saved } }));
    expect(view.find('ai-receipt-saved-id')).not.toBeNull();
    expect(String(view.find('ai-receipt-saved-id')?.children)).toBe(
      t('ai.receipt_saved_id', { id: 'tx-9', route: '/finance' }),
    );
    // No confirm is left on screen for a write that already happened.
    expect(view.find('ai-receipt-confirm')).toBeNull();
    view.unmount();
  });

  it('takes the reader to finance, and lets them dismiss the tray', () => {
    const dismiss = vi.fn();
    const view = render(flow({ state: { kind: 'saved', saved }, dismiss }));

    const open = view.find('ai-receipt-open');
    expect(open?.props.accessibilityRole).toBe('link');
    expect(typeof open?.props.accessibilityLabel).toBe('string');
    expect(styleOf(open).minHeight ?? 0).toBeGreaterThanOrEqual(44);
    act(() => {
      (open!.props.onPress as () => void)();
    });
    expect(pushed).toHaveBeenCalledWith('/finance');

    act(() => {
      (view.find('ai-receipt-dismiss')!.props.onPress as () => void)();
    });
    expect(dismiss).toHaveBeenCalled();
    view.unmount();
  });
});

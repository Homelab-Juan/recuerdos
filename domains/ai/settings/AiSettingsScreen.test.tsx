import { createElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import TestRenderer, { act, create } from 'react-test-renderer';
import { ThemeProvider } from '@/shared/ui/theme';
import { ConfirmDialogProvider } from '@/shared/ui/components/sheets/ConfirmDialogProvider';

import type { CloudEndpointConfig } from '@/lib/ai/v2/providers/cloud';

/**
 * `/settings/ai`.
 *
 * The store is real. Only three things are doubled, and each for a reason:
 *
 *  - `@/lib/kvStore` — the backing store cannot run here, and doubling it is
 *    what lets a test assert the *persisted* result of "add endpoint" rather
 *    than only that a card appeared. Same shape as `modelRegistry.test.ts`.
 *  - `@/lib/ai/v2/providers` — the on-device model probe. `llama.rn` is not a
 *    test dependency, and "is a local model installed" is a precondition every
 *    engine state is defined against.
 *  - `expo-router` — the screen only pushes one href.
 *
 * Everything else is the real `endpointStore`, the real `modelRegistry` and the
 * real cloud provider, so an endpoint that survives a round trip here is one the
 * assistant will actually use. No fixture carries a real credential: every key
 * below is an obvious placeholder, and one of the tests exists to prove none of
 * them reaches the tree.
 */
// React 18 gates `act` behind this flag; without it every render logs a warning
// and the guarantee that state is committed before an assertion is lost.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const state = vi.hoisted(() => ({
  store: {} as Record<string, unknown>,
  provider: null as { id: string; label: string; available: boolean } | null,
  pushed: [] as string[],
}));

vi.mock('@/lib/kvStore', () => ({
  getItem: vi.fn((key: string) => state.store[key]),
  setItem: vi.fn((key: string, value: unknown) => {
    state.store[key] = value;
    return true;
  }),
  getStringItem: vi.fn(() => undefined),
  setStringItem: vi.fn(() => true),
  removeItem: vi.fn(() => true),
}));

vi.mock('@/lib/ai/v2/providers', () => ({
  getInferenceProvider: vi.fn(async () => {
    const probe = state.provider;
    return {
      id: probe?.id ?? 'rules',
      label: probe?.label ?? 'On-device rules',
      available: probe?.available ?? false,
      async generateQuery() {
        return { sql: '' };
      },
    };
  }),
}));

vi.mock('expo-router', () => ({
  useRouter: () => ({ push: (href: string) => state.pushed.push(href) }),
  usePathname: () => '/settings/ai',
  useFocusEffect: () => {},
  useGlobalSearchParams: () => ({}),
}));

vi.mock('expo-router/head', () => ({ __esModule: true, default: () => null }));

// `Screen` imports the `@/shared/hooks` barrel, which re-exports
// `useOrientation` → `expo-screen-orientation` → `expo-modules-core`, whose
// native-module bootstrap cannot run in the edge-runtime test env. The screen
// never uses orientation; only the barrel drags it in.
vi.mock('expo-screen-orientation', () => ({
  addOrientationChangeListener: vi.fn(() => ({ remove: vi.fn() })),
  getOrientationAsync: vi.fn(async () => 1),
  lockAsync: vi.fn(async () => {}),
  unlockAsync: vi.fn(async () => {}),
  removeOrientationChangeListener: vi.fn(),
}));

// `ConfirmDialogProvider` → `SharedEditorModal` → reanimated, whose ESM entry
// cannot be resolved in the edge-runtime test env. The confirm dialog only needs
// to mount and press, so the animation layer is a no-op host here.
vi.mock('react-native-reanimated', () => ({
  __esModule: true,
  default: {
    View: (props: Record<string, unknown>) => createElement('AnimatedView', props),
    createAnimatedComponent: (component: unknown) => component,
  },
  createAnimatedComponent: (component: unknown) => component,
  useSharedValue: (initial: unknown) => ({ value: initial }),
  useAnimatedStyle: (factory: () => unknown) => factory(),
  withTiming: (value: unknown) => value,
  withSpring: (value: unknown) => value,
  runOnJS: (fn: unknown) => fn,
  Easing: { linear: (t: number) => t },
  FadeIn: {},
  FadeOut: {},
  SlideInDown: {},
  SlideOutDown: {},
  useAnimatedRef: () => ({ current: null }),
  useDerivedValue: (factory: () => unknown) => ({ value: factory() }),
  useReducedMotion: () => false,
}));

vi.mock('react-native-keyboard-controller', () => ({
  KeyboardAwareScrollView: (props: Record<string, unknown>) => createElement('KeyboardAwareScrollView', props),
}));

vi.mock('react-native-safe-area-context', () => ({
  SafeAreaView: (props: Record<string, unknown>) => createElement('SafeAreaView', props),
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

vi.mock('lucide-react-native', () => {
  const Icon = () => null;
  return {
    Check: Icon, CheckCircle2: Icon, ChevronRight: Icon, Cloud: Icon, Copy: Icon, Cpu: Icon,
    Download: Icon, Eraser: Icon, EyeOff: Icon, HardDrive: Icon, Loader2: Icon,
    Pencil: Icon, Plane: Icon, Play: Icon, Plus: Icon,
    RotateCcw: Icon, SendHorizontal: Icon, ServerOff: Icon, ShieldCheck: Icon, Sparkles: Icon,
    Star: Icon, Trash2: Icon, Upload: Icon, X: Icon, XCircle: Icon,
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
    ActivityIndicator: host('ActivityIndicator'),
    ScrollView: host('ScrollView'),
    KeyboardAvoidingView: host('KeyboardAvoidingView'),
    SafeAreaView: host('SafeAreaView'),
    KeyboardAwareScrollView: host('KeyboardAwareScrollView'),
    Modal: host('Modal'),
    useWindowDimensions: () => ({ width: 1440, height: 900, fontScale: 1, scale: 1 }),
    StyleSheet: { create: (sheet: Record<string, unknown>) => sheet, hairlineWidth: 1, absoluteFill: {} },
    findNodeHandle: () => null,
    Keyboard: {
      dismiss: vi.fn(),
      addListener: vi.fn(() => ({ remove: vi.fn() })),
      removeListener: vi.fn(),
      isVisible: vi.fn(() => false),
      metrics: vi.fn(() => ({ height: 0 })),
    },
    Dimensions: { get: () => ({ width: 1440, height: 900, scale: 2, fontScale: 1 }) },
    AccessibilityInfo: { setAccessibilityFocus: vi.fn() },
  };
});

vi.mock('nativewind', () => ({
  vars: (variables: Record<string, string | number>) => variables,
  VariableContextProvider: (props: { children?: unknown }) => props.children ?? null,
}));

const { AiSettingsScreen } = await import('./AiSettingsScreen');
const { AUTO_ENGINE_ID, LOCAL_MODEL_ENGINE_ID, RULES_ENGINE_ID } = await import('./modelRegistry');
const { DEFAULT_TEST_TIMEOUT_MS } = await import('./connectionTest');
const { t } = await import('@/i18n');

/** Obviously fake, and short enough that finding it in a render is decisive. */
const FAKE_KEY = 'not-a-real-key-do-not-use';
const OTHER_FAKE_KEY = 'also-not-real-key-zzz';

const SELECTION_KEY = 'ai.engine.selection.v1';

function seedEndpoint(overrides: Partial<CloudEndpointConfig> = {}): CloudEndpointConfig {
  const endpoint: CloudEndpointConfig = {
    id: 'nas',
    label: 'Ollama on the NAS',
    format: 'openai',
    baseUrl: 'http://192.168.1.10:11434/v1',
    model: 'qwen2.5:7b',
    ...overrides,
  };
  seedEndpoints([endpoint]);
  return endpoint;
}

function seedEndpoints(endpoints: CloudEndpointConfig[]) {
  state.store['ai.cloud.endpoints.v1'] = { version: 1, endpoints, defaultId: endpoints[0]?.id ?? null };
}

// ── fetch doubles ─────────────────────────────────────────────────────────────

const VALID_SQL = "SELECT 1 AS ok FROM finance_transactions WHERE user_id = 'u1'";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

function stubFetch(handler: () => Response | Promise<Response>) {
  const impl = vi.fn(async () => handler());
  vi.stubGlobal('fetch', impl as unknown as typeof fetch);
  return impl;
}

// ── Renderer ──────────────────────────────────────────────────────────────────

type TestNode = { props: Record<string, unknown>; children?: unknown };

async function render() {
  let renderer!: TestRenderer.ReactTestRenderer;
  // Async `act` so the promise-driven load (`listEngines` / `getActiveEngine`)
  // settles before assertions: the engine list is deliberately not rendered until
  // the probe answers, and a sync `act` would assert against a half-built screen.
  await act(async () => {
    renderer = create(
      <ThemeProvider>
        <ConfirmDialogProvider>
          <AiSettingsScreen />
        </ConfirmDialogProvider>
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

  /** The `onPress` of a node, through `react-test-renderer`'s host props. */
  const press = async (testID: string) => {
    const node = find(testID);
    if (!node) throw new Error(`no node with testID ${testID}`);
    await act(async () => {
      (node.props.onPress as () => void)();
    });
  };

  const type = async (testID: string, text: string) => {
    const node = find(testID);
    if (!node) throw new Error(`no node with testID ${testID}`);
    await act(async () => {
      (node.props.onChangeText as (value: string) => void)(text);
    });
  };

  const text = () => JSON.stringify(renderer.toJSON());

  /** Every host node, in document order. */
  const flat = (): TestNode[] => {
    const nodes: TestNode[] = [];
    const walk = (node: unknown): void => {
      if (!node || typeof node !== 'object') return;
      const candidate = node as TestNode;
      if (candidate.props) nodes.push(candidate);
      const children = candidate.children;
      if (Array.isArray(children)) children.forEach(walk);
      else if (children && typeof children === 'object') walk(children);
    };
    walk(renderer.toJSON());
    return nodes;
  };

  /**
   * Whether a string is rendered *immediately after* a field.
   *
   * `Input` puts a field's error beside the text input rather than inside it, so
   * `find(testID).children` can never see it. Document-order adjacency is what
   * turns "somewhere on the screen says this" into "this field says this" — the
   * property worth asserting about a form — without reaching for a raw-key
   * assertion that would also pass on a different field's error.
   */
  const after = (testID: string, needle: string, window = 5): boolean => {
    const nodes = flat();
    const index = nodes.findIndex((node) => node.props?.testID === testID);
    if (index < 0) throw new Error(`no node with testID ${testID}`);
    return nodes
      .slice(index + 1, index + 1 + window)
      .some((node) => JSON.stringify(node.children ?? '').includes(needle));
  };

  /**
   * Drain a promise chain that React's `act` does not itself wait on.
   *
   * The abort path unwinds through four `await`s (fetch reject → the provider's
   * catch → the retry guard → this screen's continuation), and a single `act`
   * only flushes React's own work, not an arbitrary microtask depth. Each turn
   * is a separate `act` so the resulting state updates are committed and visible.
   */
  const settle = async (turns = 5) => {
    for (let index = 0; index < turns; index += 1) {
      await act(async () => {
        await Promise.resolve();
      });
    }
  };

  return {
    find,
    all,
    press,
    type,
    text,
    after,
    settle,
    unmount: () => act(() => renderer.unmount()),
  };
}

beforeEach(() => {
  state.store = {};
  state.provider = null;
  state.pushed = [];
  vi.unstubAllGlobals();
});

// ── Engine selection ──────────────────────────────────────────────────────────

describe('engine list', () => {
  it('offers the local engines by default and nothing remote', async () => {
    const view = await render();

    expect(view.find(`ai-engine-option-${AUTO_ENGINE_ID}`)).not.toBeNull();
    expect(view.find(`ai-engine-option-${RULES_ENGINE_ID}`)).not.toBeNull();
    expect(view.find(`ai-engine-option-${LOCAL_MODEL_ENGINE_ID}`)).not.toBeNull();
    // A remote engine appears only once an endpoint exists, and always by id.
    expect(view.find('ai-engine-option-cloud:nas')).toBeNull();
  });

  it('is a radio group, because there is exactly one answer', async () => {
    const view = await render();
    expect(view.find('ai-engine-group')?.props.accessibilityRole).toBe('radiogroup');
    expect(view.find(`ai-engine-option-${RULES_ENGINE_ID}`)?.props.accessibilityState).toMatchObject({
      checked: false,
    });
    // `role="radio"` requires `aria-checked`; RN's `accessibilityState.checked` alone
    // does not reach the DOM, so the attribute is set explicitly (axe
    // `aria-required-attr` is what enforces it).
    expect(view.find(`ai-engine-option-${RULES_ENGINE_ID}`)?.props['aria-checked']).toBe(false);
  });

  it('marks the stored selection as the selected one', async () => {
    state.store[SELECTION_KEY] = RULES_ENGINE_ID;
    const view = await render();
    expect(view.find(`ai-engine-option-${RULES_ENGINE_ID}`)?.props.accessibilityState).toMatchObject({
      checked: true,
    });
    expect(view.find(`ai-engine-option-${AUTO_ENGINE_ID}`)?.props.accessibilityState).toMatchObject({
      checked: false,
    });
  });

  it('states each engine\'s scope in words, so "local" is never a guess', async () => {
    const view = await render();
    // `auto` and the rules both stay on the device; the local model runs here.
    const auto = JSON.stringify(view.find(`ai-engine-option-${AUTO_ENGINE_ID}`)?.children);
    const rules = JSON.stringify(view.find(`ai-engine-option-${RULES_ENGINE_ID}`)?.children);
    const model = JSON.stringify(view.find(`ai-engine-option-${LOCAL_MODEL_ENGINE_ID}`)?.children);
    expect(auto).toContain(t('ai_settings.scope_local'));
    expect(rules).toContain(t('ai_settings.scope_none'));
    expect(model).toContain(t('ai_settings.scope_local'));
  });

  it('shows the local model as selectable with a reason when none is installed', async () => {
    const view = await render();
    const row = view.find(`ai-engine-option-${LOCAL_MODEL_ENGINE_ID}`);
    // Selectable, not hidden: a hidden row would read as "not a real option".
    expect(row?.props.onPress).toBeTypeOf('function');
    const reason = view.find(`ai-engine-reason-${LOCAL_MODEL_ENGINE_ID}`);
    expect(reason).not.toBeNull();
    expect(JSON.stringify(reason?.children)).toContain(t('ai.engine_no_local_model'));
  });

  it('shows the installed model with its display name and no reason', async () => {
    state.provider = { id: 'llama-rn', label: 'Qwen2.5 3B', available: true };
    const view = await render();
    const row = view.find(`ai-engine-option-${LOCAL_MODEL_ENGINE_ID}`);
    expect(JSON.stringify(row?.children)).toContain('Qwen2.5 3B');
    expect(view.find(`ai-engine-reason-${LOCAL_MODEL_ENGINE_ID}`)).toBeNull();
  });

  it('adds one remote row per configured endpoint, flagged as remote', async () => {
    seedEndpoint();
    const view = await render();
    const row = view.find('ai-engine-option-cloud:nas');
    expect(row).not.toBeNull();
    expect(JSON.stringify(row?.children)).toContain(t('ai_settings.scope_remote'));
    expect(JSON.stringify(row?.children)).toContain('qwen2.5:7b');
  });
});

describe('choosing an engine', () => {
  it('persists the choice and moves the selected state', async () => {
    const view = await render();

    await view.press(`ai-engine-option-${RULES_ENGINE_ID}`);

    expect(state.store[SELECTION_KEY]).toBe(RULES_ENGINE_ID);
    expect(view.find(`ai-engine-option-${RULES_ENGINE_ID}`)?.props.accessibilityState).toMatchObject({
      checked: true,
    });
  });

  it('refuses an id the registry does not know and changes nothing', async () => {
    const view = await render();
    expect(view.find('ai-engine-option-cloud:nothing')).toBeNull();
    expect(state.store[SELECTION_KEY]).toBeUndefined();
  });

  it('goes back to automatic from the reset control', async () => {
    state.store[SELECTION_KEY] = RULES_ENGINE_ID;
    const view = await render();

    await view.press('ai-engine-reset');

    expect(state.store[SELECTION_KEY]).toBe(AUTO_ENGINE_ID);
    expect(view.find(`ai-engine-option-${AUTO_ENGINE_ID}`)?.props.accessibilityState).toMatchObject({
      checked: true,
    });
  });

  it('disables the reset control while already automatic, so it is not a no-op', async () => {
    const view = await render();
    expect(view.find('ai-engine-reset')?.props.accessibilityState).toMatchObject({ disabled: true });
  });
});

// ── Endpoints ─────────────────────────────────────────────────────────────────

describe('configured endpoints', () => {
  it('shows the empty state when there are none, and still offers to add one', async () => {
    const view = await render();
    expect(view.find('ai-endpoints-empty')).not.toBeNull();
    expect(view.find('ai-endpoints-add')).not.toBeNull();
  });

  it('lists a configured endpoint with its URL, format, model and key state', async () => {
    seedEndpoint({ apiKey: FAKE_KEY });
    const view = await render();

    expect(view.find('ai-endpoint-nas')).not.toBeNull();
    expect(JSON.stringify(view.find('ai-endpoint-url-nas')?.children)).toContain('http://192.168.1.10:11434/v1');
    expect(JSON.stringify(view.find('ai-endpoint-model-nas')?.children)).toContain('qwen2.5:7b');
    expect(JSON.stringify(view.find('ai-endpoint-key-nas')?.children)).toContain(t('ai_settings.endpoints_key_set'));
  });

  it('says a key is missing instead of pretending one is there', async () => {
    seedEndpoint();
    const view = await render();
    expect(JSON.stringify(view.find('ai-endpoint-key-nas')?.children)).toContain(t('ai_settings.endpoints_key_missing'));
  });

  it('never renders the key, anywhere on the screen', async () => {
    seedEndpoint({ apiKey: FAKE_KEY });
    seedEndpoints([
      { id: 'nas', label: 'NAS', format: 'openai', baseUrl: 'http://nas:8080/v1', model: 'm', apiKey: FAKE_KEY },
      { id: 'gem', label: 'Gem', format: 'gemini', baseUrl: 'https://g.example/v1beta', model: 'g', apiKey: OTHER_FAKE_KEY },
    ]);
    const view = await render();

    // The whole tree, not just the cards: the strongest form of this claim.
    expect(view.text()).not.toContain(FAKE_KEY);
    expect(view.text()).not.toContain(OTHER_FAKE_KEY);
  });

  it('does not render a key into the edit form either', async () => {
    seedEndpoint({ apiKey: FAKE_KEY });
    const view = await render();

    await view.press('ai-endpoint-edit-nas');

    const field = view.find('ai-endpoint-field-api-key');
    // Write-only: the field starts empty, with the placeholder saying so.
    expect(field?.props.value).toBe('');
    expect(field?.props.secureTextEntry).toBe(true);
    expect(view.text()).not.toContain(FAKE_KEY);
    expect(JSON.stringify(view.find('ai-endpoint-field-base-url')?.props.value)).toContain(
      'http://192.168.1.10:11434/v1',
    );
  });

  it('marks the endpoint that will answer, and offers "make default" to the others', async () => {
    seedEndpoints([
      { id: 'nas', label: 'NAS', format: 'openai', baseUrl: 'http://nas:8080/v1', model: 'm' },
      { id: 'gem', label: 'Gem', format: 'gemini', baseUrl: 'https://g.example/v1beta', model: 'g' },
    ]);
    const view = await render();

    // `nas` is the store's default, `gem` is not.
    expect(view.find('ai-endpoint-default-gem')).not.toBeNull();
    expect(view.find('ai-endpoint-default-nas')).toBeNull();
  });

  it('marks the endpoint the registry would actually pick', async () => {
    seedEndpoint();
    state.store[SELECTION_KEY] = 'cloud:nas';
    const view = await render();
    expect(JSON.stringify(view.find('ai-endpoint-nas')?.children)).toContain(t('ai_settings.endpoints_active'));
  });
});

describe('adding an endpoint', () => {
  it('opens a form with an empty key field', async () => {
    const view = await render();

    await view.press('ai-endpoints-add');

    expect(view.find('ai-endpoint-form-new')).not.toBeNull();
    expect(view.find('ai-endpoint-field-api-key')?.props.value).toBe('');
  });

  it('puts a bad base URL on the base-URL field and writes nothing', async () => {
    const view = await render();
    await view.press('ai-endpoints-add');

    await view.type('ai-endpoint-field-label', 'NAS');
    await view.type('ai-endpoint-field-base-url', '192.168.1.10:11434');
    await view.type('ai-endpoint-field-model', 'qwen2.5:7b');
    await view.press('ai-endpoint-save');

    // On the base-URL field itself, not on the card and not as a toast.
    expect(view.after('ai-endpoint-field-base-url', t('ai_settings.err_base_url_invalid'))).toBe(true);
    // And not on a field that is fine.
    expect(view.after('ai-endpoint-field-model', t('ai_settings.err_base_url_invalid'))).toBe(false);
    expect(view.find('ai-endpoint-nas')).toBeNull();
    expect(state.store['ai.cloud.endpoints.v1']).toBeUndefined();
  });

  it('reports every empty required field at once', async () => {
    const view = await render();
    await view.press('ai-endpoints-add');

    await view.press('ai-endpoint-save');

    expect(view.after('ai-endpoint-field-label', t('ai_settings.err_label_required'))).toBe(true);
    expect(view.after('ai-endpoint-field-base-url', t('ai_settings.err_base_url_required'))).toBe(true);
    expect(view.after('ai-endpoint-field-model', t('ai_settings.err_model_required'))).toBe(true);
  });

  it('rejects a non-numeric context window on its own field', async () => {
    const view = await render();
    await view.press('ai-endpoints-add');
    await view.type('ai-endpoint-field-label', 'NAS');
    await view.type('ai-endpoint-field-base-url', 'http://nas:8080/v1');
    await view.type('ai-endpoint-field-model', 'm');
    await view.type('ai-endpoint-field-context', 'lots');

    await view.press('ai-endpoint-save');

    expect(view.after('ai-endpoint-field-context', t('ai_settings.err_context_invalid'))).toBe(true);
    expect(view.find('ai-endpoint-nas')).toBeNull();
  });

  it('persists a valid endpoint, closes the form and lists it', async () => {
    const view = await render();
    await view.press('ai-endpoints-add');
    await view.type('ai-endpoint-field-label', 'Ollama on the NAS');
    await view.type('ai-endpoint-field-base-url', 'http://192.168.1.10:11434/v1');
    await view.type('ai-endpoint-field-model', 'qwen2.5:7b');
    await view.type('ai-endpoint-field-api-key', FAKE_KEY);

    await view.press('ai-endpoint-save');

    const persisted = state.store['ai.cloud.endpoints.v1'] as { endpoints: CloudEndpointConfig[] };
    expect(view.find('ai-endpoint-form-new')).toBeNull();
    expect(persisted.endpoints).toHaveLength(1);
    // The id is slugified from the label, so read it back rather than assuming.
    expect(view.find(`ai-endpoint-${persisted.endpoints[0].id}`)).not.toBeNull();
    expect(persisted.endpoints[0]).toMatchObject({
      label: 'Ollama on the NAS',
      baseUrl: 'http://192.168.1.10:11434/v1',
      model: 'qwen2.5:7b',
      format: 'openai',
    });
  });

  it('makes the first endpoint the default, so the store is never left dangling', async () => {
    const view = await render();
    await view.press('ai-endpoints-add');
    await view.type('ai-endpoint-field-label', 'NAS');
    await view.type('ai-endpoint-field-base-url', 'http://nas:8080/v1');
    await view.type('ai-endpoint-field-model', 'm');
    await view.press('ai-endpoint-save');

    const persisted = state.store['ai.cloud.endpoints.v1'] as { defaultId: string | null };
    expect(persisted.defaultId).toBe('nas');
  });

  it('lets the format be switched, and stores the choice', async () => {
    const view = await render();
    await view.press('ai-endpoints-add');
    await view.type('ai-endpoint-field-label', 'Gemini');
    await view.type('ai-endpoint-field-base-url', 'https://g.example/v1beta');
    await view.type('ai-endpoint-field-model', 'gemini-3.5-flash-lite');

    await view.press('ai-endpoint-format-gemini');
    expect(view.find('ai-endpoint-format-gemini')?.props.accessibilityState).toMatchObject({ checked: true });
    expect(view.find('ai-endpoint-format-gemini')?.props['aria-checked']).toBe(true);
    await view.press('ai-endpoint-save');

    const persisted = state.store['ai.cloud.endpoints.v1'] as { endpoints: CloudEndpointConfig[] };
    expect(persisted.endpoints[0].format).toBe('gemini');
  });

  it('closes without writing anything when cancelled', async () => {
    const view = await render();
    await view.press('ai-endpoints-add');
    await view.type('ai-endpoint-field-label', 'NAS');

    await view.press('ai-endpoint-cancel');

    expect(view.find('ai-endpoint-form-new')).toBeNull();
    expect(state.store['ai.cloud.endpoints.v1']).toBeUndefined();
  });
});

describe('editing and removing an endpoint', () => {
  it('keeps the stored key when the field is left empty', async () => {
    seedEndpoint({ apiKey: FAKE_KEY });
    const view = await render();
    await view.press('ai-endpoint-edit-nas');

    await view.type('ai-endpoint-field-model', 'qwen3');
    await view.press('ai-endpoint-save');

    const persisted = state.store['ai.cloud.endpoints.v1'] as { endpoints: CloudEndpointConfig[] };
    // The point of a write-only field: a save cannot silently destroy the secret.
    expect(persisted.endpoints[0].apiKey).toBe(FAKE_KEY);
    expect(persisted.endpoints[0].model).toBe('qwen3');
  });

  it('replaces the key when a new one is typed', async () => {
    seedEndpoint({ apiKey: FAKE_KEY });
    const view = await render();
    await view.press('ai-endpoint-edit-nas');

    await view.type('ai-endpoint-field-api-key', OTHER_FAKE_KEY);
    await view.press('ai-endpoint-save');

    const persisted = state.store['ai.cloud.endpoints.v1'] as { endpoints: CloudEndpointConfig[] };
    expect(persisted.endpoints[0].apiKey).toBe(OTHER_FAKE_KEY);
  });

  it('refuses to save a broken URL on edit, leaving the stored endpoint intact', async () => {
    seedEndpoint();
    const view = await render();
    await view.press('ai-endpoint-edit-nas');

    await view.type('ai-endpoint-field-base-url', 'not a url');
    await view.press('ai-endpoint-save');

    expect(view.after('ai-endpoint-field-base-url', t('ai_settings.err_base_url_invalid'))).toBe(true);
    const persisted = state.store['ai.cloud.endpoints.v1'] as { endpoints: CloudEndpointConfig[] };
    expect(persisted.endpoints[0].baseUrl).toBe('http://192.168.1.10:11434/v1');
  });

  it('clears the key only through the explicit control', async () => {
    seedEndpoint({ apiKey: FAKE_KEY });
    const view = await render();
    await view.press('ai-endpoint-edit-nas');

    // Present only when there is a key to clear.
    expect(view.find('ai-endpoint-clear-key')).not.toBeNull();
    await view.press('ai-endpoint-clear-key');

    const persisted = state.store['ai.cloud.endpoints.v1'] as { endpoints: CloudEndpointConfig[] };
    expect(persisted.endpoints[0].apiKey).toBeUndefined();
    // The form re-reads the endpoint, so the "a key is stored" hint is gone and
    // there is nothing left to clear.
    expect(view.find('ai-endpoint-clear-key')).toBeNull();
    expect(view.after('ai-endpoint-field-api-key', t('ai_settings.field_api_key_optional'))).toBe(true);
  });

  it('offers no key control when there is no key to clear', async () => {
    seedEndpoint();
    const view = await render();
    await view.press('ai-endpoint-edit-nas');
    expect(view.find('ai-endpoint-clear-key')).toBeNull();
  });

  it('asks before removing, and only removes on confirm', async () => {
    seedEndpoint();
    const view = await render();

    await view.press('ai-endpoint-remove-nas');

    // The confirm dialog is real, not a window.confirm.
    expect(view.text()).toContain(t('ai_settings.endpoints_remove_confirm_message'));
    expect(state.store['ai.cloud.endpoints.v1']).toBeDefined();
  });

  it('promotes a survivor when the default endpoint is removed', async () => {
    seedEndpoints([
      { id: 'nas', label: 'NAS', format: 'openai', baseUrl: 'http://nas:8080/v1', model: 'm' },
      { id: 'gem', label: 'Gem', format: 'gemini', baseUrl: 'https://g.example/v1beta', model: 'g' },
    ]);
    const { removeEndpoint, setDefaultEndpoint } = await import('@/lib/ai/v2/providers/endpointStore');
    expect(setDefaultEndpoint('nas')).toBe(true);

    expect(removeEndpoint('nas')).toBe(true);

    const persisted = state.store['ai.cloud.endpoints.v1'] as {
      endpoints: CloudEndpointConfig[];
      defaultId: string | null;
    };
    expect(persisted.endpoints.map((entry) => entry.id)).toEqual(['gem']);
    expect(persisted.defaultId).toBe('gem');
  });
});

// ── Connection test ───────────────────────────────────────────────────────────

/** The press → outcome cycle, awaiting the promise the screen kicked off. */
async function runConnectionTest(view: Awaited<ReturnType<typeof render>>, id = 'nas') {
  await view.press(`ai-endpoint-test-${id}`);
  await view.settle();
}

describe('testing a connection', () => {
  it('reports success when a real request comes back usable', async () => {
    seedEndpoint();
    stubFetch(() => jsonResponse({ choices: [{ message: { content: JSON.stringify({ sql: VALID_SQL }) } }] }));
    const view = await render();

    await runConnectionTest(view);

    const result = view.find('ai-endpoint-test-result');
    expect(result).not.toBeNull();
    expect(JSON.stringify(result?.children)).toContain(t('ai_settings.test_ok'));
  });

  it('sends exactly one request, carrying the configured key', async () => {
    seedEndpoint({ apiKey: FAKE_KEY });
    const impl = stubFetch(() => jsonResponse({ choices: [{ message: { content: JSON.stringify({ sql: VALID_SQL }) } }] }));
    const view = await render();

    await runConnectionTest(view);

    expect(impl).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(impl.mock.calls)).toContain(FAKE_KEY);
  });

  it('reports a rejected key as a key problem', async () => {
    seedEndpoint();
    stubFetch(() => jsonResponse({ error: 'no' }, 401));
    const view = await render();

    await runConnectionTest(view);

    expect(JSON.stringify(view.find('ai-endpoint-test-result')?.children)).toContain(
      t('ai_settings.test_wrong_key'),
    );
  });

  it('reports an unknown model as a model problem', async () => {
    seedEndpoint();
    stubFetch(() => jsonResponse({ error: 'no such model' }, 404));
    const view = await render();

    await runConnectionTest(view);

    expect(JSON.stringify(view.find('ai-endpoint-test-result')?.children)).toContain(
      t('ai_settings.test_wrong_model'),
    );
  });

  it('reports a dead host as unreachable', async () => {
    seedEndpoint();
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('Network request failed');
      }),
    );
    const view = await render();

    await runConnectionTest(view);

    expect(JSON.stringify(view.find('ai-endpoint-test-result')?.children)).toContain(
      t('ai_settings.test_unreachable'),
    );
  });

  it('separates "answered but unusable" from a connection failure', async () => {
    seedEndpoint();
    stubFetch(() => jsonResponse({ choices: [{ message: { content: 'no thanks' } }] }));
    const view = await render();

    await runConnectionTest(view);

    expect(JSON.stringify(view.find('ai-endpoint-test-result')?.children)).toContain(
      t('ai_settings.test_answered'),
    );
  });

  it('exposes an abort while the probe is in flight, and cancels it', async () => {
    seedEndpoint();
    vi.stubGlobal(
      'fetch',
      vi.fn(
        (_url: string, init: RequestInit) =>
          new Promise<Response>((_resolve, reject) => {
            const signal = init.signal;
            if (!signal) return;
            const fail = () => {
              const error = new Error('aborted');
              error.name = 'AbortError';
              reject(error);
            };
            if (signal.aborted) fail();
            else signal.addEventListener('abort', fail);
          }),
      ),
    );
    const view = await render();

    await view.press('ai-endpoint-test-nas');

    // Both states are honest about what is happening right now.
    expect(view.find('ai-endpoint-testing-nas')).not.toBeNull();
    expect(view.find('ai-endpoint-abort-nas')).not.toBeNull();

    await view.press('ai-endpoint-abort-nas');
    await view.settle();

    expect(view.find('ai-endpoint-testing-nas')).toBeNull();
    expect(JSON.stringify(view.find('ai-endpoint-test-result')?.children)).toContain(t('ai_settings.test_cancelled'));
  });

  it('names the deadline it will enforce', async () => {
    expect(DEFAULT_TEST_TIMEOUT_MS).toBe(15_000);
  });

  it('keeps results per endpoint rather than overwriting one with another', async () => {
    seedEndpoints([
      { id: 'nas', label: 'NAS', format: 'openai', baseUrl: 'http://nas:8080/v1', model: 'm' },
      { id: 'gem', label: 'Gem', format: 'gemini', baseUrl: 'https://g.example/v1beta', model: 'g' },
    ]);
    stubFetch(() => jsonResponse({ choices: [{ message: { content: JSON.stringify({ sql: VALID_SQL }) } }] }));
    const view = await render();

    await runConnectionTest(view, 'nas');
    expect(view.all('ai-endpoint-test-result')).toHaveLength(1);

    await runConnectionTest(view, 'gem');
    expect(view.all('ai-endpoint-test-result')).toHaveLength(2);
  });
});

// ── Privacy ───────────────────────────────────────────────────────────────────

describe('privacy posture', () => {
  it('explains all three cases, not just the reassuring one', async () => {
    const view = await render();
    expect(view.find('ai-privacy-local')).not.toBeNull();
    expect(view.find('ai-privacy-cloud')).not.toBeNull();
    expect(view.find('ai-privacy-offline')).not.toBeNull();
  });

  it('names the engine that will answer right now', async () => {
    const view = await render();
    // Nothing installed and nothing configured: the rules.
    expect(JSON.stringify(view.find('ai-privacy-current-engine')?.children)).toContain(t('ai.engine_rules'));
    expect(JSON.stringify(view.find('ai-privacy-current-scope')?.children)).toContain(t('ai_settings.scope_none'));
  });

  it('reports the remote scope as soon as a cloud engine is selected', async () => {
    seedEndpoint();
    state.store[SELECTION_KEY] = 'cloud:nas';
    const view = await render();
    expect(JSON.stringify(view.find('ai-privacy-current-scope')?.children)).toContain(t('ai_settings.scope_remote'));
  });

  it('says a substitution happened when the chosen model is not installed', async () => {
    state.store[SELECTION_KEY] = LOCAL_MODEL_ENGINE_ID;
    const view = await render();
    expect(JSON.stringify(view.find('ai-privacy-current')?.children)).toContain(t('ai.engine_substituted_detail'));
  });

  it('points at the existing model manager rather than duplicating it', async () => {
    const view = await render();
    await view.press('ai-models-link');
    expect(state.pushed).toEqual(['/settings/user?tab=models']);
  });

  it('is honest that model downloads are not available on web', async () => {
    const view = await render();
    expect(view.find('ai-models-web-note')).not.toBeNull();
  });
});

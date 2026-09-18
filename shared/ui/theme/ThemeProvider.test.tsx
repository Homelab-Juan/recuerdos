import { act, create } from 'react-test-renderer';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { DEFAULT_THEME, ThemeProvider, themes, tokens, useTheme } from '@/shared/ui/theme';
import type { ThemeName } from '@/shared/ui/theme/themes';
import { View } from 'react-native';

// nativewind's dist is not loadable by the test env's module pipeline, so mock
// `vars` with its real contract: an identity over `--`-prefixed keys, stringified.
// `VariableContextProvider` is mocked as a transparent wrapper that just
// forwards `value` and `children` (the real one is a context-only wrapper on
// native, no DOM).
function MockVariableContextProvider(props: { value?: Record<string, unknown>; children?: React.ReactNode }) {
  return props.children ?? null;
}
MockVariableContextProvider.displayName = 'VariableContextProvider';

vi.mock('nativewind', () => ({
  vars: (variables: Record<string, string | number>) =>
    Object.fromEntries(
      Object.entries(variables).map(([key, value]) => [
        key.startsWith('--') ? key : `--${key}`,
        String(value),
      ]),
    ),
  VariableContextProvider: MockVariableContextProvider,
}));

// ThemeProvider reads/writes the stored theme via kvStore on native; the test
// env has no storage backend, so mock both accessors. The getter is backed by a
// mutable holder so tests can simulate a stored theme (e.g. a legacy 'cupcake').
const kvStoreMock = { stored: null as string | null };
vi.mock('@/lib/kvStore', () => ({
  getStringItem: () => kvStoreMock.stored,
  setStringItem: () => {},
}));

// The real react-native (react-native-web) cannot be parsed by the test env's
// vite SSR transform, so mock it the way `themes.contrast.test.ts` does. The
// mock defaults to `Platform.OS === 'web'` (matching react-native-web) so the
// provider takes its web code path; tests can switch it to a native platform
// via `globalThis.__TEST_RN_OS`. A renderable `View` is provided.
vi.mock('react-native', () => {
  // Renders children (the provider's subtree must stay alive) but no DOM of
  // its own, so react-test-renderer can still inspect style props.
  function MockView(props: { style?: unknown; children?: React.ReactNode }) {
    return props.children ?? null;
  }
  MockView.displayName = 'View';
  const currentOs = () => ((globalThis as Record<string, unknown>).__TEST_RN_OS as string | undefined) ?? 'web';
  return {
    Platform: {
      get OS() {
        return currentOs();
      },
      select: (options: Record<string, unknown>) =>
        options[currentOs()] ?? options.default ?? options.ios,
    },
    View: MockView,
  };
});

// The edge-runtime test env provides `window` but no `document`; stub the
// minimal surface the provider writes to (a CSS custom-property store).
function createCssStyleStub() {
  const values = new Map<string, string>();
  return {
    setProperty: (key: string, value: string) => {
      values.set(key, value);
    },
    removeProperty: (key: string) => {
      values.delete(key);
      return '';
    },
    getPropertyValue: (key: string) => values.get(key) ?? '',
  };
}

const ROOT = () => (document as { documentElement: { style: ReturnType<typeof createCssStyleStub> } }).documentElement.style;

beforeAll(() => {
  (globalThis as Record<string, unknown>).document = {
    documentElement: { style: createCssStyleStub() },
  };
});

afterAll(() => {
  delete (globalThis as Record<string, unknown>).document;
});

function flattenVars(style: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (value: unknown): void => {
    if (value == null || typeof value !== 'object') return;
    if (Array.isArray(value)) {
      value.forEach(walk);
      return;
    }
    for (const [key, v] of Object.entries(value as Record<string, unknown>)) {
      if (key.startsWith('--') && typeof v === 'string') out[key] = v;
    }
  };
  walk(style);
  return out;
}

describe('ThemeProvider CSS-var scope', () => {
  it('defaults to modern and publishes its vars on document.documentElement on web', () => {
    let root: ReturnType<typeof create> | undefined;
    act(() => {
      root = create(
        <ThemeProvider>
          <View />
        </ThemeProvider>,
      );
    });

    expect(ROOT().getPropertyValue('--color-border')).toBe(themes.modern.colors.border);
    expect(ROOT().getPropertyValue('--color-card')).toBe(themes.modern.colors.card);
    expect(ROOT().getPropertyValue('--color-primary')).toBe(themes.modern.colors.primary);
    expect(ROOT().getPropertyValue('--radius-lg')).toBe(`${tokens.radius.lg}px`);
    root?.unmount();
  });

  it('republishes the vars when the theme switches to modern-dark', () => {
    let setThemeFn: (name: ThemeName) => void = () => {};
    let root: ReturnType<typeof create> | undefined;

    function Harness() {
      const { setTheme } = useTheme();
      setThemeFn = setTheme;
      return <View />;
    }

    act(() => {
      root = create(
        <ThemeProvider>
          <Harness />
        </ThemeProvider>,
      );
    });

    act(() => {
      setThemeFn('modern-dark');
    });

    expect(ROOT().getPropertyValue('--color-border')).toBe(themes['modern-dark'].colors.border);
    expect(ROOT().getPropertyValue('--color-card')).toBe(themes['modern-dark'].colors.card);
    root?.unmount();
  });

  it('keeps the vars inline on the provider View (native path unchanged)', () => {
    let root: ReturnType<typeof create> | undefined;
    act(() => {
      root = create(
        <ThemeProvider>
          <View />
        </ThemeProvider>,
      );
    });

    const views = root!.root.findAllByType(View as unknown as React.ComponentType);
    const withVars = views
      .map((instance) => flattenVars(instance.props.style))
      .find((vars) => vars['--color-border'] !== undefined);

    expect(withVars?.['--color-border']).toBe(themes.modern.colors.border);
    expect(withVars?.['--color-card']).toBe(themes.modern.colors.card);
    root?.unmount();
  });

  it('resolves a stored cupcake theme without crashing, and toggling from it lands on modern', () => {
    kvStoreMock.stored = 'cupcake';
    let toggleFn: () => void = () => {};
    let currentName: ThemeName | undefined;
    let root: ReturnType<typeof create> | undefined;

    function Harness() {
      const { themeName, toggleTheme } = useTheme();
      toggleFn = toggleTheme;
      currentName = themeName;
      return <View />;
    }

    try {
      act(() => {
        root = create(
          <ThemeProvider>
            <Harness />
          </ThemeProvider>,
        );
      });
      // The post-mount web effect reads the stored 'cupcake' (isThemeName passes).
      expect(currentName).toBe('cupcake');

      // 'cupcake' is not in the active sequence, so the toggle wraps to its first entry.
      act(() => {
        toggleFn();
      });
      expect(currentName).toBe('modern');
    } finally {
      root?.unmount();
      kvStoreMock.stored = null;
    }
  });

  it('removes the root vars on unmount', () => {
    let root: ReturnType<typeof create> | undefined;
    act(() => {
      root = create(
        <ThemeProvider>
          <View />
        </ThemeProvider>,
      );
    });
    expect(ROOT().getPropertyValue('--color-border')).not.toBe('');
    act(() => {
      root?.unmount();
    });
    expect(ROOT().getPropertyValue('--color-border')).toBe('');
  });
});

// NativeWind v5 resolves `var(--color-*)` inside className styles on native
// from the `VariableContext` (the inline `vars()` style on a plain View does
// NOT propagate to children on native — that is the web-only mechanism). The
// provider must therefore wrap the app tree in `VariableContextProvider` on
// native or every theme-colored border falls back to black.
describe('ThemeProvider native var context', () => {
  const setOs = (os: string | undefined) => {
    if (os === undefined) delete (globalThis as Record<string, unknown>).__TEST_RN_OS;
    else (globalThis as Record<string, unknown>).__TEST_RN_OS = os;
  };

  afterEach(() => setOs(undefined));

  it('exposes the theme vars through VariableContextProvider on native', () => {
    setOs('ios');
    let root: ReturnType<typeof create> | undefined;
    act(() => {
      root = create(
        <ThemeProvider>
          <View />
        </ThemeProvider>,
      );
    });

    const providers = root!.root.findAllByType(MockVariableContextProvider as unknown as React.ComponentType);
    expect(providers).toHaveLength(1);
    const value = providers[0].props.value as Record<string, string>;
    expect(value['--color-border']).toBe(themes.modern.colors.border);
    expect(value['--color-card']).toBe(themes.modern.colors.card);
    expect(value['--color-primary']).toBe(themes.modern.colors.primary);
    root?.unmount();
  });

  it('re-exposes the vars when the theme switches on native', () => {
    setOs('ios');
    let setThemeFn: (name: ThemeName) => void = () => {};
    let root: ReturnType<typeof create> | undefined;

    function Harness() {
      const { setTheme } = useTheme();
      setThemeFn = setTheme;
      return <View />;
    }

    act(() => {
      root = create(
        <ThemeProvider>
          <Harness />
        </ThemeProvider>,
      );
    });

    act(() => {
      setThemeFn('modern-dark');
    });

    const providers = root!.root.findAllByType(MockVariableContextProvider as unknown as React.ComponentType);
    expect(providers).toHaveLength(1);
    const value = providers[0].props.value as Record<string, string>;
    expect(value['--color-border']).toBe(themes['modern-dark'].colors.border);
    expect(value['--color-card']).toBe(themes['modern-dark'].colors.card);
    root?.unmount();
  });

  it('exposes the Q4 active theme list and modern default', () => {
    let available: ThemeName[] | undefined;
    let current: ThemeName | undefined;
    let root: ReturnType<typeof create> | undefined;

    function Harness() {
      const { availableThemes, themeName } = useTheme();
      available = availableThemes;
      current = themeName;
      return <View />;
    }

    act(() => {
      root = create(
        <ThemeProvider>
          <Harness />
        </ThemeProvider>,
      );
    });

    expect(available).toEqual(['modern', 'modern-dark']);
    expect(current).toBe('modern');
    expect(DEFAULT_THEME).toBe('modern');
    root?.unmount();
  });

  it('does not render VariableContextProvider on web (web path unchanged)', () => {
    let root: ReturnType<typeof create> | undefined;
    act(() => {
      root = create(
        <ThemeProvider>
          <View />
        </ThemeProvider>,
      );
    });
    expect(root!.root.findAllByType(MockVariableContextProvider as unknown as React.ComponentType)).toHaveLength(0);
    root?.unmount();
  });
});

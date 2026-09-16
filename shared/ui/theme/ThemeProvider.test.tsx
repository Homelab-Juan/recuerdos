import { act, create } from 'react-test-renderer';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { ThemeProvider, themes, tokens, useTheme } from '@/shared/ui/theme';
import { View } from 'react-native';

// nativewind's dist is not loadable by the test env's module pipeline, so mock
// `vars` with its real contract: an identity over `--`-prefixed keys, stringified.
vi.mock('nativewind', () => ({
  vars: (variables: Record<string, string | number>) =>
    Object.fromEntries(
      Object.entries(variables).map(([key, value]) => [
        key.startsWith('--') ? key : `--${key}`,
        String(value),
      ]),
    ),
}));

// The real react-native (react-native-web) cannot be parsed by the test env's
// vite SSR transform, so mock it the way `themes.contrast.test.ts` does. The
// mock keeps `Platform.OS === 'web'` (matching react-native-web) so the
// provider takes its web code path, and a renderable `View`.
vi.mock('react-native', () => {
  // Renders children (the provider's subtree must stay alive) but no DOM of
  // its own, so react-test-renderer can still inspect style props.
  function MockView(props: { style?: unknown; children?: React.ReactNode }) {
    return props.children ?? null;
  }
  MockView.displayName = 'View';
  return {
    Platform: {
      OS: 'web',
      select: (options: Record<string, unknown>) => options.web ?? options.default ?? options.ios,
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
  it('publishes the theme vars on document.documentElement on web', () => {
    let root: ReturnType<typeof create> | undefined;
    act(() => {
      root = create(
        <ThemeProvider>
          <View />
        </ThemeProvider>,
      );
    });

    expect(ROOT().getPropertyValue('--color-border')).toBe(themes.cupcake.colors.border);
    expect(ROOT().getPropertyValue('--color-card')).toBe(themes.cupcake.colors.card);
    expect(ROOT().getPropertyValue('--color-primary')).toBe(themes.cupcake.colors.primary);
    expect(ROOT().getPropertyValue('--radius-lg')).toBe(`${tokens.radius.lg}px`);
    root?.unmount();
  });

  it('republishes the vars when the theme switches', () => {
    let setThemeFn: (name: 'cupcake' | 'modern') => void = () => {};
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
      setThemeFn('modern');
    });

    expect(ROOT().getPropertyValue('--color-border')).toBe(themes.modern.colors.border);
    expect(ROOT().getPropertyValue('--color-card')).toBe(themes.modern.colors.card);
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

    expect(withVars?.['--color-border']).toBe(themes.cupcake.colors.border);
    expect(withVars?.['--color-card']).toBe(themes.cupcake.colors.card);
    root?.unmount();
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

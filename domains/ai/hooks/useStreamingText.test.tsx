import { createElement, useState } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import TestRenderer, { act, create } from 'react-test-renderer';

/**
 * The progressive reveal.
 *
 * The only behaviour worth locking down is the reduced-motion one: a reply must
 * appear whole and stay whole, because a half-revealed sentence is worse than
 * either a fast animation or none. Everything else here is a presentation detail
 * that must not block the text from arriving.
 */
const reduceMotion = vi.hoisted(() => ({ value: true as boolean | null }));

vi.mock('react-native', () => ({
  AccessibilityInfo: {
    isReduceMotionEnabled: () => Promise.resolve(reduceMotion.value === true),
  },
}));

const { useStreamingText, usePrefersReducedMotion } = await import('./useStreamingText');

const REPLY = 'One more session and it is a good day.';

function Probe({ text, motion }: { text: string; motion: boolean | null }) {
  const { shown, done } = useStreamingText(text, motion);
  return createElement('Text', { testID: 'probe', children: `${shown}|${done ? 'done' : 'typing'}` });
}

function renderProbe(motion: boolean | null, text = REPLY) {
  let renderer!: TestRenderer.ReactTestRenderer;
  act(() => {
    renderer = create(createElement(Probe, { text, motion }));
  });
  // `toJSON` hoists children out of props, so the rendered text lives there.
  const read = (): string => {
    const box: { value: string | null } = { value: null };
    const walk = (node: unknown): void => {
      if (box.value || !node || typeof node !== 'object') return;
      const candidate = node as { props?: Record<string, unknown>; children?: unknown };
      if (candidate.props?.testID === 'probe') {
        box.value = Array.isArray(candidate.children)
          ? candidate.children.join('')
          : String(candidate.children ?? '');
        return;
      }
      const children = candidate.children;
      if (Array.isArray(children)) children.forEach(walk);
      else if (children && typeof children === 'object') walk(children);
    };
    walk(renderer.toJSON());
    return box.value ?? '';
  };
  return { read, unmount: () => act(() => renderer.unmount()) };
}

beforeEach(() => {
  reduceMotion.value = true;
});

describe('useStreamingText', () => {
  it('shows the whole reply immediately when reduced motion is on', () => {
    const view = renderProbe(true);
    expect(view.read()).toBe(`${REPLY}|done`);
    view.unmount();
  });

  it('treats an unanswered system preference as reduced, never as licence to animate', () => {
    // The screen resolves the preference on mount; before it answers, a reply must
    // not be shown partially on the strength of a missing answer.
    const view = renderProbe(null);
    expect(view.read()).toBe(`${REPLY}|done`);
    view.unmount();
  });

  it('reveals the reply progressively when motion is allowed', async () => {
    vi.useFakeTimers();
    try {
      const view = renderProbe(false);
      expect(view.read()).not.toContain('|done');
      expect(view.read().length).toBeLessThan(REPLY.length);

      await act(async () => {
        vi.advanceTimersByTime(4_000);
      });
      expect(view.read()).toBe(`${REPLY}|done`);
      view.unmount();
    } finally {
      vi.useRealTimers();
    }
  });

  it('reveals a long reply within its cap rather than taking seconds', async () => {
    vi.useFakeTimers();
    try {
      const long = new Array(120).fill('word').join(' ') + '.';
      const view = renderProbe(false, long);
      await act(async () => {
        vi.advanceTimersByTime(4_000);
      });
      expect(view.read()).toBe(`${long}|done`);
      view.unmount();
    } finally {
      vi.useRealTimers();
    }
  });

  it('starts a new reveal when the text changes', async () => {
    vi.useFakeTimers();
    try {
      let setText!: (value: string) => void;
      function Switch() {
        const [text, set] = useState('first reply');
        setText = set;
        const { shown } = useStreamingText(text, false);
        return createElement('Text', { testID: 'switch', children: shown });
      }
      let renderer!: TestRenderer.ReactTestRenderer;
      act(() => {
        renderer = create(createElement(Switch));
      });
      await act(async () => {
        vi.advanceTimersByTime(4_000);
      });
      expect(JSON.stringify(renderer.toJSON())).toContain('first reply');

      act(() => setText('second reply'));
      // Not the tail of the previous reveal: the new text starts from zero.
      expect(JSON.stringify(renderer.toJSON())).not.toContain('first reply');
      expect(JSON.stringify(renderer.toJSON())).not.toContain('second reply');

      await act(async () => {
        vi.advanceTimersByTime(4_000);
      });
      expect(JSON.stringify(renderer.toJSON())).toContain('second reply');
      act(() => renderer.unmount());
    } finally {
      vi.useRealTimers();
    }
  });

  it('handles an empty reply without stalling', () => {
    const view = renderProbe(false, '');
    expect(view.read()).toBe('|done');
    view.unmount();
  });
});

describe('usePrefersReducedMotion', () => {
  it('resolves the platform answer', async () => {
    let result: boolean | null | undefined;
    function Probe() {
      result = usePrefersReducedMotion();
      return null;
    }
    let renderer!: TestRenderer.ReactTestRenderer;
    await act(async () => {
      renderer = create(createElement(Probe));
    });
    expect(result).toBe(true);
    act(() => renderer.unmount());
  });

  it('falls back to motion allowed when the platform cannot answer', async () => {
    reduceMotion.value = null;
    let result: boolean | null | undefined;
    function Probe() {
      result = usePrefersReducedMotion();
      return null;
    }
    let renderer!: TestRenderer.ReactTestRenderer;
    await act(async () => {
      renderer = create(createElement(Probe));
    });
    expect(result).toBe(false);
    act(() => renderer.unmount());
  });
});

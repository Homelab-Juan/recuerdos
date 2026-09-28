/**
 * Progressive reveal for a reply.
 *
 * A reply arrives whole, from a pure function, with no token stream to render —
 * so the "typing" is a timed reveal of text that already exists. It is a
 * presentation affordance only: the text is never re-worded while it plays, and
 * the reveal is capped so it never delays reading by more than a beat.
 *
 * Reduced motion turns the effect off rather than shortening it. An animation
 * that exists only to decorate a paragraph is exactly what the setting is about,
 * and a half-revealed sentence is worse than a whole one. `null` — "the system
 * has not answered yet" — is treated as reduced, so a reply is never shown
 * partially on the strength of a missing answer: the screen resolves the
 * preference on mount, long before a turn exists.
 */
import { useEffect, useState } from 'react';
import { AccessibilityInfo } from 'react-native';

/** Per-word cadence, and a ceiling so a long reply never takes seconds to settle. */
const WORD_INTERVAL_MS = 26;
const MAX_DURATION_MS = 1_400;

export type StreamingText = {
  /** The slice of the reply to render right now. */
  shown: string;
  /** True once the whole reply is visible. */
  done: boolean;
};

/** `null` until the platform has answered. */
export function usePrefersReducedMotion(): boolean | null {
  const [reduced, setReduced] = useState<boolean | null>(null);

  useEffect(() => {
    let live = true;
    const ask = typeof AccessibilityInfo?.isReduceMotionEnabled === 'function'
      ? AccessibilityInfo.isReduceMotionEnabled()
      : Promise.resolve(false);

    void Promise.resolve(ask)
      .then((value) => {
        if (live) setReduced(value === true);
      })
      .catch(() => {
        if (live) setReduced(false);
      });

    return () => {
      live = false;
    };
  }, []);

  return reduced;
}

/** Split on spaces but keep them, so the revealed slice is always valid prose. */
function wordsOf(text: string): string[] {
  return text.match(/\S+\s*/g) ?? [];
}

/**
 * Reveal `text` word by word. Re-runs on a new `text`, so a new reply starts its
 * own reveal instead of continuing a stale one.
 */
export function useStreamingText(
  text: string,
  reduceMotion: boolean | null = null,
  intervalMs: number = WORD_INTERVAL_MS,
): StreamingText {
  const skip = reduceMotion !== false;
  const words = wordsOf(text);
  const [count, setCount] = useState(0);

  useEffect(() => {
    if (skip || words.length === 0) {
      setCount(words.length);
      return;
    }

    setCount(0);
    const step = Math.max(8, Math.min(intervalMs, Math.floor(MAX_DURATION_MS / words.length)));
    const timer = setInterval(() => {
      setCount((current) => {
        if (current >= words.length) {
          clearInterval(timer);
          return current;
        }
        return current + 1;
      });
    }, step);

    return () => clearInterval(timer);
  }, [text, skip, intervalMs, words.length]);

  const visible = skip ? words.length : Math.min(count, words.length);
  return { shown: words.slice(0, visible).join(''), done: visible >= words.length };
}

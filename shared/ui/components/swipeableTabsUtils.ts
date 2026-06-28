// Pure TypeScript — no React Native or Reanimated imports.
// Extracted from SwipeableTabs so it can be unit-tested in edge-runtime.

export type TabHeaderLayout = {
  x: number;
  width: number;
};

/**
 * Linearly interpolates the active-tab indicator's position and width
 * from a list of measured header layouts and a continuous scroll offset.
 *
 * Called both on the Reanimated UI thread (via `'worklet'` in the
 * component) and directly in unit tests.
 */
export function interpolateIndicator(
  scrollX: number,
  containerWidth: number,
  layouts: TabHeaderLayout[]
): { x: number; width: number; opacity: number } {
  'worklet';
  if (!layouts || layouts.length === 0 || containerWidth === 0) {
    return { x: 0, width: 0, opacity: 0 };
  }

  const progress = scrollX / containerWidth;
  const index = Math.floor(progress);
  const ratio = progress - index;

  let x = 0;
  let width = 0;

  if (index < 0) {
    x = layouts[0].x;
    width = layouts[0].width;
  } else if (index >= layouts.length - 1) {
    const last = layouts[layouts.length - 1];
    x = last.x;
    width = last.width;
  } else {
    const current = layouts[index];
    const next = layouts[index + 1];
    if (current && next) {
      x = current.x + (next.x - current.x) * ratio;
      width = current.width + (next.width - current.width) * ratio;
    }
  }

  return { x, width, opacity: 1 };
}

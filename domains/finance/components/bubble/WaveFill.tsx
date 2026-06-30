// ── Wave fill ──────────────────────────────────────────────────────────────
//
// Animated liquid-level fill at R/P ratio. Reanimated v4 with
// `useFrameCallback` driving a `phase` shared value on the UI thread;
// the SVG path `d` is recomputed from `phase` via `useDerivedValue`.
//
// Two layers (when ratio > 1): primary wave in the category's own
// color, overflow layer in a darker shade. Both share the same
// `phase` clock (different speeds) so the layers drift in lockstep
// without a horizontal jump on materialization events.
//
// The `translateY` of the wave (the water level) tracks `ratio` with
// `withTiming` so the level smoothly rises when the realized number
// grows. The phase is independent of `ratio` — that's how the spec's
// "no jump on pending→realized swap" requirement is honored at the
// visual level (the data layer ensures `R` doesn't change on the
// swap, so the level doesn't either).

import type { ReactNode } from 'react';
import { useEffect } from 'react';
import { StyleSheet, View } from 'react-native';
import Svg, { Circle, ClipPath, Defs, G, Path } from 'react-native-svg';
import Animated, {
  Easing,
  useAnimatedProps,
  useDerivedValue,
  useFrameCallback,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';

const AnimatedPath = Animated.createAnimatedComponent(Path);

export type WaveFillProps = {
  size: number;
  ratio: number;
  color: string;
  colorDeep: string;
  /** When false, the animation is paused (initial mount only). */
  animate?: boolean;
  /**
   * SVG content rendered after the wave paths, inside the same
   * `<svg>` element. Used by the bubble to place the outline
   * `Circle` and the label `Text` elements on top of the wave —
   * keeping everything in a single SVG avoids the cross-platform
   * `div`/`svg` stacking issue that hid the labels on web.
   */
  children?: ReactNode;
};

/** Loop period of the primary wave, in ms. Matches the mockup. */
const PRIMARY_PERIOD_MS = 4500;
/** Wave amplitude as a fraction of the bubble size. */
const AMPLITUDE_FRACTION = 0.12;

export function WaveFill({
  size,
  ratio,
  color,
  colorDeep,
  animate = true,
  children,
}: WaveFillProps) {
  const phase = useSharedValue(0);
  const ratioShared = useSharedValue(ratio);

  // Track `ratio` changes and animate the level with a short timing.
  useEffect(() => {
    ratioShared.value = withTiming(ratio, {
      duration: 500,
      easing: Easing.out(Easing.cubic),
    });
  }, [ratio, ratioShared]);

  // Idle phase animation. `useFrameCallback` is the documented
  // Reanimated v4 way to advance a shared value every frame.
  useFrameCallback((info) => {
    if (!animate) return;
    const dt = info.timeSincePreviousFrame ?? 16.67;
    phase.value = (phase.value + dt / PRIMARY_PERIOD_MS) % 1;
  });

  // The path `d` for the primary wave. The shape is a closed quad
  // that fills from the bottom of the SVG box up to a level
  // controlled by `ratioShared`. `phase` morphs the curve
  // horizontally so the surface gently undulates.
  //
  // IMPORTANT: the body of this `useDerivedValue` callback runs as
  // a worklet on the UI thread. In Reanimated 4, worklets can only
  // call other worklets — calling a regular JS function (like the
  // helper `makeWavePath` we used to have below) throws the
  // "Tried to synchronously call a non-worklet function" crash.
  // The path math is therefore inlined here, with every dependency
  // (size, amplitude) captured as closure constants from the
  // component scope. `Math.sin`, `Math.min`, and string templates
  // are worklet-safe built-ins.
  const primaryD = useDerivedValue(() => {
    const p = phase.value;
    const r = ratioShared.value;
    const w = size * 1.5;
    const h = size;
    const amplitude = size * AMPLITUDE_FRACTION;
    const visibleRatio = Math.max(0, Math.min(r, 1));
    const y = h - h * visibleRatio;
    const cp1x = w * 0.25;
    const cp1y = y - amplitude;
    const cp2x = w * 0.75;
    const cp2y = y + amplitude;
    const drift = Math.sin(p * Math.PI * 2) * amplitude * 0.3;
    return (
      `M0,${y + drift} ` +
      `C${cp1x},${cp1y + drift} ` +
      `${cp2x},${cp2y + drift} ` +
      `${w},${y - drift} ` +
      `L${w},${h} L0,${h} Z`
    );
  });

  // The overflow layer uses an inverted phase (shifted by 0.5) so
  // the two layers feel like two bodies of water at different
  // times. Same inline pattern as `primaryD`.
  const overflowD = useDerivedValue(() => {
    const p = (phase.value + 0.5) % 1;
    const r = Math.max(0, ratioShared.value - 1);
    const w = size * 1.5;
    const h = size;
    const amplitude = size * AMPLITUDE_FRACTION;
    const visibleRatio = Math.max(0, Math.min(r, 1));
    const y = h - h * visibleRatio;
    const cp1x = w * 0.25;
    const cp1y = y + amplitude; // inverted from primary
    const cp2x = w * 0.75;
    const cp2y = y - amplitude; // inverted from primary
    const drift = Math.sin(p * Math.PI * 2) * amplitude * 0.3;
    return (
      `M0,${y + drift} ` +
      `C${cp1x},${cp1y + drift} ` +
      `${cp2x},${cp2y + drift} ` +
      `${w},${y - drift} ` +
      `L${w},${h} L0,${h} Z`
    );
  });

  const showOverflow = ratio > 0.999;
  const clipId = `circle-${size}`;

  // Always declare both animatedProps at the top level (React
  // rules of hooks: no conditional hook calls). Conditionally
  // mount the overflow AnimatedPath in the JSX below.
  const primaryProps = useAnimatedProps(() => ({ d: primaryD.value }));
  const overflowProps = useAnimatedProps(() => ({ d: overflowD.value }));

  // The `<View>` wraps the SVG; the SVG is positioned absolutely
  // inside the bubble's bounding box (the parent passes size x size).
  // `children` (e.g. the bubble outline + label `Text`s) is rendered
  // as a direct child of the outer `<svg>`, *after* the clipped
  // wave group, so it paints on top of the wave while sharing the
  // same SVG element. This avoids the `div`/`svg` sibling stacking
  // issue that hid the labels on web.
  return (
    <View style={[StyleSheet.absoluteFill, styles.clip]}>
      <Svg width={size} height={size} viewBox={`0 0 ${size} ${size}`}>
        <Defs>
          <ClipPath id={clipId}>
            <Circle cx={size / 2} cy={size / 2} r={size / 2 - 2} />
          </ClipPath>
        </Defs>
        <G clipPath={`url(#${clipId})`}>
          <AnimatedPath
            fill={color}
            animatedProps={primaryProps}
          />
          {showOverflow ? (
            <AnimatedPath
              fill={colorDeep}
              animatedProps={overflowProps}
            />
          ) : null}
        </G>
        {children}
      </Svg>
    </View>
  );
}

const styles = StyleSheet.create({
  clip: {
    overflow: 'hidden',
    borderRadius: 9999,
  },
});

// ── Bubble primitive (new, bubble redesign) ────────────────────────────────
//
// Replaces the existing `domains/finance/components/Bubble.tsx:43`.
// Renders a single bubble in the redesigned budget view. M3 wires in
// the WaveFill so the bubble's interior shows a liquid-level fill
// at R/P.

import { useEffect } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import Svg, { Circle, Text as SvgText } from 'react-native-svg';
import Animated, {
  interpolate,
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withSequence,
  withSpring,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';

import { t } from '@/i18n';
import { formatFinanceAmount } from '../../utils';
import { getContrastTextColor } from '@/shared/utils/colorUtils';
import { cupcakeBubble } from '@/shared/ui/theme/bubbleTokens';
import type { BubbleNode } from './layout';
import { WaveFill } from './WaveFill';

export type BubbleSlot =
  | 'center'
  | 'peer'
  | 'overflow'
  | 'collapse'
  | 'pinned-savings'
  | 'pinned-investment';

export type BubbleProps = {
  id: string;
  node: BubbleNode;
  /** Center of the bubble's bounding box (in canvas coordinates). */
  x: number;
  y: number;
  r: number;
  slot: BubbleSlot;
  /** Index for the entrance stagger (M4+). Currently unused in M2. */
  index: number;
  onPress: (id: string) => void;
  /** i18n label for the P: line, e.g. "P". */
  pLabel: string;
  /** i18n label for the R: line, e.g. "R". */
  rLabel: string;
  /**
   * M4: the canvas's shared transition value, 0 = before tap,
   * 1 = settled. When undefined, the bubble uses a static
   * per-index entrance spring (M2 behavior).
   */
  transition?: SharedValue<number>;
  /**
   * M4: the role this bubble plays in the current transition.
   * Drives which interpolation curve is applied.
   */
  transitionRole?:
    | 'static'
    | 'fading-out'
    | 'old-center'
    | 'tapped'
    | 'new-center'
    | 'fading-in'
    | 'center-unchanged';
  /** M4: the captured peer-slot rect of the tapped bubble (only
   *  set when `transitionRole === 'tapped'`). */
  startRect?: { x: number; y: number; r: number };
  /** M4: the new center rect of the tapped bubble (only set when
   *  `transitionRole === 'tapped'`). */
  endRect?: { x: number; y: number; r: number };
  /**
   * Label ink on light fills. Defaults to the cupcake bubble palette
   * (the historically rendered value); the canvas passes the active
   * theme's palette.
   */
  ink?: string;
  /** Label ink on dark fills / flat bubbles. Same defaulting as `ink`. */
  inkInverse?: string;
};

function isColorLight(hex: string): boolean {
  if (!hex || hex[0] !== '#' || hex.length !== 7) return true;
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  return (r * 299 + g * 587 + b * 114) / 1000 > 160;
}

function lightenColor(hex: string, factor: number): string {
  if (!hex || hex[0] !== '#' || hex.length !== 7) return hex;
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  const nr = Math.min(255, Math.round(r + (255 - r) * factor));
  const ng = Math.min(255, Math.round(g + (255 - g) * factor));
  const nb = Math.min(255, Math.round(b + (255 - b) * factor));
  return `#${nr.toString(16).padStart(2, '0')}${ng.toString(16).padStart(2, '0')}${nb.toString(16).padStart(2, '0')}`;
}

function darkenColor(hex: string, factor: number): string {
  if (!hex || hex[0] !== '#' || hex.length !== 7) return hex;
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  const nr = Math.max(0, Math.round(r * (1 - factor)));
  const ng = Math.max(0, Math.round(g * (1 - factor)));
  const nb = Math.max(0, Math.round(b * (1 - factor)));
  return `#${nr.toString(16).padStart(2, '0')}${ng.toString(16).padStart(2, '0')}${nb.toString(16).padStart(2, '0')}`;
}

export function Bubble({
  id,
  node,
  x,
  y,
  r,
  slot,
  index,
  onPress,
  pLabel,
  rLabel,
  transition,
  transitionRole,
  startRect,
  endRect,
  ink,
  inkInverse,
}: BubbleProps) {
  const scale = useSharedValue(0);
  const tapScale = useSharedValue(1);

  // Overflow / collapse / pinned bubbles use a flat fill (no wave
  // yet). For regular bubbles, the base fill is the category's
  // own color, slightly softened for the bubble's interior.
  const isFlat = slot === 'overflow' || slot === 'collapse';

  const baseColor = node.color;
  const softFillColor = isFlat
    ? baseColor
    : lightenColor(baseColor, 0.45);
  const strokeColor = darkenColor(baseColor, 0.2);
  const colorDeep = darkenColor(baseColor, 0.35);
  const inkColor = ink ?? cupcakeBubble.ink;
  const inkInverseColor = inkInverse ?? cupcakeBubble.inkInverse;
  const textColor = isColorLight(softFillColor) ? inkColor : inkInverseColor;

  useEffect(() => {
    if (transition) {
      // The canvas drives entrance/exit via the shared `transition`
      // value; this bubble's `animatedStyle` reads from it.
      return;
    }
    // Static (M2) entrance: spring + per-index stagger.
    const timer = setTimeout(() => {
      scale.value = withSpring(1, { damping: 22, stiffness: 300 });
    }, Math.min(index, 7) * 30);
    return () => clearTimeout(timer);
  }, [index, scale, transition]);

  const tapGesture = Gesture.Tap()
    .onEnd(() => {
      tapScale.value = withSequence(
        withTiming(0.93, { duration: 60 }),
        withSpring(1, { damping: 18 }),
      );
      runOnJS(onPress)(id);
    });

  // The animated style reads from the canvas's `transition` shared
  // value when present, and applies a per-role interpolation. The
  // math matches §3.2 of the plan.
  const animatedStyle = useAnimatedStyle(() => {
    'worklet';
    if (transition && transitionRole) {
      // Settled state (no drill in progress): the bubble is fully
      // visible at its layout position. The M2 useEffect above
      // returns early when `transition` is set, so we MUST handle
      // the static case here — otherwise the bubble stays at the
      // initial `scale.value = 0` and is invisible.
      if (transitionRole === 'static') {
        return {
          opacity: 1,
          transform: [{ scale: tapScale.value }],
        };
      }
      if (transitionRole === 'center-unchanged') {
        // The center has the same id in both the previous and
        // next levels (e.g. the Ingresos center, which stays
        // put when drilling from the root into the income
        // level). No fade, no scale change — the bubble just
        // stays at full opacity throughout the transition
        // while the peers fade out / in around it.
        return {
          opacity: 1,
          transform: [{ scale: tapScale.value }],
        };
      }
      const t = transition.value;
      if (transitionRole === 'fading-out' || transitionRole === 'old-center') {
        // Fade out: opacity 1→0, scale 1→0.7 (or 0.55 for old center).
        const outScale =
          transitionRole === 'old-center' ? 0.55 : 0.7;
        const range = transitionRole === 'old-center' ? [0, 0.65] : [0, 0.6];
        return {
          opacity: interpolate(t, range, [1, 0], 'clamp'),
          transform: [
            { scale: interpolate(t, range, [1, outScale], 'clamp') },
          ],
        };
      }
      if (transitionRole === 'fading-in' || transitionRole === 'new-center') {
        // Fade in: opacity 0→1, scale 0.6→1. Stagger for peers.
        const stagger = transitionRole === 'new-center' ? 0 : index * 0.05;
        const start = 0.55 + stagger;
        const end = Math.min(1, start + 0.35);
        return {
          opacity: interpolate(t, [start, end], [0, 1], 'clamp'),
          transform: [
            { scale: interpolate(t, [start, end], [0.6, 1], 'clamp') },
          ],
        };
      }
      if (transitionRole === 'tapped' && startRect && endRect) {
        // Move from peer-slot rect to the new center rect. The
        // bubble's `x/y/r` props hold the *current* rect; we
        // interpolate from startRect to endRect.
        const tx = interpolate(t, [0, 1], [startRect.x, endRect.x], 'clamp');
        const ty = interpolate(t, [0, 1], [startRect.y, endRect.y], 'clamp');
        const tr = interpolate(t, [0, 1], [startRect.r, endRect.r], 'clamp');
        // We render at the interpolated position by adjusting the
        // outer container's left/top with a translateX/translateY
        // (in addition to whatever the layout pass set). The
        // bubble's radius is interpolated via scale (relative to
        // the current r).
        const scaleFromR = tr / r;
        return {
          opacity: 1,
          transform: [
            { translateX: tx - x },
            { translateY: ty - y },
            { scale: scaleFromR },
          ],
        };
      }
    }
    // No `transition` shared value: this is the static-only code
    // path (used in tests / when the canvas drives layout but
    // not transitions). The M2 useEffect runs the spring
    // entrance.
    return {
      transform: [{ scale: scale.value * tapScale.value }],
      opacity: scale.value,
    };
  });

  const isCenter = slot === 'center';
  const showLabels = !isFlat;
  const nameFontSize = isCenter ? 14 : r > 50 ? 13 : r > 38 ? 11 : 10;
  const subFontSize = isCenter ? 13 : r > 50 ? 12 : r > 38 ? 11 : 10;
  const displayName = (() => {
    const raw = node.name;
    if (raw.startsWith('finance.')) return t(raw as any);
    return raw;
  })();

  const bubbleA11yLabel = `${displayName}: P ${formatFinanceAmount(node.P)}, R ${formatFinanceAmount(node.R)}`;

  // The wave fill is mounted for every non-flat bubble (center,
  // peer, pinned). The overflow / collapse / "‹ menos" bubbles
  // skip the wave (they're informational, not a budget bucket).
  const showWave = !isFlat;

  // The wave fill level: ratio = |R| / |P|. Use the absolute value
  // of P as the denominator so expense categories (P < 0) also
  // fill correctly — without this, a loan-linked expense bubble
  // with R = P (e.g. -232,11 / -232,11) would render empty because
  // the old guard `node.P > 0` short-circuited to ratio = 0. The
  // sign of P is conveyed by the accent color / icon, not by the
  // fill level.
  //
  // When P=0 (no budget) but the category is an expense with
  // realized transactions, force the overflow ratio so the
  // bubble renders fully filled with the darker overflow color.
  // Income categories with P=0 skip this — unbudgeted income is
  // not an alert state.
  const NO_BUDGET_OVERFLOW_RATIO = 2;
  const ratio = node.P !== 0
    ? Math.abs(node.R) / Math.abs(node.P)
    : (node.pillar === 'expense' && node.R !== 0)
      ? NO_BUDGET_OVERFLOW_RATIO
      : 0;

  const waveY = r * 2 * (1 - Math.min(Math.max(ratio, 0), 1));
  const dominantBg = ratio >= 1 ? colorDeep : node.color;
  const waveContrastFill = getContrastTextColor(dominantBg);
  const nameColor = isFlat ? inkInverseColor : ((showLabels ? r - 12 : r) >= waveY ? waveContrastFill : textColor);
  const line1Color = isFlat ? inkInverseColor : (r + 1 >= waveY ? waveContrastFill : textColor);
  const line2Color = isFlat ? inkInverseColor : ((isCenter ? r + 14 : r + 13) >= waveY ? waveContrastFill : textColor);

  // Shared SVG content (outline + labels) used by both the wave
  // branch (rendered as children of `WaveFill`'s `<svg>`) and the
  // flat branch (rendered inside a standalone `<Svg>`). Keeping
  // the labels inside the SAME svg as the wave avoids the
  // cross-platform `div`/`svg` sibling stacking issue that hid
  // the labels behind the wave fill on web.
  const bubbleContent = (
    <>
      <Circle
        cx={r}
        cy={r}
        r={r - 1}
        fill={showWave ? 'transparent' : softFillColor}
        stroke={strokeColor}
        strokeWidth={isCenter ? 2.5 : 1}
      />
      <SvgText
        x={r}
        y={showLabels ? r - 12 : r}
        textAnchor="middle"
        alignmentBaseline="central"
        fontSize={nameFontSize}
        fontWeight="700"
        fill={nameColor}
      >
        {displayName.length > 12
          ? displayName.slice(0, 11) + '…'
          : displayName}
      </SvgText>
      {showLabels && !isCenter ? (
        <>
          <SvgText
            x={r}
            y={r + 1}
            textAnchor="middle"
            alignmentBaseline="central"
            fontSize={subFontSize}
            fontWeight="700"
            fill={line1Color}
            opacity={0.9}
          >
            {`${pLabel}: ${formatFinanceAmount(node.P)}`}
          </SvgText>
          <SvgText
            x={r}
            y={r + 13}
            textAnchor="middle"
            alignmentBaseline="central"
            fontSize={subFontSize}
            fontWeight="700"
            fill={line2Color}
            opacity={0.9}
          >
            {`${rLabel}: ${formatFinanceAmount(node.R)}`}
          </SvgText>
        </>
      ) : null}
      {showLabels && isCenter ? (
        <>
          <SvgText
            x={r}
            y={r + 1}
            textAnchor="middle"
            alignmentBaseline="central"
            fontSize={subFontSize}
            fontWeight="700"
            fill={line1Color}
            opacity={0.9}
          >
            {`${pLabel}: ${formatFinanceAmount(node.P)}`}
          </SvgText>
          <SvgText
            x={r}
            y={r + 14}
            textAnchor="middle"
            alignmentBaseline="central"
            fontSize={subFontSize}
            fontWeight="700"
            fill={line2Color}
            opacity={0.9}
          >
            {`${rLabel}: ${formatFinanceAmount(node.R)}`}
          </SvgText>
        </>
      ) : null}
    </>
  );

  return (
    <Animated.View
      style={[
        styles.bubbleContainer,
        { left: x - r, top: y - r, width: r * 2, height: r * 2 },
        animatedStyle,
      ]}
    >
      <GestureDetector gesture={tapGesture}>
        <Pressable
          style={styles.bubbleInner}
          accessibilityLabel={bubbleA11yLabel}
        >
          {showWave ? (
            <View
              role="img"
              aria-label={bubbleA11yLabel}
              style={[StyleSheet.absoluteFill, styles.waveWrap]}
            >
              <WaveFill
                size={r * 2}
                ratio={ratio}
                color={node.color}
                colorDeep={colorDeep}
              >
                {bubbleContent}
              </WaveFill>
            </View>
          ) : (
            <Svg role="img" aria-label={bubbleA11yLabel} width={r * 2} height={r * 2}>
              {bubbleContent}
            </Svg>
          )}
        </Pressable>
      </GestureDetector>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  bubbleContainer: {
    position: 'absolute',
  },
  bubbleInner: {
    width: '100%',
    height: '100%',
    justifyContent: 'center',
    alignItems: 'center',
  },
  waveWrap: {
    overflow: 'hidden',
    borderRadius: 9999,
  },
});

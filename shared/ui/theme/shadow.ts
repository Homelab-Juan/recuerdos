import { Platform, type ViewStyle } from 'react-native';

/**
 * Platform-aware shadow styles.
 *
 * react-native-web 0.21 deprecates the `shadow*` style props in favour of a
 * single CSS `boxShadow`, and warns once per page when it sees one. That warning
 * is not cosmetic: react-native-web's LogBox then mounts a toast into the page,
 * and the toast's own markup is what the axe a11y gate flags (`button-name`,
 * `nested-interactive`) on `/finance/recurrentes`. iOS and Android still need
 * `shadowColor`/`shadowOffset`/`shadowRadius` (and `elevation` on Android), so a
 * blind rename to `boxShadow` would silently drop native shadows.
 *
 * `shadow()` emits the shape the current platform actually understands, so both
 * platforms keep their shadows and neither gets a deprecation warning.
 *
 * RN 0.86 types `ViewStyle` with both `boxShadow` and the legacy `shadow*`
 * props, so the union below type-checks on native and web alike.
 */

type Hex = `#${string}`;

export type ShadowSpec = {
  /** Shadow colour; a hex string (`#0b1220`) or any CSS/rgba() string. */
  color: string;
  /** 0–1, applied to `color` on web (CSS has no separate shadow opacity). */
  opacity: number;
  offsetX?: number;
  /** Defaults to 0, matching RN's `shadowOffset` default. */
  offsetY?: number;
  radius: number;
  /** Android elevation; ignored on web and iOS. */
  elevation: number;
};

/**
 * Applies an alpha channel to a hex colour. Anything that is not a 3/6/8-digit
 * hex (rgb()/rgba()/hsl() theme colours, `transparent`) is returned untouched
 * and composited with the browser's own `color-mix`-free path — callers that
 * need a real alpha pass an rgba() string instead.
 */
function withAlpha(color: string, opacity: number): string {
  if (!color.startsWith('#')) return color;
  const hex = color.slice(1);
  const expand = hex.length === 3 || hex.length === 4 ? hex.slice(0, 3).split('').map((c) => c + c).join('') : hex;
  if (expand.length < 6) return color;
  const r = parseInt(expand.slice(0, 2), 16);
  const g = parseInt(expand.slice(2, 4), 16);
  const b = parseInt(expand.slice(4, 6), 16);
  if ([r, g, b].some((n) => Number.isNaN(n))) return color;
  return `rgba(${r}, ${g}, ${b}, ${opacity})`;
}

/**
 * The platform's own shadow style for `spec`.
 *
 * Web gets `boxShadow: "<x>px <y>px <blur>px <color>"` (no spread, matching the
 * legacy three-value RNW conversion exactly). Native gets the `shadow*` quartet
 * plus `elevation`.
 */
export function shadow(spec: ShadowSpec): ViewStyle {
  const { color, opacity, offsetX = 0, offsetY = 0, radius, elevation } = spec;
  if (Platform.OS === 'web') {
    return { boxShadow: `${offsetX}px ${offsetY}px ${radius}px ${withAlpha(color, opacity)}` };
  }
  return {
    shadowColor: color as Hex,
    shadowOpacity: opacity,
    shadowOffset: { width: offsetX, height: offsetY },
    shadowRadius: radius,
    elevation,
  };
}

/**
 * The same shadow with a different colour — for the many call sites that keep
 * geometry in a StyleSheet and override only `shadowColor` with the theme token.
 * A partial override is impossible once the web style collapses to one
 * `boxShadow` string, so the whole spec is rebuilt here instead.
 */
export function shadowWithColor(base: Omit<ShadowSpec, 'color'>, color: string): ViewStyle {
  return shadow({ ...base, color });
}

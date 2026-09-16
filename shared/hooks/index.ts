// Root hooks barrel: generic, domain-agnostic hooks only.
// Feature hooks live inside their own domain folder.
export { useFocusOnRouteChange } from './useFocusOnRouteChange';
export { useFontScale } from './useFontScale';
export { isWideLayoutWidth, useResponsiveLayout, useWideLayout, WIDE_LAYOUT_BREAKPOINT } from './useResponsiveLayout';
export { useOrientation } from './useOrientation';
export { useStaleWhileRevalidate } from './useStaleWhileRevalidate';
export type { StaleWhileRevalidateOptions, StaleWhileRevalidateResult } from './useStaleWhileRevalidate';

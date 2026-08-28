// Root hooks barrel: generic, domain-agnostic hooks only.
// Feature hooks live inside their own domain folder.
export { useFontScale } from './useFontScale';
export { useResponsiveLayout } from './useResponsiveLayout';
export { useOrientation } from './useOrientation';
export { useStaleWhileRevalidate } from './useStaleWhileRevalidate';
export type { StaleWhileRevalidateOptions, StaleWhileRevalidateResult } from './useStaleWhileRevalidate';

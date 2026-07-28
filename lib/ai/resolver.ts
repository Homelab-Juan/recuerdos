import { Platform } from 'react-native';
import type { LocalModelDriver, ModelManifest } from './types';

/**
 * Resolves a driver for a SPECIFIC manifest. The manifest's `driverId` decides
 * which driver factory to use; `isAvailable()` decides whether to keep it or
 * fall through. Selection order for a given manifest:
 *
 *   1. If manifest.driverId === 'apple-foundation' and Platform.OS === 'ios':
 *        try AppleFoundationDriver(manifest); if isAvailable() -> return it.
 *   2. If manifest.driverId === 'gemini-nano' and Platform.OS === 'android':
 *        try GeminiNanoDriver(manifest); if isAvailable() -> return it.
 *   3. Else (including llama-rn, or a native driver that wasn't available):
 *        LlamaRnDriver(manifest). This is the always-shipped fallback.
 *
 * If the selected driver's model files are NOT installed, it throws
 * ModelUnavailableError with routeToSettings: true — the UI (subtask 09) catches
 * this and offers "Manage models" instead of showing a bare error.
 *
 * On web, llama.rn can't load; the driver's isAvailable() returns false and
 * extractStructured() throws ModelUnavailableError(routeToSettings: false).
 * The UI hides the scan button on web (subtask 09) so this path is rarely hit.
 */
export async function resolveLocalModelDriver(
  manifest: ModelManifest,
): Promise<LocalModelDriver> {
  if (manifest.driverId === 'apple-foundation' && Platform.OS === 'ios') {
    const { createAppleFoundationDriver } = await import('./drivers/AppleFoundationDriver');
    const driver = createAppleFoundationDriver(manifest);
    if (await driver.isAvailable()) return driver;
  } else if (manifest.driverId === 'gemini-nano' && Platform.OS === 'android') {
    const { createGeminiNanoDriver } = await import('./drivers/GeminiNanoDriver');
    const driver = createGeminiNanoDriver(manifest);
    if (await driver.isAvailable()) return driver;
  } else if (manifest.driverId === 'gemini-api') {
    const { createGeminiApiDriver } = await import('./drivers/GeminiApiDriver');
    return createGeminiApiDriver(manifest);
  }

  const { createLlamaRnDriver } = await import('./drivers/LlamaRnDriver');
  const driver = createLlamaRnDriver(manifest);
  return driver;
}

/**
 * Convenience: resolve a driver for the user's SELECTED DEFAULT manifest
 * (from ModelRegistry, subtask 08). If no default is selected, uses the first
 * entry in MODEL_CATALOG. This is the function call sites (subtask 09) use —
 * they don't pick a manifest, they just ask for "the model."
 */
export async function getLocalModelDriver(): Promise<LocalModelDriver> {
  const { getDefaultManifest } = await import('./registry');
  const manifest = getDefaultManifest();
  return resolveLocalModelDriver(manifest);
}

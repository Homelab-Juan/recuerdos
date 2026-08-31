# 06 — Resolver (`lib/ai/resolver.ts`)

> Subtask: the platform-aware selector that returns the best available
> `LocalModelDriver` for a given **manifest** (v3 decision #4). Mirrors the
> `lib/db/driver.ts` pattern: `Platform.OS` check first, dynamic `import()`
> second, fallback last. **v3 change:** the resolver is manifest-driven and
> surfaces a route-to-Settings signal when the selected model isn't installed.

## Files to create / modify

| Path | Action |
|---|---|
| `lib/ai/resolver.ts` | **CREATE.** `resolveLocalModelDriver(manifest)` + `getLocalModelDriver()` (default-manifest convenience). |
| `lib/ai/index.ts` | **MODIFY.** Add `export * from './resolver'`. |

## Dependencies

- **`02-types-interfaces.md`** — `LocalModelDriver`, `ModelManifest`, `ModelUnavailableError`.
- **`04-llama-rn-driver.md`** — the fallback driver factory (`createLlamaRnDriver`).
- **`05-native-driver-stubs.md`** — the platform-preferred driver factories.
- **`08-model-management.md`** — `ModelRegistry` for the default-manifest lookup (the convenience function reads the user's selected default; if none selected, falls back to the first catalog entry).

## Reference: the pattern to match

`lib/db/driver.ts`:
```ts
import { Platform } from 'react-native'
export async function getDb() {
  if (Platform.OS === 'web') { const { getWaSqliteDb } = await import('./drivers/wa-sqlite'); return getWaSqliteDb(); }
  else { const { getExpoSqliteDb } = await import('./drivers/expo-sqlite'); return getExpoSqliteDb(); }
}
```
Conventions: `Platform.OS` check first (sync, no I/O), dynamic `import()` second (so the other platform's native module never loads), async function, no resolver-level caching (driver modules own their singletons).

## `lib/ai/resolver.ts` — full implementation

```ts
import { Platform } from 'react-native';
import type { LocalModelDriver, ModelManifest } from './types';
import { ModelUnavailableError } from './types';

/**
 * Resolves a driver for a SPECIFIC manifest. The manifest's `driverId` decides
 * which driver factory to use; `isAvailable()` decides whether to keep it or
 * fall through. Selection order for a given manifest:
 *
 *   1. If manifest.driverId === 'apple-foundation' and Platform.OS === 'ios':
 *        try AppleFoundationDriver(manifest); if isAvailable() → return it.
 *   2. If manifest.driverId === 'gemini-nano' and Platform.OS === 'android':
 *        try GeminiNanoDriver(manifest); if isAvailable() → return it.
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
  // Platform-preferred native drivers first (only if the manifest asks for them).
  if (manifest.driverId === 'apple-foundation' && Platform.OS === 'ios') {
    const { createAppleFoundationDriver } = await import('./drivers/AppleFoundationDriver');
    const driver = createAppleFoundationDriver(manifest);
    if (await driver.isAvailable()) return driver;
    // Fall through to llama.rn.
  } else if (manifest.driverId === 'gemini-nano' && Platform.OS === 'android') {
    const { createGeminiNanoDriver } = await import('./drivers/GeminiNanoDriver');
    const driver = createGeminiNanoDriver(manifest);
    if (await driver.isAvailable()) return driver;
    // Fall through to llama.rn.
  }

  // Default / fallback for all platforms. The llama.rn driver checks file
  // presence in isAvailable(); if files are missing, the CALLER should call
  // extractStructured() which throws ModelUnavailableError(routeToSettings).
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
```

> `./registry` is created in subtask 08 (`ModelRegistry`). To avoid a hard
> dependency cycle, subtask 08's `getDefaultManifest()` is a simple MMKV read
> with a fallback to `MODEL_CATALOG[0]`. If subtask 06 is implemented before
> 08, temporarily inline the fallback (`import { MODEL_CATALOG } from './catalog'; const manifest = MODEL_CATALOG[0];`) and swap to `getDefaultManifest()` once 08 lands.

## Why dynamic `import()`

Same as `lib/db/driver.ts`: static imports would bundle the native module for
every platform. On web, `import('llama.rn')` at module-eval crashes. Dynamic
`import()` inside the function body means the web bundle never evaluates
llama.rn unless reached — and the driver's own lazy import catches the failure.

## No resolver-level caching

The resolver does not memoize. Each driver factory creates a new instance per
call, but the instances are lightweight (state is `uninited` until first use).
If the UI wants to avoid repeated async calls, it can `useMemo` the result in a
hook (subtask 09 may introduce `useLocalModelDriver`).

## `lib/ai/index.ts` after this subtask

```ts
export * from './types';
export * from './resolver';
// Drivers NOT re-exported from the top-level barrel — call sites use the resolver.
```

## Acceptance criteria

- [ ] `lib/ai/resolver.ts` exports `resolveLocalModelDriver(manifest)` and `getLocalModelDriver()`.
- [ ] Both use `Platform.OS` + dynamic `import()`, matching `lib/db/driver.ts`.
- [ ] A manifest with `driverId: 'llama-rn'` always resolves to `LlamaRnDriver` (no platform check needed — it's the fallback).
- [ ] A manifest with `driverId: 'apple-foundation'` on iOS tries Apple first, falls through to llama.rn if unavailable.
- [ ] `getLocalModelDriver()` reads the default manifest from `ModelRegistry` (subtask 08), falling back to `MODEL_CATALOG[0]`.
- [ ] No static imports of driver modules at the top of `resolver.ts` — only `import type` from `./types` and `import { Platform }`.
- [ ] `npx tsc --noEmit` passes.

## Notes for the implementing agent

- The resolver is ~30 lines. Don't add caching, retry, or capability matching — that's a UI hook's job (subtask 09).
- The `routeToSettings` signal lives on `ModelUnavailableError`, not on the resolver. The resolver returns a driver; the driver throws when you try to use it and the files are missing. The UI catches the error and routes.
- If subtask 08 isn't implemented yet, use the inline fallback (`MODEL_CATALOG[0]`) for `getLocalModelDriver()` and leave a TODO to swap to `getDefaultManifest()`.
- A co-located `resolver.test.ts` is optional: mock the three driver factories, assert platform routing + fallthrough. Use `vi.mock()` per the project's hook-test conventions.

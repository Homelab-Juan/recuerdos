# 05 — Native Driver Stubs (`AppleFoundationDriver`, `GeminiNanoDriver`)

> Subtask: stub implementations so the resolver's shape (subtask 06) is final
> on day one. **v3 change:** both are **manifest-bound** (constructor takes a
> `ModelManifest`). Both still return `isAvailable() === false` unconditionally.
> No real inference logic. When real implementations land later, only the file
> internals change — the resolver and call sites stay identical.

## Files to create / modify

| Path | Action |
|---|---|
| `lib/ai/drivers/AppleFoundationDriver.ts` | **CREATE.** Stub (manifest-bound). |
| `lib/ai/drivers/GeminiNanoDriver.ts` | **CREATE.** Stub (manifest-bound). |
| `lib/ai/drivers/index.ts` | **MODIFY/CREATE.** Barrel re-exporting all drivers. |

## Dependencies

- **`02-types-interfaces.md`** — `LocalModelDriver`, `ModelManifest`, error classes, `DRIVER_IDS`.

## `AppleFoundationDriver.ts`

```ts
import type {
  ChatMessage,
  DriverCapabilities,
  ExtractInput,
  LocalModelDriver,
  ModelManifest,
} from '../types';
import {
  DRIVER_IDS,
  ModelUnavailableError,
  NotImplementedError,
} from '../types';

/**
 * STUB. Apple Foundation Models (iOS 26+) is NOT available in this phase.
 * `isAvailable()` returns `false` unconditionally so the resolver (subtask 06)
 * skips it and falls back to the llama.rn driver.
 *
 * Reasoning:
 *  - Apple Foundation Models supports text generation, embeddings,
 *    transcription, speech synthesis — but NOT image input as of this writing.
 *    Receipt extraction requires vision, so even a real Apple backend couldn't
 *    back `extractStructured({ imageUri })` today.
 *  - The React Native binding story is not settled.
 *
 * TODO (non-blocking): investigate whether a third-party RN bridge to
 * Foundation Models is usable in the EU under the DMA. This is a research item
 * for the future real-implementation task, NOT a blocker — the stub returns
 * false regardless of region.
 *
 * @see docs/local-ai/01-overview.md (non-goals)
 */
export class AppleFoundationDriver implements LocalModelDriver {
  readonly id = DRIVER_IDS.appleFoundation;
  readonly manifest: ModelManifest;

  constructor(manifest: ModelManifest) {
    this.manifest = manifest;
  }

  async isAvailable(): Promise<boolean> {
    return false;
  }

  capabilities(): DriverCapabilities {
    return {
      vision: false,
      streaming: true,
      contextWindowTokens: this.manifest.contextWindowTokens ?? 0,
    };
  }

  async extractStructured<T>(
    _input: ExtractInput,
    _schema: import('zod').ZodSchema<T>,
  ): Promise<T> {
    throw new ModelUnavailableError(this.manifest.id, [], false);
  }

  chat(
    _messages: ChatMessage[],
    _options?: { stream?: boolean; signal?: AbortSignal },
  ): AsyncIterable<string> | Promise<string> {
    throw new NotImplementedError(this.id);
  }
}

export function createAppleFoundationDriver(manifest: ModelManifest): AppleFoundationDriver {
  return new AppleFoundationDriver(manifest);
}
```

## `GeminiNanoDriver.ts`

```ts
import type {
  ChatMessage,
  DriverCapabilities,
  ExtractInput,
  LocalModelDriver,
  ModelManifest,
} from '../types';
import {
  DRIVER_IDS,
  ModelUnavailableError,
  NotImplementedError,
} from '../types';

/**
 * STUB. Gemini Nano / Android AICore is NOT available in this phase.
 * `isAvailable()` returns `false` unconditionally.
 *
 * Reasoning: no confirmed React Native binding for Gemini Nano / AICore.
 * When one lands, this file gets a real implementation and `isAvailable()`
 * becomes a runtime feature-detect. Vision support is uncertain for Nano.
 *
 * @see docs/local-ai/01-overview.md (non-goals)
 */
export class GeminiNanoDriver implements LocalModelDriver {
  readonly id = DRIVER_IDS.geminiNano;
  readonly manifest: ModelManifest;

  constructor(manifest: ModelManifest) {
    this.manifest = manifest;
  }

  async isAvailable(): Promise<boolean> {
    return false;
  }

  capabilities(): DriverCapabilities {
    return {
      vision: false,
      streaming: true,
      contextWindowTokens: this.manifest.contextWindowTokens ?? 0,
    };
  }

  async extractStructured<T>(
    _input: ExtractInput,
    _schema: import('zod').ZodSchema<T>,
  ): Promise<T> {
    throw new ModelUnavailableError(this.manifest.id, [], false);
  }

  chat(
    _messages: ChatMessage[],
    _options?: { stream?: boolean; signal?: AbortSignal },
  ): AsyncIterable<string> | Promise<string> {
    throw new NotImplementedError(this.id);
  }
}

export function createGeminiNanoDriver(manifest: ModelManifest): GeminiNanoDriver {
  return new GeminiNanoDriver(manifest);
}
```

## `lib/ai/drivers/index.ts` (barrel)

```ts
export * from './LlamaRnDriver';
export * from './AppleFoundationDriver';
export * from './GeminiNanoDriver';
```

## Acceptance criteria

- [ ] Both files exist, implement `LocalModelDriver`, take a `ModelManifest` constructor arg, and export a `create*Driver(manifest)` factory.
- [ ] `isAvailable()` returns `Promise.resolve(false)` — no platform checks, no I/O.
- [ ] `extractStructured()` throws `ModelUnavailableError` (not a generic Error) with `routeToSettings: false` (these are platform limitations, not "go install a model").
- [ ] `chat()` throws `NotImplementedError` with the driver's id.
- [ ] The Apple stub contains the EU/DMA TODO (non-blocking, clearly marked).
- [ ] No `react-native` `Platform` import (the resolver does platform gating).
- [ ] `npx tsc --noEmit` passes.

## Notes for the implementing agent

- The manifest-bound constructor is the only v3 change from v2. The stubs still hard-refuse.
- `routeToSettings: false` on these stubs because the failure is "this platform doesn't support this backend," not "you haven't downloaded the model." The llama.rn driver uses `routeToSettings: true` when files are missing.
- Do not add feature-detection logic. Hard `false` until a real implementation replaces the file.

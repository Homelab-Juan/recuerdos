# 02 — Types & Interfaces (`lib/ai/types.ts`)

> Subtask: define the shared driver contract and the **multi-model manifest**
> abstraction (v3 decision #4). Pure types and error classes — no runtime logic.

## Files to create / modify

| Path | Action |
|---|---|
| `lib/ai/types.ts` | **CREATE.** All interfaces + manifest types + error classes. |
| `lib/ai/index.ts` | **CREATE.** Barrel: `export * from './types'` (add `./resolver`, `./schemas` later as they land). |
| `package.json` | **MODIFY.** Add `zod` (type-only use in this file, but the package must resolve). This is the only new external dependency permitted by `00-decisions.md`. |

> `lib/ai/` mirrors the structural conventions of `lib/sync/` (interface +
> `providers/` impls + barrel) and `lib/db/` (resolver + `drivers/` impls).

## Dependencies

- **None.** First in the dependency graph.

## What `lib/ai/types.ts` must contain

### 1. `ModelFile` — one downloadable file in a manifest

A vision model needs **two** files (finding #1 from v2: a text model + an
mmproj projector). A text-only model needs one. `ModelFile` describes a single
file so a manifest can list any number.

```ts
export interface ModelFile {
  /** Stable filename on disk (e.g. `Qwen3VL-2B-Instruct-Q4_K_M.gguf`). */
  filename: string;
  /** Hugging Face repo id (e.g. `Qwen/Qwen3-VL-2B-Instruct-GGUF`). */
  hfRepo: string;
  /** Optional HF revision/commit sha. `undefined` = latest. */
  hfRevision?: string;
  /** Approximate size in bytes, for disk-usage UI + progress weighting. */
  sizeBytes: number;
  /** Role of this file in the two-stage init. */
  role: 'model' | 'mmproj';
}
```

### 2. `ModelManifest` — a describable, installable model (v3 decision #4)

A manifest is the unit a driver is built around and the unit the Settings UI
manages. Adding Gemma / newer Qwen / SmolVLM later = adding a manifest entry,
**not** changing business logic.

```ts
export interface ModelManifest {
  /** Stable unique id, e.g. `'qwen3-vl-2b'`. Used in MMKV + driver selection. */
  id: string;
  /** Human-readable name for the Settings list, e.g. "Qwen3-VL 2B". */
  displayName: string;
  /** One-line description for the Settings list. */
  description: string;
  /** Semantic version of the model files (for upgrade detection). */
  version: string;
  /** The files this model needs on disk (1 for text-only, 2 for vision). */
  files: ModelFile[];
  /** Which `LocalModelDriver` implementation backs this manifest. */
  driverId: 'llama-rn' | 'apple-foundation' | 'gemini-nano';
  /** Context window in tokens (informs prompt sizing). */
  contextWindowTokens: number;
  /** Whether this model can accept image input. */
  vision: boolean;
  /** Optional homepage/docs URL for the Settings list. */
  url?: string;
}
```

### 3. `DriverCapabilities`

```ts
export interface DriverCapabilities {
  vision: boolean;
  streaming: boolean;
  contextWindowTokens: number;
}
```

### 4. `ChatMessage`

```ts
export type ChatRole = 'system' | 'user' | 'assistant';

export interface ChatMessage {
  role: ChatRole;
  content: string;
}
```

### 5. `ExtractInput` and `ExtractOptions`

```ts
export interface ExtractInput {
  /** Local `file:///...` URI of an image (e.g. a receipt photo). */
  imageUri?: string;
  /** Free-form text to extract structure from. */
  text?: string;
}

export interface ExtractOptions {
  /** Abort an in-flight extraction. */
  signal?: AbortSignal;
}
```

> Exactly one of `imageUri` / `text` should be provided per call. The driver
> validates and throws `InvalidExtractInputError` if both are undefined or both set.

### 6. `LocalModelDriver` — **manifest-bound** (v3 decision #4)

The driver is constructed with a `ModelManifest` and serves that manifest only.
The resolver (subtask 06) picks the manifest, then the driver. This is what
makes the architecture multi-model: business logic asks for "the default
model," not "the llama.rn driver."

```ts
import type { ZodSchema } from 'zod';

export interface LocalModelDriver {
  readonly id: string;
  /** The manifest this driver instance was built from. */
  readonly manifest: ModelManifest;

  /**
   * Whether the model is INSTALLED and ready to run right now. For llama.rn
   * this checks that all manifest files exist on disk AND the two-stage init
   * has completed. **Does not trigger downloads** (v3: downloads are a
   * Settings concern, subtask 08). If not installed, returns false — the
   * caller (resolver) surfaces a route-to-Settings signal.
   */
  isAvailable(): Promise<boolean>;

  capabilities(): DriverCapabilities;

  /**
   * Structured extraction: image and/or text in → typed object out, validated
   * against `schema` with `schema.parse()`. The schema is **domain-agnostic
   * from the driver's perspective** (v3 decision #1): the driver does not know
   * what `T` is — the caller (finance domain) passes `ReceiptExtraction`.
   * Throws on validation failure / abort / model-not-installed — never coerces.
   */
  extractStructured<T>(
    input: ExtractInput,
    schema: ZodSchema<T>,
    options?: ExtractOptions,
  ): Promise<T>;

  /**
   * Chat / assistant. STUB for this phase. Throws `NotImplementedError`.
   * Exists so the resolver + call sites don't change when chat lands.
   */
  chat(
    messages: ChatMessage[],
    options?: { stream?: boolean; signal?: AbortSignal },
  ): AsyncIterable<string> | Promise<string>;
}
```

### 7. Error classes

All extend `LocalModelError` so call sites do one `instanceof` check, then narrow.

```ts
export class LocalModelError extends Error {
  constructor(message: string, public readonly code: string) {
    super(message);
    this.name = this.constructor.name;
  }
}

export class InvalidExtractInputError extends LocalModelError {
  constructor() {
    super('Extract requires exactly one of imageUri or text.', 'ai_invalid_input');
  }
}

/**
 * The model is not installed / not ready. Carries the manifest id and the
 * missing files so the UI can route to Settings (v3: no auto-download).
 * The `routeToSettings` flag is the signal the UI uses to offer the
 * "Manage models" action instead of a bare error.
 */
export class ModelUnavailableError extends LocalModelError {
  constructor(
    public readonly manifestId: string,
    public readonly missingFiles: string[],
    public readonly routeToSettings: boolean = true,
  ) {
    super(
      `Model '${manifestId}' is not installed (missing: ${missingFiles.join(', ')}).`,
      'ai_model_unavailable',
    );
  }
}

export class ExtractionSchemaError extends LocalModelError {
  constructor(
    public readonly rawOutput: string,
    issues: unknown,
  ) {
    super('Model output did not match the expected schema.', 'ai_schema_validation');
  }
}

export class ExtractionAbortedError extends LocalModelError {
  constructor() {
    super('Extraction was cancelled.', 'ai_aborted');
  }
}

export class NotImplementedError extends LocalModelError {
  constructor(driverId: string) {
    super(`chat() is not implemented for driver '${driverId}'.`, 'ai_not_implemented');
  }
}
```

### 8. Driver-id + capability constants

```ts
export const DRIVER_IDS = {
  llamaRn: 'llama-rn',
  appleFoundation: 'apple-foundation',
  geminiNano: 'gemini-nano',
} as const;
```

## `lib/ai/index.ts` (barrel — minimal on first landing)

```ts
export * from './types';
// Later subtasks add:
// export * from './resolver';
// ReceiptExtraction is NOT exported here — it lives in domains/finance (subtask 03).
```

> Do **not** re-export `ReceiptExtraction` from `lib/ai/`. It is a finance
> domain type. `lib/ai/` stays domain-agnostic so other domains can reuse the
> driver layer later.

## Acceptance criteria

- [ ] `lib/ai/types.ts` has all 8 sections above, exported exactly as named.
- [ ] `ModelManifest` + `ModelFile` exist (v3 decision #4) — `files: ModelFile[]` (not a single filename), so vision's two-file requirement is representable.
- [ ] `LocalModelDriver` has a `readonly manifest: ModelManifest` field (manifest-bound).
- [ ] `ModelUnavailableError` carries `manifestId`, `missingFiles`, and `routeToSettings` (v3: the UI routes to Settings, no auto-download).
- [ ] `lib/ai/index.ts` re-exports `./types`; does **not** re-export `ReceiptExtraction`.
- [ ] `zod` added to `package.json` dependencies.
- [ ] `npx tsc --noEmit` passes.
- [ ] No imports of `convex`, `react-native`, or any `domains/*` in `types.ts`. Only `zod` (type-only) is allowed.

## Notes for the implementing agent

- Use `import type { ZodSchema } from 'zod'` (type-only) in `types.ts` — zero runtime footprint.
- `DownloadProgress` (from v2) is **not** in this file — it moves to subtask 08 (model management), which owns downloads.
- Do not add `chat()` implementation — only the signature.
- Do not create the `drivers/` subfolder here; subtasks 04 and 05 do that.
- The manifest is the extension point. When designing it, ask: "could I add a Gemma 3 manifest by creating one object + one driver file, without touching business logic?" If yes, the design is right.

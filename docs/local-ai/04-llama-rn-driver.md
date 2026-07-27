# 04 — `LlamaRnDriver` Implementation

> Subtask: the one shipped driver. **v3 changes:** manifest-bound (constructed
> with a `ModelManifest`), **no auto-download on first use** (downloads are a
> Settings concern — subtask 08), and a simplified state machine. The two-file
> vision architecture from v2 **survives**: `initLlama()` + `initMultimodal()`.

## Files to create / modify

| Path | Action |
|---|---|
| `lib/ai/drivers/LlamaRnDriver.ts` | **CREATE.** Driver class + factory. |
| `lib/ai/drivers/index.ts` | **CREATE** (subtask 05 extends). Barrel: `export * from './LlamaRnDriver'`. |
| `package.json` | **MODIFY.** Add `llama.rn` (`mybigday/llama.rn`). Run `npm install mybigday/llama.rn`. |
| `lib/ai/catalog.ts` | **CREATE.** The shipped manifest (Qwen3-VL-2B). See "The shipped manifest" below. Subtask 08 imports this. |

## Dependencies

- **`02-types-interfaces.md`** — `LocalModelDriver`, `ModelManifest`, `ModelFile`, error classes, `DRIVER_IDS`.
- **`11-image-preprocessing.md`** — the driver receives a **preprocessed** image URI (EXIF-corrected, resized ~1600px, JPEG ~80-85%) from `ReceiptImageProcessor`. The driver must **not** call `expo-image-manipulator` directly — the caller (subtask 09) runs the processor first. Open Q C (compression) is now **RESOLVED**.

> **Domain isolation (authoritative):** the driver is generic over
> `ZodSchema<T>` and **must NOT import `ReceiptExtraction`** or anything from
> `domains/finance/`. The prompt is generic ("return only JSON matching this
> field spec"). The driver stays domain-agnostic.

## Image preprocessing (✅ open Q C RESOLVED in v3.1)

The driver receives a **preprocessed** image from `ReceiptImageProcessor`
(subtask 11): EXIF orientation corrected, resized to ~1600 px on the longest
side, compressed to JPEG at 80–85% quality. This was open question C; it is
now **RESOLVED** — `expo-image-manipulator` is the MVP implementation, behind
an `ImageProcessor` interface so the AI pipeline never imports it directly.

**Context budget note:** the ~1600 px + JPEG compression keeps the vision-token
cost within the 4096-token window for typical receipts. The driver simply
passes the preprocessed `imageUri` to llama.rn — it does not compress, resize,
or re-encode. If a future model needs different preprocessing, swap the
processor implementation (subtask 11), not the driver.

## The shipped manifest (`lib/ai/catalog.ts`)

This is the single manifest the MVP ships with. Filenames confirmed against
the Hugging Face API for `Qwen/Qwen3-VL-2B-Instruct-GGUF` (queried 2026-07-27).

```ts
import type { ModelManifest } from './types';

export const QWEN3_VL_2B_MANIFEST: ModelManifest = {
  id: 'qwen3-vl-2b',
  displayName: 'Qwen3-VL 2B',
  description: 'Vision-language model for receipt OCR. ~2.0 GB download.',
  version: '1.0.0',
  driverId: 'llama-rn',
  contextWindowTokens: 4096,
  vision: true,
  url: 'https://huggingface.co/Qwen/Qwen3-VL-2B-Instruct-GGUF',
  files: [
    {
      filename: 'Qwen3VL-2B-Instruct-Q4_K_M.gguf',
      hfRepo: 'Qwen/Qwen3-VL-2B-Instruct-GGUF',
      sizeBytes: 1_720_574_976,  // ~1.6 GB — the language model
      role: 'model',
    },
    {
      filename: 'mmproj-Qwen3VL-2B-Instruct-Q8_0.gguf',
      hfRepo: 'Qwen/Qwen3-VL-2B-Instruct-GGUF',
      sizeBytes: 445_000_000,    // ~445 MB — the multimodal projector
      role: 'mmproj',
    },
  ],
};

/** All manifests the app knows about (the catalog subtask 08 renders). */
export const MODEL_CATALOG: ModelManifest[] = [
  QWEN3_VL_2B_MANIFEST,
  // Future: GEMMA_3_MANIFEST, SMOL_VLM_MANIFEST, newer Qwen, etc.
];
```

> `catalog.ts` is the **only** place manifests are declared. Adding a model
> later = adding one object here + one driver file. No business logic changes.

## Two-file vision architecture (survives from v2)

llama.rn vision is two-stage: `initLlama({ model })` for the text context,
then `initMultimodal({ path })` for the mmproj projector. **Without the
mmproj + `initMultimodal()`, the model loads text-only and vision silently
fails.** The manifest's `files` array lists both; the driver downloads neither
(Settings does that) but initializes both.

## Simplified state machine (v3: no download states)

v2 had a 5-state machine (`uninited → checking → downloading → ready → failed`)
because the driver owned downloads. v3 moves downloads to Settings (subtask
08), so the driver's state collapses to **two states**:

```
    ┌─────────────┐
    │  UNINITED   │  constructed, no I/O yet
    └──────┬──────┘
           │ first extractStructured() or isAvailable() call
           ▼
    ┌─────────────────────────────────────────────┐
    │  Check: are all manifest files on disk?     │
    │  (expo-file-system existsAsync per file)    │
    └──────┬──────────────────┬───────────────────┘
           │ all present      │ one/both missing
           ▼                  ▼
    ┌──────────────┐   throw ModelUnavailableError(
    │    READY     │     manifest.id, missingFiles, routeToSettings: true)
    │ (ctx + mm)   │   ↑ the UI routes to Settings (subtask 09)
    └──────────────┘
```

- `isAvailable()` → checks files exist on disk AND init has run → `true`/`false`. **Does not download.**
- `extractStructured()` → if not ready, checks files; if missing, throws `ModelUnavailableError` (with `routeToSettings: true`); if present, runs the two-stage init then inference.

### Internal state type

```ts
type LlamaRnDriverState =
  | { kind: 'uninited' }
  | { kind: 'ready'; context: unknown; mmproj: unknown };
```

> No `downloading` / `failed` / `checking` states — those are Settings'
> job. The driver only knows "files present → ready" or "files missing →
> throw."

## `LlamaRnDriver.ts` — full shape

```ts
import type {
  ChatMessage,
  DriverCapabilities,
  ExtractInput,
  ExtractOptions,
  LocalModelDriver,
  ModelManifest,
  ModelFile,
} from '../types';
import {
  DRIVER_IDS,
  ExtractionAbortedError,
  ExtractionSchemaError,
  InvalidExtractInputError,
  ModelUnavailableError,
  NotImplementedError,
} from '../types';
import type { ZodSchema } from 'zod';

// ── Web safety ────────────────────────────────────────────────────────
// llama.rn is a native module; on web the dynamic import fails. Lazy-import
// inside methods so the file can be imported on web without crashing.
let llamaRnModule: typeof import('llama.rn') | null | undefined;
async function loadLlamaRn(): Promise<typeof import('llama.rn')> {
  if (llamaRnModule === undefined) {
    try {
      llamaRnModule = await import('llama.rn');
    } catch {
      llamaRnModule = null;
    }
  }
  if (!llamaRnModule) {
    throw new ModelUnavailableError('', [], false); // web — no route-to-Settings
  }
  return llamaRnModule;
}

// ── Driver class (manifest-bound) ─────────────────────────────────────
export class LlamaRnDriver implements LocalModelDriver {
  readonly id = DRIVER_IDS.llamaRn;
  readonly manifest: ModelManifest;

  private state: LlamaRnDriverState = { kind: 'uninited' };

  constructor(manifest: ModelManifest) {
    this.manifest = manifest;
  }

  async isAvailable(): Promise<boolean> {
    if (this.state.kind === 'ready') return true;
    // Check all manifest files exist on disk. Does NOT init, does NOT download.
    const present = await this.allFilesPresent();
    if (!present) return false;
    // Files present but not yet initialized — try to init now (cheap-ish, one-time).
    await this.ensureReady();
    return this.state.kind === 'ready';
  }

  capabilities(): DriverCapabilities {
    return {
      vision: this.manifest.vision,
      streaming: false,
      contextWindowTokens: this.manifest.contextWindowTokens,
    };
  }

  async extractStructured<T>(
    input: ExtractInput,
    schema: ZodSchema<T>,
    options?: ExtractOptions,
  ): Promise<T> {
    // 1. Validate input
    const hasImage = !!input.imageUri;
    const hasText = !!input.text;
    if (hasImage === hasText) throw new InvalidExtractInputError();

    // 2. Abort check
    if (options?.signal?.aborted) throw new ExtractionAbortedError();

    // 3. Ensure ready (throws ModelUnavailableError if files missing)
    await this.ensureReady();

    // 4. Build the prompt (generic — no domain imports)
    const prompt = buildExtractionPrompt(input, schema);

    // 5. Run inference
    const rawOutput = await this.runInference(prompt, input.imageUri, options?.signal);

    // 6. Parse + validate
    return parseAndValidate(rawOutput, schema);
  }

  chat(
    _messages: ChatMessage[],
    _options?: { stream?: boolean; signal?: AbortSignal },
  ): AsyncIterable<string> | Promise<string> {
    throw new NotImplementedError(this.id);
  }

  // ── Lifecycle (simplified: no download) ────────────────────────────

  private async ensureReady(): Promise<void> {
    if (this.state.kind === 'ready') return;

    const present = await this.allFilesPresent();
    if (!present) {
      const missing = await this.getMissingFiles();
      throw new ModelUnavailableError(this.manifest.id, missing, true); // routeToSettings
    }

    const mod = await loadLlamaRn();
    const modelFile = this.manifest.files.find((f) => f.role === 'model')!;
    const mmprojFile = this.manifest.files.find((f) => f.role === 'mmproj');
    const modelPath = await getModelPath(modelFile.filename);
    const mmprojPath = mmprojFile ? await getModelPath(mmprojFile.filename) : null;

    const context = await initContext(mod, modelPath);          // initLlama()
    const mmproj = mmprojPath ? await initMultimodal(mod, mmprojPath) : null; // initMultimodal()
    this.state = { kind: 'ready', context, mmproj: mmproj };
  }

  private async allFilesPresent(): Promise<boolean> {
    const missing = await this.getMissingFiles();
    return missing.length === 0;
  }

  private async getMissingFiles(): Promise<string[]> {
    const missing: string[] = [];
    for (const file of this.manifest.files) {
      const path = await getModelPath(file.filename);
      if (!path) missing.push(file.filename);
    }
    return missing;
  }

  private async runInference(
    prompt: string,
    imageUri: string | undefined,
    signal?: AbortSignal,
  ): Promise<string> {
    if (this.state.kind !== 'ready') {
      throw new ModelUnavailableError(this.manifest.id, [], true);
    }
    const mod = await loadLlamaRn();
    const { context, mmproj } = this.state;

    // VISION INPUT: when imageUri is set, the image goes through the mmproj
    // handle (NOT embedded as raw text). The Qwen3-VL chat template (confirmed
    // from HF, 2026-07-27) wraps image content with:
    //   <|im_start|>user
    //   <|vision_start|><|image_pad|><|vision_end|>
    //   <text instructions>
    //   <|im_end|>
    // The <|image_pad|> is a placeholder the projector fills with encoded
    // vision tokens. eos = <|im_end|>. For text-only, omit the vision block.
    //
    // Pseudocode (confirm exact llama.rn API in their README):
    //   const session = await mod.createCompletion(context, { ... });
    //   for await (const chunk of session) {
    //     if (signal?.aborted) { await session.stop(); throw new ExtractionAbortedError(); }
    //     ...
    //   }
    throw new Error('runInference: implement against llama.rn API (see comments)');
  }
}

// ── Factory: build a driver for a manifest ────────────────────────────
export function createLlamaRnDriver(manifest: ModelManifest): LlamaRnDriver {
  return new LlamaRnDriver(manifest);
}
```

## Prompt construction (`buildExtractionPrompt`) — generic, no domain imports

```ts
function buildExtractionPrompt<T>(input: ExtractInput, schema: ZodSchema<T>): string {
  // Generic "return only JSON matching this field spec" prompt.
  // The field spec is derived from the Zod schema's .description fields or a
  // manual field list — NOT a domain import. The driver doesn't know it's
  // extracting a receipt; the caller (subtask 09) passes ReceiptExtraction as
  // the schema, and the schema's own descriptions guide the model.
  //
  // Key instructions:
  //  1. Return ONLY valid JSON, no markdown.
  //  2. Match this shape: <serialized field spec from the schema>.
  //  3. If a field can't be extracted, omit it. Do NOT invent values.
  //  4. amount is always a positive number.
  //  5. Never return internal ids, codes, or anything not in the field spec.
  return `...`; // implement
}
```

## Parsing + validation (`parseAndValidate`)

```ts
function parseAndValidate<T>(rawOutput: string, schema: ZodSchema<T>): T {
  const cleaned = stripCodeFences(rawOutput).trim();
  const jsonStart = cleaned.indexOf('{');
  const jsonEnd = cleaned.lastIndexOf('}');
  if (jsonStart === -1 || jsonEnd === -1 || jsonEnd <= jsonStart) {
    throw new ExtractionSchemaError(rawOutput, 'No JSON object found.');
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(cleaned.slice(jsonStart, jsonEnd + 1));
  } catch (e) {
    throw new ExtractionSchemaError(rawOutput, `JSON.parse failed: ${String(e)}`);
  }
  const result = schema.safeParse(parsed);
  if (!result.success) {
    throw new ExtractionSchemaError(rawOutput, result.error.issues);
  }
  return result.data;
}
```

## Helper functions (model path, two-stage init)

- `getModelPath(filename)`: checks the app's document directory for the file. Returns path if present, `null` if not. Uses `expo-file-system` (✅ confirmed — open Q B resolved). **Does not download.**
- `initContext(mod, modelPath)`: `initLlama({ model: modelPath })`. Returns the text context handle.
- `initMultimodal(mod, mmprojPath)`: `initMultimodal({ path: mmprojPath })`. Returns the projector handle. **Required for vision** — the v2 blocker fix.
- `stripCodeFences(raw)`: removes ```` ```json ... ``` ```` wrappers if the model adds them.

## Acceptance criteria

- [ ] `lib/ai/drivers/LlamaRnDriver.ts` exists, implements `LocalModelDriver`, and is **manifest-bound** (constructor takes `ModelManifest`).
- [ ] `lib/ai/catalog.ts` exports `QWEN3_VL_2B_MANIFEST` with the two confirmed filenames + `MODEL_CATALOG`.
- [ ] **No download logic in the driver.** `isAvailable()` / `extractStructured()` check file presence only; throw `ModelUnavailableError` (with `manifestId`, `missingFiles`, `routeToSettings: true`) if missing.
- [ ] **Two-file init:** `ensureReady` calls `initLlama()` + `initMultimodal()` (when the manifest has an mmproj file). The `ready` state holds both handles.
- [ ] State machine is just `uninited` → `ready` (no `downloading`/`failed`/`checking`).
- [ ] `chat()` throws `NotImplementedError('llama-rn')`.
- [ ] `extractStructured` validates with `schema.safeParse()`, throws `ExtractionSchemaError` (with `rawOutput`) on failure — never coerces.
- [ ] `AbortSignal` honored: `ExtractionAbortedError` mid-inference.
- [ ] Web safety: lazy `import('llama.rn')` inside methods.
- [ ] **No import of `ReceiptExtraction` or any `domains/*` symbol.**
- [ ] `llama.rn` added to `package.json`.
- [ ] `npx tsc --noEmit` passes.

## Notes for the implementing agent

- **Read the llama.rn README** before implementing `runInference` / `initContext` / `initMultimodal`. The API sketch is pseudocode.
- **The two-file requirement is non-negotiable.** A single `initContext` call = the v2 blocker bug, reverted.
- Filenames are confirmed against the HF API (2026-07-27): `Qwen3VL-2B-Instruct-Q4_K_M.gguf` + `mmproj-Qwen3VL-2B-Instruct-Q8_0.gguf`. Note casing: `Qwen3VL`, not `qwen3-vl`.
- Qwen3-VL chat template: `<|im_start|>`/`<|im_end|>` delimiters, `<|vision_start|><|image_pad|><|vision_end|>` for images, eos = `<|im_end|>`. Confirm whether llama.rn applies it automatically or you format manually.
- **Do not implement downloads here.** Subtask 08 (model management) owns downloads + progress. The driver only reads from disk.
- **Do not implement image preprocessing here.** Subtask 11 (`ReceiptImageProcessor`) owns EXIF correction, resizing, and JPEG compression. The driver receives a preprocessed `imageUri` and passes it straight to llama.rn. Open Q B (expo-file-system) and Q C (compression) are both **RESOLVED** in v3.1.
- Logging: `console.log` with `[ai-llama]` prefix (matches `[sync-debug]` convention).

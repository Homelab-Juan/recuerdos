# 11 — Image Preprocessing (`ReceiptImageProcessor`)

> **NEW in v3.1.** Standardizes image preprocessing as a **first-class pipeline
> step** that runs *before* any AI inference. This resolves open question C
> (compression library + params) and de-risks the v2/v3 context-token budget
> concern (finding #4): a 1600px JPEG at 80-85% is small enough to leave room
> for the prompt + JSON response inside the 4096-token window.
>
> **Key principle:** the AI pipeline never imports `expo-image-manipulator`
> directly. It depends on the `ImageProcessor` abstraction. The
> `ExpoImageProcessor` implementation lives behind that interface, so it can be
> swapped (e.g. for a native module, a different library, or a server-side
> processor) without touching the driver, resolver, or UI.

## Files to create / modify

| Path | Action |
|---|---|
| `lib/ai/imageProcessor.ts` | **CREATE.** The `ImageProcessor` interface + `ReceiptImageProcessorConfig` (the policy: target size, quality) + types. **No `expo-image-manipulator` import here** — that's the impl's job. |
| `lib/ai/drivers/ExpoImageProcessor.ts` | **CREATE.** The `expo-image-manipulator` implementation of `ImageProcessor`. This is the **only** file that imports `expo-image-manipulator`. |
| `lib/ai/imageProcessorFactory.ts` | **CREATE.** `getReceiptImageProcessor()` — returns the active implementation. Mirrors the resolver pattern (Platform.OS + dynamic import). The default returns `ExpoImageProcessor`. |
| `lib/ai/index.ts` | **MODIFY.** Re-export `./imageProcessor` (interface + config types) + `./imageProcessorFactory` (`getReceiptImageProcessor`). Do **not** re-export the impl — call sites use the factory. |
| `package.json` | **MODIFY.** Add `expo-image-manipulator`. Run `npx expo install expo-image-manipulator`. |

> `lib/ai/imageProcessor.ts` is the abstraction (no native deps). The impl
> (`ExpoImageProcessor.ts`) is a driver-style file under `lib/ai/drivers/`,
> parallel to `LlamaRnDriver.ts`. The factory (`imageProcessorFactory.ts`)
> picks the impl — same structural convention as `lib/db/driver.ts` and
> `lib/ai/resolver.ts`.

## Dependencies

- **None at the type level** (the interface file imports only types). The impl
  depends on `expo-image-manipulator` (new dep) + `expo-file-system` (confirmed
  in v3.1 — open Q B resolved) for reading the input URI and writing the
  processed output to a stable `file:///` path.

## The canonical pipeline (updated with this step)

```
Image (camera / photo library)
        ↓
ReceiptImageProcessor (`expo-image-manipulator`)   ← THIS SUBTASK
  · correct EXIF orientation
  · resize to ~1600 px longest side
  · compress to JPEG ~80-85%
  · write to app-private FS → stable file:/// URI
        ↓  (processed URI used for BOTH inference AND receiptPath)
Vision model
        ↓
Zod validation
        ↓
Deterministic store/category resolution
        ↓
Populate Add Transaction modal
        ↓
User edits
        ↓
Repository
        ↓
Sync
```

> **The processed image replaces the original.** v3.1 decision: do not keep
> both. The processed `file:///` URI becomes `receiptPath` (the persisted path)
> **and** the `imageUri` passed to `driver.extractStructured()`. The original
> camera-roll / picker URI is discarded after processing. This keeps the MVP
> simple (one file per receipt) and means `receiptPath` always points at a
> normalized, inference-ready image.

## `lib/ai/imageProcessor.ts` — the abstraction (no native imports)

```ts
/**
 * Configuration policy for receipt image preprocessing. Lives in the
 * abstraction so it's decoupled from the implementation. v3.1 defaults:
 * target ~1600 px longest side, JPEG quality 80-85%.
 *
 * These are the "knobs" — change them here without touching the impl.
 */
export interface ReceiptImageProcessorConfig {
  /** Max dimension in pixels. The longer side is scaled down to this; the
   *  shorter side is scaled proportionally. Images already smaller are not
   *  upscaled. Default: 1600. */
  maxLongestSide: number;
  /** JPEG quality 1-100. Default: 82 (midpoint of the 80-85 target band). */
  jpegQuality: number;
  /** Output format. Always JPEG for receipts (photographic, small). */
  format: 'jpeg';
}

export const DEFAULT_RECEIPT_IMAGE_CONFIG: ReceiptImageProcessorConfig = {
  maxLongestSide: 1600,
  jpegQuality: 82,
  format: 'jpeg',
};

/**
 * The result of preprocessing. `processedUri` is the stable `file:///` path
 * to the normalized JPEG — used for BOTH inference and persistence.
 */
export interface ProcessedImage {
  /** Stable file:/// URI of the processed JPEG. Becomes `receiptPath`. */
  processedUri: string;
  /** Width of the processed image, in pixels (for logging/debugging). */
  width: number;
  /** Height of the processed image, in pixels. */
  height: number;
  /** Approximate byte size of the processed file (for logging/debugging). */
  sizeBytes: number;
}

/**
 * Abstraction for preparing images for AI inference. The AI pipeline depends
 * on THIS interface, never on `expo-image-manipulator` (or any other impl).
 *
 * Implementations must:
 *  - correct EXIF orientation (so the model sees the image upright)
 *  - resize so the longest side ≤ config.maxLongestSide (never upscale)
 *  - compress to JPEG at config.jpegQuality
 *  - write the result to a stable app-private file:/// path
 *  - return the ProcessedImage with the stable URI
 *
 * The input URI may be a camera-roll URI (ph://, content://) or any URI the
 * platform's image picker produces. The output is always a file:/// URI.
 */
export interface ImageProcessor {
  readonly id: string;

  /**
   * Preprocess a captured/picked image for inference + persistence.
   *
   * @param inputUri  The raw image URI from the camera/picker.
   * @param config    The processing policy (use DEFAULT_RECEIPT_IMAGE_CONFIG
   *                  unless the caller overrides).
   * @param signal    Optional abort signal.
   * @returns         The processed image with a stable file:/// URI.
   * @throws {ImageProcessingError} On any failure (EXIF read, resize, encode,
   *                  disk write). Carries a stable code for i18n lookup.
   */
  process(
    inputUri: string,
    config?: ReceiptImageProcessorConfig,
    signal?: AbortSignal,
  ): Promise<ProcessedImage>;
}

/**
 * Error thrown by ImageProcessor.process(). Extends LocalModelError so call
 * sites can do a single instanceof check. Defined here (not in 02) because
 * it's image-specific, but it uses the same LocalModelError base for uniform
 * handling. Re-export from 02's error namespace is optional — if the
 * implementing agent prefers, move it to types.ts alongside the others.
 */
export class ImageProcessingError extends Error {
  constructor(
    message: string,
    public readonly code: 'ai_image_processing' = 'ai_image_processing',
  ) {
    super(message);
    this.name = 'ImageProcessingError';
  }
}
```

> `ImageProcessingError` carries the code `ai_image_processing` so the
> `useReceiptExtraction` catch block can resolve it via
> `t('errors.ai_image_processing')` (subtask 10 adds the key). It's a plain
> `Error` subclass (not `LocalModelError`) to avoid a circular import between
> the image-processor file and `types.ts` — but the catch block treats it the
> same way (checks `code`).

## `lib/ai/drivers/ExpoImageProcessor.ts` — the implementation

This is the **only** file that imports `expo-image-manipulator`. It also uses
`expo-file-system` (confirmed v3.1) to read the input and write the output.

```ts
import {
  ImageManipulator,
  type ImageResult,
} from 'expo-image-manipulator';
import * as FileSystem from 'expo-file-system';

import type {
  ImageProcessor,
  ProcessedImage,
  ReceiptImageProcessorConfig,
} from '../imageProcessor';
import {
  DEFAULT_RECEIPT_IMAGE_CONFIG,
  ImageProcessingError,
} from '../imageProcessor';

/**
 * expo-image-manipulator implementation of ImageProcessor. This is the only
 * file in the AI pipeline that knows about expo-image-manipulator — swapping
 * the implementation (e.g. to a native module or a different library) means
 * replacing this file + the factory's default, nothing else.
 *
 * Web note: expo-image-manipulator works on web (uses canvas), but the
 * ReceiptCaptureButton is hidden on web (subtask 09) so this impl is never
 * reached there in practice. It's still web-safe if reached.
 */
export class ExpoImageProcessor implements ImageProcessor {
  readonly id = 'expo-image-manipulator';

  async process(
    inputUri: string,
    config: ReceiptImageProcessorConfig = DEFAULT_RECEIPT_IMAGE_CONFIG,
    signal?: AbortSignal,
  ): Promise<ProcessedImage> {
    try {
      if (signal?.aborted) throw new ImageProcessingError('Aborted before processing.');

      // expo-image-manipulator API (confirm against current docs — the API
      // changed across SDK versions; the SDK 57 API uses `ImageManipulator`
      // with an async context-style or manipulate(options) call):
      //
      // 1. Correct EXIF orientation. expo-image-manipulator auto-corrects
      //    EXIF orientation on load for most platforms — confirm this holds
      //    for the current SDK version. If not, add an explicit rotate step
      //    based on the EXIF tag (more work; prefer relying on the lib).
      // 2. Resize: scale so the longest side ≤ config.maxLongestSide, never
      //    upscale. The lib's resize takes { width, height } — compute the
      //    target dims from the source aspect ratio, OR pass only the longest
      //    side and let the lib preserve aspect (confirm which).
      // 3. Compress: output JPEG at config.jpegQuality.
      // 4. Write to app-private FS: the lib may write to a temp/cache dir;
      //    copy the result to `${FileSystem.documentDirectory}receipt_${Date.now()}.jpg`
      //    for a stable, app-private path (so receiptPath survives).

      const context = await ImageManipulator.manipulate(inputUri);
      // Sketch (adapt to the actual SDK 57 API):
      //   const resized = await context.resize({ width: config.maxLongestSide }); // longest-side
      //   const rendered: ImageResult = await context.renderAsync({ jpegQuality: config.jpegQuality, format: 'jpeg' });
      //   const stablePath = `${FileSystem.documentDirectory}receipt_${Date.now()}.jpg`;
      //   await FileSystem.copyAsync({ from: rendered.uri, to: stablePath });
      //   const info = await FileSystem.getInfoAsync(stablePath);
      //   return { processedUri: stablePath, width: rendered.width, height: rendered.height, sizeBytes: info.size ?? 0 };
      //
      // Abort check between heavy steps:
      //   if (signal?.aborted) { await context?.dispose?.(); throw new ImageProcessingError('Aborted during processing.'); }
      throw new Error('ExpoImageProcessor.process: implement against the current expo-image-manipulator API (see comments)');
    } catch (e) {
      if (e instanceof ImageProcessingError) throw e;
      throw new ImageProcessingError(`Image preprocessing failed: ${String(e)}`);
    }
  }
}

export const expoImageProcessor = new ExpoImageProcessor();
```

> **Read the current `expo-image-manipulator` docs before implementing.** The
> API has changed across Expo SDK versions (older `manipulateAsync` vs. the
> newer context-based `ImageManipulator.manipulate`). The project is on Expo
> SDK 57 (`package.json`) — confirm the exact API for that version. The sketch
> above is intentionally pseudocode.

## `lib/ai/imageProcessorFactory.ts` — the resolver-style factory

Mirrors `lib/ai/resolver.ts` + `lib/db/driver.ts`: Platform.OS check (optional
here, since expo-image-manipulator is cross-platform) + dynamic `import()` so
the impl is lazily loaded.

```ts
import type { ImageProcessor } from './imageProcessor';

/**
 * Returns the active image processor. Currently always ExpoImageProcessor.
 * The factory exists so a future impl (native module, server-side, etc.) can
 * be swapped here without touching any caller. Mirrors the resolver pattern.
 *
 * Not platform-gated (expo-image-manipulator works on iOS/Android/web), but
 * the dynamic import keeps the native module out of bundles that never
 * preprocess images.
 */
export async function getReceiptImageProcessor(): Promise<ImageProcessor> {
  const { expoImageProcessor } = await import('./drivers/ExpoImageProcessor');
  return expoImageProcessor;
}
```

## `lib/ai/index.ts` — updated barrel

```ts
export * from './types';
export * from './resolver';
// v3.1:
export * from './imageProcessor';            // interface + config + error
export * from './imageProcessorFactory';     // getReceiptImageProcessor
// NOT exported from the top barrel: the ExpoImageProcessor impl (call sites
// use the factory). Subtask 04's fileExists helper IS re-exported from 08.
```

## How callers use it (the contract subtasks 04 + 09 rely on)

The flow in subtask 09 becomes:

```ts
// In ReceiptCaptureButton.handlePress (subtask 09):
// 1. Pick image → pickedUri (camera/library)
// 2. PREPROCESS (v3.1 — replaces v3's saveReceiptImage):
const processor = await getReceiptImageProcessor();
const processed = await processor.process(pickedUri, DEFAULT_RECEIPT_IMAGE_CONFIG, ac.signal);
// 3. Run extraction with the PROCESSED uri:
await run(processed.processedUri);
// 4. The processed.processedUri becomes receiptPath (subtask 09's onResolved
//    passes it to form.setReceiptPath). No separate saveReceiptImage step.
```

And `useReceiptExtraction.run(imageUri)` receives the **already-processed**
URI — it does NOT call the processor itself. This keeps the hook's
responsibility narrow (extraction only) and the preprocessing explicit at the
capture site. Subtask 09 reflects this.

The driver (subtask 04) is unchanged at the interface level — it still
receives an `imageUri` and passes it to llama.rn. The only difference: that
URI is now guaranteed to be a normalized 1600px JPEG, which is what de-risks
the context-token budget. Subtask 04's `⚠️ PENDING (open Q C)` markers are
removed in v3.1.

## Future-proofing (the architecture's reason for existing)

Swapping the implementation later:

1. Create `lib/ai/drivers/NewImageProcessor.ts` implementing `ImageProcessor`.
2. Change `getReceiptImageProcessor()` to return it (one line in the factory).
3. **Nothing else changes** — the driver, resolver, UI, and tests are
   implementation-agnostic. They depend on `ImageProcessor`, not
   `ExpoImageProcessor`.

The config (`ReceiptImageProcessorConfig`) is also swappable: a caller could
pass a different config (e.g. higher quality for a future "high-res
re-extraction" feature) without changing the impl.

## Acceptance criteria

- [ ] `lib/ai/imageProcessor.ts` defines `ImageProcessor`, `ProcessedImage`, `ReceiptImageProcessorConfig`, `DEFAULT_RECEIPT_IMAGE_CONFIG` (1600 / 82 / jpeg), and `ImageProcessingError` (code `ai_image_processing`). **No `expo-image-manipulator` import.**
- [ ] `lib/ai/drivers/ExpoImageProcessor.ts` implements `ImageProcessor` and is the **only** file importing `expo-image-manipulator` (+ `expo-file-system` for the stable-path write).
- [ ] `process()` corrects EXIF orientation (or relies on the lib's auto-correction, confirmed for SDK 57), resizes to ≤ `maxLongestSide` (never upscales), compresses to JPEG at `jpegQuality`, and writes to a stable `${documentDirectory}receipt_*.jpg` path.
- [ ] The processed `file:///` URI is returned in `ProcessedImage.processedUri` and is what callers use for **both** inference and `receiptPath`. The original input URI is not retained.
- [ ] `imageProcessorFactory.ts` exports `getReceiptImageProcessor()` using a dynamic `import()` (resolver pattern).
- [ ] `lib/ai/index.ts` re-exports the interface + factory, **not** the impl.
- [ ] `AbortSignal` is honored: `ImageProcessingError` thrown if aborted before/during processing.
- [ ] `expo-image-manipulator` added to `package.json` (`npx expo install expo-image-manipulator`).
- [ ] `npx tsc --noEmit` passes.

## Notes for the implementing agent

- **Confirm the exact `expo-image-manipulator` API for Expo SDK 57** before implementing `process()`. The sketch is pseudocode; the real method names (`ImageManipulator.manipulate` vs `manipulateAsync`, `resize` options, `renderAsync` vs `saveAsync`) must come from the current docs. SDK 57 is in `package.json`.
- **EXIF orientation:** most image libraries auto-correct EXIF on load. Verify this for expo-image-manipulator on SDK 57 across iOS/Android. If it doesn't, you'll need to read the EXIF tag and apply an explicit rotate — flag this as a follow-up rather than blocking the MVP, since most modern phone photos are already upright or auto-corrected.
- The stable-path write (copying from the lib's temp output to `documentDirectory`) is important: `receiptPath` must survive app restarts, and the lib's temp/cache dir may be cleared by the OS. Always copy.
- Do NOT keep the original image. The user's decision is explicit: processed-only for the MVP. If a future "re-analyze at higher res" feature needs the original, that's a future task — the architecture doesn't prevent it (the processor could be given a "keep original" config later), but don't build it now.
- `ImageProcessingError` is a plain `Error` subclass (not `LocalModelError`) to avoid a circular import. If you'd rather unify the error hierarchy, move it to `types.ts` (subtask 02) and have it extend `LocalModelError` — but then update subtask 02 + 10 accordingly. The simplest path is to keep it here and have the catch block check `e instanceof ImageProcessingError || (e as any)?.code === 'ai_image_processing'`.
- Web: the impl is web-safe (expo-image-manipulator uses canvas), but `ReceiptCaptureButton` is hidden on web (subtask 09), so this is belt-and-suspenders. Don't add a `Platform.OS === 'web'` guard here — the factory returns the same impl everywhere.

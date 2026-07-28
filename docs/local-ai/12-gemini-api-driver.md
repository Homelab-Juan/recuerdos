# 12 — `GeminiApiDriver` Implementation (Cloud)

> Subtask: add a **cloud** driver alongside the existing on-device driver
> (`LlamaRnDriver`). Does **not** replace or deprecate local models — it is
> an additional `ModelManifest` entry the user can select as their default,
> same as any local model. Mirrors the shape of `04-llama-rn-driver.md` but
> with network I/O instead of file I/O, and no download/init lifecycle.

## Files to create / modify

| Path | Action |
|---|---|
| `lib/ai/drivers/GeminiApiDriver.ts` | **CREATE.** Driver class + factory. |
| `lib/ai/drivers/index.ts` | **MODIFY.** Add `export * from './GeminiApiDriver'`. |
| `lib/ai/catalog.ts` | **MODIFY.** Add `GEMINI_FLASH_MANIFEST` (and optionally `GEMINI_PRO_MANIFEST`) to `MODEL_CATALOG`. |
| `lib/ai/apiKeyStore.ts` | **CREATE.** `expo-secure-store` wrapper for the Gemini API key. |
| `lib/ai/resolver.ts` | **MODIFY.** Route `driverId === 'gemini-api'` to the new driver, no platform check. |
| `lib/ai/types.ts` | **MODIFY.** Add `'gemini-api'` to `DRIVER_IDS`, add `ApiKeyMissingError`. |
| `package.json` | **MODIFY.** Add `expo-secure-store` if not already present. **No Gemini SDK dependency** — use `fetch` against the REST endpoint. |
| Settings UI (`ModelManagementSection`, subtask 08's file) | **MODIFY.** Add an API-key input field, shown only when the selected/highlighted manifest has `driverId: 'gemini-api'`. |

## Dependencies

- **`02-types-interfaces.md`** — `LocalModelDriver`, `ModelManifest`, `ExtractInput`, error classes, `DRIVER_IDS`.
- **`04-llama-rn-driver.md`** — reuse `parseAndValidate` shape (Gemini needs a lighter version, see below) and the domain-agnostic prompt-building convention.
- **`06-resolver.md`** — the resolver's platform-routing `if` chain gets a new branch.
- **`08-model-management.md`** — the Settings UI needs an API-key field; the "download" concept doesn't apply here (see below).

## Design decisions

### 1. Cloud manifests have `files: []`

`ModelManifest.files` stays `ModelFile[]` (no type change to `02-types-interfaces.md` needed). A cloud manifest just sets it to `[]` — there is nothing to download. `isAvailable()` and `ensureReady()` check for an API key instead of file presence.

### 2. API key storage — `expo-secure-store`, not MMKV

The existing `ModelRegistry` (subtask 08) uses MMKV for manifest selection and download bookkeeping. An API key is a secret and does **not** belong there. New minimal module:

```ts
// lib/ai/apiKeyStore.ts
import * as SecureStore from 'expo-secure-store';

const KEY = 'gemini_api_key';

export async function getGeminiApiKey(): Promise<string | null> {
  return SecureStore.getItemAsync(KEY);
}

export async function setGeminiApiKey(key: string): Promise<void> {
  await SecureStore.setItemAsync(KEY, key.trim());
}

export async function clearGeminiApiKey(): Promise<void> {
  await SecureStore.deleteItemAsync(KEY);
}
```

> Web caveat: `expo-secure-store` has no web implementation. On web, fall back to
> returning `null` from `getGeminiApiKey()` (wrap the calls in `Platform.OS === 'web' ? null : ...`
> or catch — confirm which `expo-secure-store` does on web before assuming).

### 3. New error class

```ts
// added to lib/ai/types.ts
export class ApiKeyMissingError extends LocalModelError {
  constructor(public readonly manifestId: string) {
    super(
      `No Gemini API key configured for '${manifestId}'.`,
      'ai_api_key_missing',
    );
  }
}
```

The UI (subtask 09's `useReceiptExtraction` hook) should catch this the same way it catches `ModelUnavailableError` — route to Settings — so consider giving it a `routeToSettings: true` field too for a single `instanceof` check at the call site, e.g.:

```ts
export class ApiKeyMissingError extends LocalModelError {
  public readonly routeToSettings = true;
  constructor(public readonly manifestId: string) { /* as above */ }
}
```

### 4. Manifest(s) — `lib/ai/catalog.ts`

```ts
export const GEMINI_FLASH_MANIFEST: ModelManifest = {
  id: 'gemini-2.5-flash',
  displayName: 'Gemini 2.5 Flash (cloud)',
  description: 'Google cloud API. Requires your own API key and network connection. Fast, no on-device download.',
  version: '1.0.0',
  driverId: 'gemini-api',
  contextWindowTokens: 1_000_000, // confirm current published context window before shipping
  vision: true,
  url: 'https://ai.google.dev/gemini-api/docs/pricing',
  files: [], // nothing to download
};

export const MODEL_CATALOG: ModelManifest[] = [
  QWEN3_VL_2B_MANIFEST,
  GEMINI_FLASH_MANIFEST,
];
```

> Confirm the exact current model id string (e.g. `gemini-2.5-flash` vs a newer
> flash release) against `https://ai.google.dev/gemini-api/docs/models` at
> implementation time — model ids on Google's side move faster than this doc.

### 5. Driver shape — `GeminiApiDriver.ts`

Same `LocalModelDriver` contract, no two-file init, no `uninited → ready` file-based
state machine — the driver is effectively stateless (it just needs an API key).

```ts
import type {
  ChatMessage,
  DriverCapabilities,
  ExtractInput,
  ExtractOptions,
  LocalModelDriver,
  ModelManifest,
} from '../types';
import {
  DRIVER_IDS,
  ApiKeyMissingError,
  ExtractionAbortedError,
  ExtractionSchemaError,
  InvalidExtractInputError,
  NotImplementedError,
} from '../types';
import type { ZodSchema } from 'zod';
import { getGeminiApiKey } from '../apiKeyStore';

const API_BASE = 'https://generativelanguage.googleapis.com/v1beta/models';

export class GeminiApiDriver implements LocalModelDriver {
  readonly id = DRIVER_IDS.geminiApi;
  readonly manifest: ModelManifest;

  constructor(manifest: ModelManifest) {
    this.manifest = manifest;
  }

  async isAvailable(): Promise<boolean> {
    const key = await getGeminiApiKey();
    return !!key;
  }

  capabilities(): DriverCapabilities {
    return {
      vision: true,
      streaming: false, // v1: non-streaming. Gemini supports SSE streaming; leave for a later subtask.
      contextWindowTokens: this.manifest.contextWindowTokens,
    };
  }

  async extractStructured<T>(
    input: ExtractInput,
    schema: ZodSchema<T>,
    options?: ExtractOptions,
  ): Promise<T> {
    const hasImage = !!input.imageUri;
    const hasText = !!input.text;
    if (hasImage === hasText) throw new InvalidExtractInputError();

    if (options?.signal?.aborted) throw new ExtractionAbortedError();

    const apiKey = await getGeminiApiKey();
    if (!apiKey) throw new ApiKeyMissingError(this.manifest.id);

    const jsonSchema = zodToGeminiSchema(schema); // see §6
    const parts = await buildParts(input); // see §7 — text + optional inlineData image
    const prompt = buildExtractionPrompt(input); // generic instructions, NO domain import (same rule as LlamaRnDriver)

    const body = {
      contents: [{ role: 'user', parts: [{ text: prompt }, ...parts] }],
      generationConfig: {
        responseMimeType: 'application/json',
        responseSchema: jsonSchema,
      },
    };

    const url = `${API_BASE}/${this.manifest.id}:generateContent?key=${apiKey}`;

    let res: Response;
    try {
      res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: options?.signal,
      });
    } catch (e) {
      if (options?.signal?.aborted) throw new ExtractionAbortedError();
      throw e; // network error — let the caller's generic error handling surface it
    }

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(`Gemini API error ${res.status}: ${errText}`); // consider a dedicated ApiRequestError if the UI needs to distinguish 4xx/5xx
    }

    const data = await res.json();
    const rawText = data?.candidates?.[0]?.content?.parts?.[0]?.text ?? '';
    return parseAndValidate(rawText, schema); // reuse the same JSON.parse + safeParse helper as LlamaRnDriver
  }

  chat(
    _messages: ChatMessage[],
    _options?: { stream?: boolean; signal?: AbortSignal },
  ): AsyncIterable<string> | Promise<string> {
    throw new NotImplementedError(this.id);
  }
}

export function createGeminiApiDriver(manifest: ModelManifest): GeminiApiDriver {
  return new GeminiApiDriver(manifest);
}
```

### 6. `zodToGeminiSchema` — reuse, don't hand-roll GBNF-style logic

Gemini's `responseSchema` accepts a subset of OpenAPI 3.0 schema — different dialect
from GBNF/JSON-Schema-Draft-7 but conceptually the same idea as the llama.cpp grammar
constraint discussed earlier in this conversation. Two options:

- **Preferred:** add `zod-to-json-schema` (small, no native code, tree-shakeable) and post-process its output to Gemini's OpenAPI-subset quirks (Gemini doesn't support `$ref`/`definitions` — inline everything; drop `additionalProperties`).
- **Fallback:** hand-write a small `zodToGeminiSchema` that walks `ZodObject` shapes directly (the `ReceiptExtraction` schema from subtask 03 is flat enough that this is maybe 40 lines).

Decide based on whether `zod-to-json-schema`'s output needs heavy post-processing —
if it does, the hand-written fallback is probably less code overall for this one schema.

### 7. `buildParts` — image as inline base64

```ts
async function buildParts(input: ExtractInput) {
  if (!input.imageUri) return [];
  const base64 = await FileSystem.readAsStringAsync(input.imageUri, {
    encoding: FileSystem.EncodingType.Base64,
  });
  return [{ inlineData: { mimeType: 'image/jpeg', data: base64 } }];
  // Preprocessed image (subtask 11) is already JPEG — safe to hardcode mimeType.
}
```

## Resolver change (`06-resolver.md` addendum)

```ts
} else if (manifest.driverId === 'gemini-api') {
  // Cloud driver — no platform check, no fallthrough to llama.rn.
  // If unavailable (no API key), extractStructured() throws ApiKeyMissingError;
  // the caller routes to Settings same as ModelUnavailableError.
  const { createGeminiApiDriver } = await import('./drivers/GeminiApiDriver');
  return createGeminiApiDriver(manifest);
}
```

Note the difference from the `apple-foundation` / `gemini-nano` branches: those
**fall through** to `LlamaRnDriver` if unavailable. Gemini API should **not** fall
through — if the user explicitly picked the cloud model as their default and hasn't
set an API key, silently running the 2B local model instead would be surprising.
Let `extractStructured()` throw and let the UI prompt for the key.

## Settings UI addendum (`08-model-management.md`)

- When the highlighted/selected manifest has `driverId: 'gemini-api'`, show a
  text input for the API key (masked, paste-friendly) instead of a download
  progress bar / delete button.
- Link out to `https://aistudio.google.com/apikey` for the user to generate one.
- Persist via `setGeminiApiKey()` on save; no MMKV involvement.
- No "disk usage" row for this manifest (files is `[]`).

## Acceptance criteria

- [ ] `lib/ai/drivers/GeminiApiDriver.ts` implements `LocalModelDriver`, manifest-bound.
- [ ] `isAvailable()` checks API key presence only — no network call.
- [ ] `extractStructured()` throws `ApiKeyMissingError` (not `ModelUnavailableError`) when no key is set.
- [ ] Uses `responseMimeType: 'application/json'` + `responseSchema` — no manual "output only JSON" prompt engineering needed for structure (business-logic instructions like TOTAL vs CASH/CHANGE priority still go in the prompt text, same as the local driver).
- [ ] No Gemini SDK added as a dependency — plain `fetch`.
- [ ] `AbortSignal` passed to `fetch` and honored.
- [ ] `chat()` throws `NotImplementedError('gemini-api')`.
- [ ] No import of `ReceiptExtraction` or any `domains/*` symbol (same domain-isolation rule as `LlamaRnDriver`).
- [ ] Resolver's `gemini-api` branch does **not** fall through to `LlamaRnDriver`.
- [ ] `apiKeyStore.ts` uses `expo-secure-store`; handles the web no-op case without crashing.
- [ ] `npx tsc --noEmit` passes.

## Notes for the implementing agent

- **Confirm the current Gemini model id** (`gemini-2.5-flash` or successor) and endpoint version (`v1beta` vs `v1`) against `https://ai.google.dev/gemini-api/docs` before hardcoding — these move independently of this doc.
- **Rate limits / free tier**: the free tier has per-minute and per-day request caps (see the conversation history in this chat for the general shape — reconfirm exact numbers before surfacing them in any UI copy, they change).
- **Cost is not zero at scale** — this is fine for personal use (Juan + partner) but if `Recuerdos` is ever opened to other users, per-user API keys avoid Juan footing everyone's bill. Worth a one-line comment in the code, not a blocker for this subtask.
- **Do not remove or weaken `LlamaRnDriver`.** This is purely additive — a second manifest the user can pick from Settings, same list, same `resolveLocalModelDriver` mechanism.
- Logging: `console.log` with `[ai-gemini]` prefix, matching `[ai-llama]` / `[sync-debug]` conventions already in the codebase.

import type { ZodSchema } from 'zod';
import { z } from 'zod';
import { File } from 'expo-file-system';
import { Platform } from 'react-native';

import { getGeminiApiKey } from '../apiKeyStore';
import { parseAndValidate } from '../parseAndValidate';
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
  InvalidExtractInputError,
  NotImplementedError,
} from '../types';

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
      streaming: false,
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
    if (!hasImage && !hasText) throw new InvalidExtractInputError();

    if (options?.signal?.aborted) throw new ExtractionAbortedError();

    const apiKey = await getGeminiApiKey();
    if (!apiKey) throw new ApiKeyMissingError(this.manifest.id);

    const parts: Record<string, unknown>[] = [];
    if (hasImage) {
      const imageParts = await buildParts(input);
      parts.push(...imageParts);
    }
    const prompt = buildExtractionPrompt(input);
    parts.unshift({ text: prompt });

    const jsonSchema = zodToGeminiSchema(schema);

    const body = {
      contents: [{ role: 'user', parts }],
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
      throw e;
    }

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(`Gemini API error ${res.status}: ${errText}`);
    }

    const data = await res.json();
    const rawText = data?.candidates?.[0]?.content?.parts?.[0]?.text ?? '';
    return parseAndValidate(rawText, schema);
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

// ── Prompt builder ────────────────────────────────────────────────────────

function buildExtractionPrompt(input: ExtractInput): string {
  let prompt = 'Extract receipt data in JSON. Follow these rules:\n';
  prompt += '- amount = the TOTAL/IMPORTE TOTAL line, NEVER cash/efectivo or cambio/change lines.\n';
  prompt += '- date: convert DD/MM/YYYY to YYYY-MM-DD.\n';
  prompt += '- transactionType: "expense" for purchases, "income" for refunds.\n';
  prompt += '- suggestedCategory: pick from the user\\\'s categories if listed, otherwise best guess.\n';
  prompt += '- Omit unknown fields.\n';
  prompt += '- currency: ISO 4217 code (EUR, USD, etc.).\n';
  prompt += '- time: HH:MM format.\n';

  if (input.text) {
    prompt += '\nContext:\n' + input.text + '\n';
  }

  return prompt;
}

// ── Image handling ─────────────────────────────────────────────────────────

/**
 * Read an image URI into base64.
 *
 * `new File(uri).bytes()` is the native path. On web the `expo-file-system`
 * stub has no real filesystem, so `File.bytes()` throws and the image never
 * reached the model — the request failed before it was sent. There the URI is
 * a data/blob URL, which `fetch` reads directly.
 */
async function imageUriToBase64(imageUri: string): Promise<string> {
  if (Platform.OS === 'web') {
    const response = await fetch(imageUri);
    if (!response.ok) {
      throw new Error(`Could not read image (${response.status}).`);
    }
    return uint8ArrayToBase64(new Uint8Array(await response.arrayBuffer()));
  }
  const file = new File(imageUri);
  return uint8ArrayToBase64(await file.bytes());
}

async function buildParts(input: ExtractInput): Promise<Record<string, unknown>[]> {
  if (!input.imageUri) return [];
  const base64 = await imageUriToBase64(input.imageUri);
  return [{ inlineData: { mimeType: 'image/jpeg', data: base64 } }];
}

/** Chunked so a large receipt does not blow the argument limit of `apply`. */
function uint8ArrayToBase64(bytes: Uint8Array): string {
  const CHUNK = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  }
  return btoa(binary);
}

// ── zod → Gemini OpenAPI 3.0 schema conversion ─────────────────────────────

function unwrapEffects(schema: z.ZodTypeAny): z.ZodTypeAny {
  let s = schema;
  while (s instanceof z.ZodEffects || s instanceof z.ZodTransformer) {
    s = s.innerType();
  }
  return s;
}

function zodTypeToOpenAPI(schema: z.ZodTypeAny): Record<string, unknown> {
  const s = unwrapEffects(schema);

  if (s instanceof z.ZodString) {
    return { type: 'string' };
  }
  if (s instanceof z.ZodNumber) {
    return { type: 'number' };
  }
  if (s instanceof z.ZodBoolean) {
    return { type: 'boolean' };
  }
  if (s instanceof z.ZodEnum) {
    return { type: 'string', enum: s._def.values };
  }
  if (s instanceof z.ZodNativeEnum) {
    return { type: 'string', enum: Object.values(s._def.values) };
  }
  if (s instanceof z.ZodArray) {
    return { type: 'array', items: zodTypeToOpenAPI(s._def.type) };
  }

  return { type: 'string' };
}

function zodToGeminiSchema(schema: z.ZodSchema<unknown>): Record<string, unknown> {
  const s = unwrapEffects(schema);

  if (!(s instanceof z.ZodObject)) {
    return { type: 'string' };
  }

  const shape = s.shape as Record<string, z.ZodTypeAny>;
  const properties: Record<string, unknown> = {};
  const required: string[] = [];

  for (const [key, fieldSchema] of Object.entries(shape)) {
    let fs = fieldSchema;
    const isOptional = fs instanceof z.ZodOptional;
    if (isOptional) {
      fs = (fs as z.ZodOptional<any>).unwrap();
    }
    fs = unwrapEffects(fs);
    properties[key] = zodTypeToOpenAPI(fs);
    if (!isOptional) {
      required.push(key);
    }
  }

  const result: Record<string, unknown> = {
    type: 'object',
    properties,
  };
  if (required.length > 0) {
    result.required = required;
  }
  return result;
}

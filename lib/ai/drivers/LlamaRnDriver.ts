import type { ZodSchema, ZodTypeAny } from 'zod';
import { z } from 'zod';
import { File, Paths } from 'expo-file-system';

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
  ExtractionAbortedError,
  ExtractionSchemaError,
  InvalidExtractInputError,
  ModelUnavailableError,
  NotImplementedError,
} from '../types';

type LlamaRnDriverState =
  | { kind: 'uninited' }
  | { kind: 'ready'; context: unknown; mmproj: unknown };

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
    throw new ModelUnavailableError('', [], false);
  }
  return llamaRnModule;
}

export class LlamaRnDriver implements LocalModelDriver {
  readonly id = DRIVER_IDS.llamaRn;
  readonly manifest: ModelManifest;

  private state: LlamaRnDriverState = { kind: 'uninited' };

  constructor(manifest: ModelManifest) {
    this.manifest = manifest;
  }

  async isAvailable(): Promise<boolean> {
    if (this.state.kind === 'ready') return true;
    const present = await this.allFilesPresent();
    if (!present) return false;
    await this.ensureReady();
    return (this.state.kind as 'uninited' | 'ready') === 'ready';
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
    const hasImage = !!input.imageUri;
    const hasText = !!input.text;
    if (hasImage === hasText) throw new InvalidExtractInputError();

    if (options?.signal?.aborted) throw new ExtractionAbortedError();

    await this.ensureReady();

    const prompt = buildExtractionPrompt(input, schema);

    const rawOutput = await this.runInference(prompt, input.imageUri, options?.signal);

    return parseAndValidate(rawOutput, schema);
  }

  chat(
    _messages: ChatMessage[],
    _options?: { stream?: boolean; signal?: AbortSignal },
  ): AsyncIterable<string> | Promise<string> {
    throw new NotImplementedError(this.id);
  }

  private async ensureReady(): Promise<void> {
    if (this.state.kind === 'ready') return;

    const present = await this.allFilesPresent();
    if (!present) {
      const missing = await this.getMissingFiles();
      throw new ModelUnavailableError(this.manifest.id, missing, true);
    }

    const mod = await loadLlamaRn();
    const modelFile = this.manifest.files.find((f) => f.role === 'model')!;
    const mmprojFile = this.manifest.files.find((f) => f.role === 'mmproj');
    const modelPath = await getModelPath(modelFile.filename);
    const mmprojPath = mmprojFile ? await getModelPath(mmprojFile.filename) : null;

    if (!modelPath) {
      throw new ModelUnavailableError(this.manifest.id, [modelFile.filename], true);
    }
    if (mmprojFile && !mmprojPath) {
      throw new ModelUnavailableError(this.manifest.id, [mmprojFile.filename], true);
    }

    console.log('[ai-llama] initLlama...', modelPath);
    const context = await mod.initLlama({
      model: modelPath,
      n_ctx: this.manifest.contextWindowTokens,
      n_gpu_layers: 99,
      use_mlock: true,
      ctx_shift: false,
    });

    let mmproj: unknown = null;
    if (mmprojPath) {
      console.log('[ai-llama] initMultimodal...', mmprojPath);
      await context.initMultimodal({ path: mmprojPath, use_gpu: true });
      mmproj = context;
    }

    this.state = { kind: 'ready', context, mmproj };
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
    const ctx = this.state.context as any;
    const messages: any[] = [];

    if (imageUri) {
      messages.push({
        role: 'user',
        content: [
          { type: 'text', text: prompt },
          { type: 'image_url', image_url: { url: imageUri } },
        ],
      });
    } else {
      messages.push({ role: 'user', content: prompt });
    }

    const stopWords = [
      '<|im_end|>',
      '<|end|>',
      '<|eot_id|>',
      '<|end_of_text|>',
      '<|endoftext|>',
    ];

    const result = await ctx.completion(
      {
        messages,
        n_predict: 1024,
        temperature: 0.1,
        stop: stopWords,
        response_format: { type: 'json_object' },
      },
      undefined,
    );

    if (signal?.aborted) throw new ExtractionAbortedError();

    return result.text as string;
  }
}

export function createLlamaRnDriver(manifest: ModelManifest): LlamaRnDriver {
  return new LlamaRnDriver(manifest);
}

async function getModelPath(filename: string): Promise<string | null> {
  try {
    const file = new File(Paths.document, filename);
    if (file.exists) return file.uri;
    return null;
  } catch {
    return null;
  }
}

function buildExtractionPrompt<T>(input: ExtractInput, schema: ZodSchema<T>): string {
  let prompt = 'Extract information from the provided content.\n\n';
  prompt += 'Return ONLY valid JSON. No markdown, no code fences, no explanation.\n';
  prompt += 'Expected JSON structure:\n';

  const fields = extractFields(schema);
  if (fields) {
    prompt += JSON.stringify(fields, null, 2) + '\n';
  }

  prompt += '\nRules:\n';
  prompt += '- If a field cannot be determined, omit it from the output\n';
  prompt += '- Do NOT invent values\n';
  prompt += '- amount must always be a positive number\n';
  prompt += '- Return ONLY the JSON object, no other text\n';

  if (input.text) {
    prompt += '\nAdditional context:\n' + input.text + '\n';
  }

  return prompt;
}

function extractFields(schema: ZodTypeAny): Record<string, unknown> | null {
  if (schema instanceof z.ZodObject) {
    const shape = schema.shape;
    const desc: Record<string, unknown> = {};
    for (const [key, field] of Object.entries(shape)) {
      const def = (field as ZodTypeAny)._def;
      const description = def?.description ?? key;
      desc[key] = description;
    }
    return desc;
  }
  return null;
}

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

function stripCodeFences(raw: string): string {
  return raw.replace(/^```(?:json)?\s*\n?/gm, '').replace(/\n?```\s*$/gm, '');
}

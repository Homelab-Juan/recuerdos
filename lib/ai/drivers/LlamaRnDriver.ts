import type { ZodSchema } from 'zod';
import { z } from 'zod';

import { fileExists } from '../registry';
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
    console.log('[ai-llama] prompt built', { promptLen: prompt.length, hasImage: !!input.imageUri });

    const rawOutput = await this.runInference(prompt, input.imageUri, options?.signal);
    console.log('[ai-llama] raw output received', { rawLen: rawOutput?.length, preview: rawOutput?.slice(0, 500) });
    console.log('[ai-llama] raw output tail:', rawOutput?.slice(-1000));

    const parsed = parseAndValidate(rawOutput, schema);
    console.log('[ai-llama] parseAndValidate done');
    return parsed;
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

    const t0 = Date.now();
    console.log('[ai-llama] initLlama...', modelPath, {
      n_ctx: this.manifest.contextWindowTokens,
      n_gpu_layers: 99,
      modelSizeBytes: modelFile.sizeBytes,
      mmprojSizeBytes: mmprojFile?.sizeBytes,
    });
    let context: any;
    try {
      context = await mod.initLlama({
        model: modelPath,
        n_ctx: this.manifest.contextWindowTokens,
        n_gpu_layers: 99,
        use_mlock: true,
        ctx_shift: false,
        devices: ['HTP0'],
      });
      console.log('[ai-llama] initLlama done', { ms: Date.now() - t0 });
    } catch (initErr) {
      console.error('[ai-llama] initLlama FAILED:', initErr);
      throw initErr;
    }

    let mmproj: unknown = null;
    if (mmprojPath) {
      const t1 = Date.now();
      console.log('[ai-llama] initMultimodal...', mmprojPath);
      try {
        await context.initMultimodal({ path: mmprojPath, use_gpu: true });
        mmproj = context;
        console.log('[ai-llama] initMultimodal done', { ms: Date.now() - t1 });
      } catch (mmErr) {
        console.error('[ai-llama] initMultimodal FAILED:', mmErr);
        throw mmErr;
      }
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

    const t0 = Date.now();
    console.log('[ai-llama] completion call start', {
      hasImage: !!imageUri,
      promptLen: prompt.length,
    });

    let result: any;
    try {
      result = await ctx.completion(
        {
          messages,
          n_predict: 2048,
          temperature: 0.1,
          stop: stopWords,
          enable_thinking: true,
        },
        undefined,
      );
    } catch (inferErr) {
      console.error('[ai-llama] completion FAILED:', inferErr);
      console.log('[ai-llama] state at failure:', {
        stateKind: this.state.kind,
        hasContext: !!(this.state.kind === 'ready' && this.state.context),
        hasMmproj: !!(this.state.kind === 'ready' && this.state.mmproj),
      });
      throw inferErr;
    }

    if (signal?.aborted) throw new ExtractionAbortedError();

    const ms = Date.now() - t0;
    const text = result.text as string;
    const tokenEstimate = Math.round(text?.length / 4);
    console.log('[ai-llama] completion done', { ms, textLen: text?.length, tokenEstimate, tokensPerSec: tokenEstimate > 0 ? Math.round(tokenEstimate / (ms / 1000)) : 0 });
    return text;
  }
}

export function createLlamaRnDriver(manifest: ModelManifest): LlamaRnDriver {
  return new LlamaRnDriver(manifest);
}

async function getModelPath(filename: string): Promise<string | null> {
  try {
    return await fileExists(filename);
  } catch {
    return null;
  }
}

function buildExtractionPrompt<T>(input: ExtractInput, schema: ZodSchema<T>): string {
  let prompt = 'Extract data from this receipt. Output ONLY a valid JSON object — no markdown, no code fences, no reasoning, no explanation.\n\n';
  prompt += 'FIELDS:\n';
  prompt += '- merchantName (string): transcribe exactly as printed on the receipt.\n';
  prompt += '- suggestedCategory (string): choose the single best match from this list:\n';
  prompt += '  [groceries, restaurant, transport, utilities, health, shopping, entertainment, subscriptions, fuel, other]\n';
  prompt += '- amount (number): the final amount charged to the customer. Plain number, period as decimal separator, no currency symbol, no thousands separator.\n';
  prompt += '- currency (string): 3-letter ISO code (e.g. EUR, USD).\n';
  prompt += '- date (string): ISO 8601 format, YYYY-MM-DD. Spanish/European receipts are usually printed DD/MM/YYYY — convert accordingly (e.g. "13/07/2016" → "2016-07-13").\n';
  prompt += '- time (string): 24-hour format, HH:MM.\n';
  prompt += '- transactionType (string): "expense" or "income". Default to "expense" unless the receipt is clearly a refund or income document.\n';
  prompt += '\nAMOUNT — LABEL PRIORITY (English / Spanish):\n';
  prompt += 'Use the line labeled TOTAL, "TOTAL A PAGAR", or "IMPORTE TOTAL" ("TOTAL," "AMOUNT DUE," "GRAND TOTAL" in English). This is the amount actually charged.\n';
  prompt += '\nDo NOT use these lines for "amount," even if the number looks similar:\n';
  prompt += '- CASH / EFECTIVO — cash handed over by the customer (may be more than the total).\n';
  prompt += '- CHANGE / CAMBIO / VUELTO — change returned to the customer.\n';
  prompt += '- Any subtotal, tax breakdown (TAX / IVA / BASE IMPONIBLE / CUOTA), tip, or partial line item.\n';
  prompt += '\nIf several TOTAL-like lines appear, use the one in the main payment summary, before any cash/change breakdown.\n';
  prompt += '\nGENERAL RULES:\n';
  prompt += '- If a field cannot be determined from the image, omit it from the JSON entirely. Never use null, "N/A", or placeholder text.\n';
  prompt += '- Convert comma decimal separators to periods in numeric output (e.g. "3,79" → 3.79).\n';
  prompt += '- Return only the JSON object. Nothing before or after it.\n';
  prompt += '\nEXAMPLE OUTPUT:\n';
  prompt += '{"merchantName": "STORE NAME", "suggestedCategory": "groceries", "amount": 12.34, "currency": "EUR", "date": "2026-01-15", "time": "14:30", "transactionType": "expense"}\n';

  if (input.text) {
    prompt += '\nContext:\n' + input.text + '\n';
  }

  return prompt;
}

function parseAndValidate<T>(rawOutput: string, schema: ZodSchema<T>): T {
  const cleaned = stripCodeFences(rawOutput).trim();
  // With thinking mode, the model may output JSON inside <think> AND after </think>.
  // Use only the content after </think> to pick the final answer.
  const thinkEnd = cleaned.lastIndexOf('</think>');
  const body = thinkEnd >= 0 ? cleaned.slice(thinkEnd + 8).trim() : cleaned;
  const jsonStart = body.indexOf('{');
  const jsonEnd = body.lastIndexOf('}');
  if (jsonStart === -1 || jsonEnd === -1 || jsonEnd <= jsonStart) {
    console.error('[ai-llama] parseAndValidate: no JSON found', { cleaned: cleaned.slice(0, 500) });
    throw new ExtractionSchemaError(rawOutput, 'No JSON object found.');
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(body.slice(jsonStart, jsonEnd + 1));
  } catch (e) {
    console.error('[ai-llama] parseAndValidate: JSON.parse failed', { e, jsonSlice: body.slice(jsonStart, jsonEnd + 1).slice(0, 500) });
    throw new ExtractionSchemaError(rawOutput, `JSON.parse failed: ${String(e)}`);
  }
  const result = schema.safeParse(parsed);
  if (!result.success) {
    console.error('[ai-llama] parseAndValidate: schema validation failed', { issues: result.error.issues });
    throw new ExtractionSchemaError(rawOutput, result.error.issues);
  }
  return result.data;
}

function stripCodeFences(raw: string): string {
  return raw.replace(/^```(?:json)?\s*\n?/gm, '').replace(/\n?```\s*$/gm, '');
}

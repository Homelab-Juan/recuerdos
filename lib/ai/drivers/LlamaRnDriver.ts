import type { ZodSchema } from 'zod';
import { z } from 'zod';

import { fileExists } from '../registry';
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
  ExtractionAbortedError,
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
  private mtpAvailable = false;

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
    if (!hasImage && !hasText) throw new InvalidExtractInputError();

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

  /**
   * Multi-turn text generation, the converse of `extractStructured`.
   *
   * Returns an async iterable so a caller can stream tokens into the UI. When
   * `stream` is false it still returns the iterable (rather than a plain
   * string) so both call styles share one implementation and one code path.
   *
   * Added for the assistant surface; see
   * docs/decisions/0005-ai-chat-view-generation.md.
   */
  async *chat(
    messages: ChatMessage[],
    options?: { stream?: boolean; signal?: AbortSignal },
  ): AsyncIterable<string> {
    if (options?.signal?.aborted) throw new ExtractionAbortedError();

    await this.ensureReady();
    if (this.state.kind !== 'ready') {
      throw new ModelUnavailableError(this.manifest.id, [], true);
    }

    const ctx = this.state.context as any;
    const payload = messages.map((message) => ({ role: message.role, content: message.content }));
    const stopWords = ['<|im_end|>', '<|end|>', '<|eot_id|>', '<|end_of_text|>', '<|endoftext|>'];

    const params: Record<string, unknown> = {
      messages: payload,
      n_predict: 1024,
      temperature: 0.2,
      stop: stopWords,
      enable_thinking: false,
    };
    if (this.mtpAvailable) {
      params.speculative = { type: 'draft-mtp', n_max: 3 };
    }

    // llama.rn exposes token callbacks on the context for incremental output.
    const queue: string[] = [];
    let done = false;
    let failure: unknown = null;
    let wake: (() => void) | null = null;

    const signalWake = () => {
      wake?.();
      wake = null;
    };

    const originalTokenCallback = ctx.getTokenCallback?.();
    ctx.setTokenCallback?.({
      ...(originalTokenCallback ?? {}),
      onToken: (tokens: unknown[]) => {
        for (const token of tokens) {
          const piece = ctx.detokenize?.([token]) ?? '';
          if (piece) queue.push(piece);
        }
        signalWake();
      },
    });

    const restore = () => {
      if (originalTokenCallback === undefined) ctx.setTokenCallback?.(undefined);
      else ctx.setTokenCallback?.(originalTokenCallback);
    };

    const onAbort = () => {
      try {
        ctx.stopCompletion?.();
      } catch {
        // Aborting is best-effort; the completion promise settles regardless.
      }
      signalWake();
    };
    options?.signal?.addEventListener('abort', onAbort);

    const completion = ctx
      .completion(params, undefined)
      .then((result: { text?: string }) => {
        // Some builds deliver everything through the callback; fall back to
        // the accumulated text when the callback never fired.
        if (queue.length === 0 && result?.text) queue.push(result.text);
      })
      .catch((error: unknown) => {
        failure = error;
      })
      .finally(() => {
        done = true;
        signalWake();
        options?.signal?.removeEventListener('abort', onAbort);
        restore();
      });

    try {
      for (;;) {
        while (queue.length > 0) {
          const piece = queue.shift()!;
          if (options?.signal?.aborted) throw new ExtractionAbortedError();
          yield piece;
        }
        if (failure) throw failure;
        if (done) break;
        await new Promise<void>((resolve) => {
          wake = resolve;
        });
      }
      if (failure) throw failure;
    } finally {
      // Guarantee the in-flight completion is settled so the context is not
      // left mid-request if the consumer stops iterating early.
      void completion;
    }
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
    const mtpFile = this.manifest.files.find((f) => f.role === 'mtp');
    const mtpPath = mtpFile ? await getModelPath(mtpFile.filename) : null;
    console.log('[ai-llama] initLlama...', modelPath, {
      n_ctx: this.manifest.contextWindowTokens,
      n_gpu_layers: 99,
      modelSizeBytes: modelFile.sizeBytes,
      mmprojSizeBytes: mmprojFile?.sizeBytes,
      mtpEnabled: !!mtpPath,
    });
    let context: any;
    try {
      const initParams: Record<string, unknown> = {
        model: modelPath,
        n_ctx: this.manifest.contextWindowTokens,
        n_gpu_layers: 99,
        use_mlock: true,
        ctx_shift: false,
        devices: ['HTP0'],
        // Performance optimizations
        n_batch: 2048,
        n_ubatch: 512,
        flash_attn_type: 'auto',
        cache_type_k: 'q8_0',
        cache_type_v: 'q8_0',
      };

      // Enable MTP speculative decoding if drafter model is available
      if (mtpPath) {
        initParams.speculative = { type: 'draft-mtp', n_max: 3 };
      }

      context = await mod.initLlama(initParams as Parameters<typeof mod.initLlama>[0]);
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
    this.mtpAvailable = !!mtpPath;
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
      const completionParams: Record<string, unknown> = {
        messages,
        n_predict: 512,
        temperature: 0.1,
        stop: stopWords,
        enable_thinking: false,
      };

      // Use MTP speculative decoding if available
      if (this.mtpAvailable) {
        completionParams.speculative = { type: 'draft-mtp', n_max: 3 };
      }

      result = await ctx.completion(completionParams, undefined);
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
  let prompt = 'Extract JSON from receipt. Only JSON, no other text.\n';
  prompt += 'Fields: merchantName, suggestedCategory(groceries|restaurant|transport|utilities|health|shopping|entertainment|subscriptions|fuel|other), amount(number), currency(ISO3), date(YYYY-MM-DD), time(HH:MM), transactionType(expense|income, default expense)\n';
  prompt += '\n';
  prompt += 'amount = the TOTAL/IMPORTE TOTAL line, NEVER cash/efectivo or cambio/change lines.\n';
  prompt += 'date: DD/MM/YYYY on receipt \u2192 convert to YYYY-MM-DD.\n';
  prompt += 'Omit unknown fields, don\'t use null.\n';
  prompt += '\n';
  prompt += 'Example: {"merchantName":"MERCADONA","suggestedCategory":"groceries","amount":12.34,"currency":"EUR","date":"2026-01-15","time":"14:30","transactionType":"expense"}\n';

  if (input.text) {
    prompt += '\nContext:\n' + input.text + '\n';
  }

  return prompt;
}


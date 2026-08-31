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
 * @see docs/projects/local-ai/01-overview.md (non-goals)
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

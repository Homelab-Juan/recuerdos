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
 * @see docs/projects/local-ai/01-overview.md (non-goals)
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

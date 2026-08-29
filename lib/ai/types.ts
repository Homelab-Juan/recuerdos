import type { ZodSchema } from 'zod';

export interface ModelFile {
  filename: string;
  hfRepo: string;
  hfRevision?: string;
  sizeBytes: number;
  role: 'model' | 'mmproj' | 'mtp';
}

export interface ModelManifest {
  id: string;
  displayName: string;
  description: string;
  version: string;
  files: ModelFile[];
  driverId: 'llama-rn' | 'apple-foundation' | 'gemini-nano' | 'gemini-api';
  contextWindowTokens: number;
  vision: boolean;
  url?: string;
}

export interface DriverCapabilities {
  vision: boolean;
  streaming: boolean;
  contextWindowTokens: number;
}

export type ChatRole = 'system' | 'user' | 'assistant';

export interface ChatMessage {
  role: ChatRole;
  content: string;
}

export interface ExtractInput {
  imageUri?: string;
  text?: string;
}

export interface ExtractOptions {
  signal?: AbortSignal;
}

export interface LocalModelDriver {
  readonly id: string;
  readonly manifest: ModelManifest;

  isAvailable(): Promise<boolean>;

  capabilities(): DriverCapabilities;

  extractStructured<T>(
    input: ExtractInput,
    schema: ZodSchema<T>,
    options?: ExtractOptions,
  ): Promise<T>;

  chat(
    messages: ChatMessage[],
    options?: { stream?: boolean; signal?: AbortSignal },
  ): AsyncIterable<string> | Promise<string>;
}

export class LocalModelError extends Error {
  constructor(
    message: string,
    public readonly code: string,
  ) {
    super(message);
    this.name = this.constructor.name;
  }
}

export class InvalidExtractInputError extends LocalModelError {
  constructor() {
    super(
      'Extract requires exactly one of imageUri or text.',
      'ai_invalid_input',
    );
  }
}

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
    super(
      `chat() is not implemented for driver '${driverId}'.`,
      'ai_not_implemented',
    );
  }
}

export class ApiKeyMissingError extends LocalModelError {
  public readonly routeToSettings = true;
  constructor(public readonly manifestId: string) {
    super(
      `No Gemini API key configured for '${manifestId}'.`,
      'ai_api_key_missing',
    );
  }
}

export const DRIVER_IDS = {
  llamaRn: 'llama-rn',
  appleFoundation: 'apple-foundation',
  geminiNano: 'gemini-nano',
  geminiApi: 'gemini-api',
} as const;

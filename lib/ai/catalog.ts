import type { ModelManifest } from './types';

/**
 * Gemma 4 E2B — Unsloth Q4_K_M GGUF (~2.9 GB).
 * Google's edge-optimized multimodal model, explicitly trained for OCR,
 * receipt parsing, and document understanding. 2.3B effective parameters,
 * 128K context window, vision + audio support.
 */
export const GEMMA_4_E2B_MANIFEST: ModelManifest = {
  id: 'gemma-4-e2b-it',
  displayName: 'Gemma 4 E2B',
  description: 'Google edge model for on-device AI. OCR, vision, receipt parsing. ~2.9 GB download.',
  version: '1.0.0',
  driverId: 'llama-rn',
  contextWindowTokens: 4096,
  vision: true,
  url: 'https://huggingface.co/unsloth/gemma-4-E2B-it-GGUF',
  files: [
    {
      filename: 'gemma-4-E2B-it-Q4_K_M.gguf',
      hfRepo: 'unsloth/gemma-4-E2B-it-GGUF',
      sizeBytes: 3_106_738_272,
      role: 'model',
    },
    {
      filename: 'mmproj-BF16.gguf',
      hfRepo: 'unsloth/gemma-4-E2B-it-GGUF',
      sizeBytes: 986_833_728,
      role: 'mmproj',
    },
    {
      filename: 'mtp-gemma-4-E2B-it.gguf',
      hfRepo: 'unsloth/gemma-4-E2B-it-GGUF',
      sizeBytes: 97_817_664,
      role: 'mtp',
    },
  ],
};

/**
 * Gemma 4 E4B — Unsloth Q4_K_M GGUF (~4.6 GB).
 * Larger edge model with 4.5B effective parameters. More capable reasoning
 * and vision, still runs on-device. 128K context, vision + audio.
 */
export const GEMMA_4_E4B_MANIFEST: ModelManifest = {
  id: 'gemma-4-e4b-it',
  displayName: 'Gemma 4 E4B',
  description: 'Larger Google edge model. More accurate, ~4.6 GB download.',
  version: '1.0.0',
  driverId: 'llama-rn',
  contextWindowTokens: 4096,
  vision: true,
  url: 'https://huggingface.co/unsloth/gemma-4-E4B-it-GGUF',
  files: [
    {
      filename: 'gemma-4-E4B-it-Q4_K_M.gguf',
      hfRepo: 'unsloth/gemma-4-E4B-it-GGUF',
      sizeBytes: 4_977_171_584,
      role: 'model',
    },
    {
      filename: 'mmproj-BF16.gguf',
      hfRepo: 'unsloth/gemma-4-E4B-it-GGUF',
      sizeBytes: 991_552_320,
      role: 'mmproj',
    },
    {
      filename: 'mtp-gemma-4-E4B-it.gguf',
      hfRepo: 'unsloth/gemma-4-E4B-it-GGUF',
      sizeBytes: 98_653_248,
      role: 'mtp',
    },
  ],
};

export const GEMMA_4_26B_MANIFEST: ModelManifest = {
  id: 'gemma-4-26b-a4b-it',
  displayName: 'Gemma 4 26B (cloud)',
  description: 'Google open model via API. Requires your own API key and network connection.',
  version: '1.0.0',
  driverId: 'gemini-api',
  contextWindowTokens: 32_768,
  vision: true,
  url: 'https://ai.google.dev/gemma-api',
  files: [],
};

export const GEMMA_4_31B_MANIFEST: ModelManifest = {
  id: 'gemma-4-31b-it',
  displayName: 'Gemma 4 31B (cloud)',
  description: 'Largest Gemma 4 model via API. Requires your own API key and network connection.',
  version: '1.0.0',
  driverId: 'gemini-api',
  contextWindowTokens: 32_768,
  vision: true,
  url: 'https://ai.google.dev/gemma-api',
  files: [],
};

export const GEMINI_3_5_FLASH_LITE_MANIFEST: ModelManifest = {
  id: 'gemini-3.5-flash-lite',
  displayName: 'Gemini 3.5 Flash Lite (cloud)',
  description: 'Fast, lightweight Gemini model via API. Requires your own API key.',
  version: '1.0.0',
  driverId: 'gemini-api',
  contextWindowTokens: 1_000_000,
  vision: true,
  url: 'https://ai.google.dev/gemini-api/docs',
  files: [],
};

export const MODEL_CATALOG: ModelManifest[] = [
  GEMMA_4_E2B_MANIFEST,
  GEMMA_4_E4B_MANIFEST,
  GEMMA_4_26B_MANIFEST,
  GEMMA_4_31B_MANIFEST,
  GEMINI_3_5_FLASH_LITE_MANIFEST,
];

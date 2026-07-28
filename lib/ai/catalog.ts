import type { ModelManifest } from './types';

export const QWEN35_2B_MANIFEST: ModelManifest = {
  id: 'qwen3.5-2b',
  displayName: 'Qwen3.5 2B',
  description: 'Vision-language model for receipt OCR. ~1.6 GB download.',
  version: '1.0.0',
  driverId: 'llama-rn',
  contextWindowTokens: 4096,
  vision: true,
  url: 'https://huggingface.co/unsloth/Qwen3.5-2B-GGUF',
  files: [
    {
      filename: 'Qwen3.5-2B-Q4_K_M.gguf',
      hfRepo: 'unsloth/Qwen3.5-2B-GGUF',
      sizeBytes: 1_280_835_840,
      role: 'model',
    },
    {
      filename: 'Qwen3.5-2B.mmproj-q8_0.gguf',
      hfRepo: 'prithivMLmods/Qwen3.5-2B-f32-GGUF',
      sizeBytes: 364_664_384,
      role: 'mmproj',
    },
  ],
};

export const QWEN35_0_8B_MANIFEST: ModelManifest = {
  id: 'qwen3.5-0.8b',
  displayName: 'Qwen3.5 0.8B',
  description: 'Smallest Qwen3.5 vision model. Fast, ~620 MB download.',
  version: '1.0.0',
  driverId: 'llama-rn',
  contextWindowTokens: 4096,
  vision: true,
  url: 'https://huggingface.co/unsloth/Qwen3.5-0.8B-GGUF',
  files: [
    {
      filename: 'Qwen3.5-0.8B-Q4_K_M.gguf',
      hfRepo: 'unsloth/Qwen3.5-0.8B-GGUF',
      sizeBytes: 532_517_120,
      role: 'model',
    },
    {
      filename: 'Qwen3.5-0.8B.mmproj-q8_0.gguf',
      hfRepo: 'prithivMLmods/Qwen3.5-0.8B-f32-GGUF',
      sizeBytes: 115_923_680,
      role: 'mmproj',
    },
  ],
};

export const QWEN35_4B_MANIFEST: ModelManifest = {
  id: 'qwen3.5-4b',
  displayName: 'Qwen3.5 4B',
  description: 'Largest Qwen3.5 vision model. Most accurate, ~3.1 GB download.',
  version: '1.0.0',
  driverId: 'llama-rn',
  contextWindowTokens: 4096,
  vision: true,
  url: 'https://huggingface.co/unsloth/Qwen3.5-4B-GGUF',
  files: [
    {
      filename: 'Qwen3.5-4B-Q4_K_M.gguf',
      hfRepo: 'unsloth/Qwen3.5-4B-GGUF',
      sizeBytes: 2_740_937_888,
      role: 'model',
    },
    {
      filename: 'Qwen3.5-4B.mmproj-q8_0.gguf',
      hfRepo: 'prithivMLmods/Qwen3.5-4B-f32-GGUF',
      sizeBytes: 366_894_656,
      role: 'mmproj',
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
  QWEN35_0_8B_MANIFEST,
  QWEN35_2B_MANIFEST,
  QWEN35_4B_MANIFEST,
  GEMMA_4_26B_MANIFEST,
  GEMMA_4_31B_MANIFEST,
  GEMINI_3_5_FLASH_LITE_MANIFEST,
];

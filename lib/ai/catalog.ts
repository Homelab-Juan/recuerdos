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

export const MODEL_CATALOG: ModelManifest[] = [
  QWEN35_2B_MANIFEST,
];

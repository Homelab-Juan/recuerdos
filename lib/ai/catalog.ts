import type { ModelManifest } from './types';

export const QWEN35_2B_MANIFEST: ModelManifest = {
  id: 'qwen3.5-2b',
  displayName: 'Qwen3.5 2B',
  description: 'Vision-language model for receipt OCR. ~2.0 GB download.',
  version: '1.0.0',
  driverId: 'llama-rn',
  contextWindowTokens: 262_144,
  vision: true,
  url: 'https://huggingface.co/NobodyWho/Qwen_Qwen3.5-2B-GGUF',
  files: [
    {
      filename: 'Qwen_Qwen3.5-2B-Q4_K_M-vendor-sampling.gguf',
      hfRepo: 'NobodyWho/Qwen_Qwen3.5-2B-GGUF',
      sizeBytes: 1_280_836_064,
      role: 'model',
    },
    {
      filename: 'mmproj-BF16.gguf',
      hfRepo: 'NobodyWho/Qwen_Qwen3.5-2B-GGUF',
      sizeBytes: 671_372_992,
      role: 'mmproj',
    },
  ],
};

export const MODEL_CATALOG: ModelManifest[] = [
  QWEN35_2B_MANIFEST,
];

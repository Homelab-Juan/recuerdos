import type { ModelManifest } from './types';

export const QWEN3_VL_2B_MANIFEST: ModelManifest = {
  id: 'qwen3-vl-2b',
  displayName: 'Qwen3-VL 2B',
  description: 'Vision-language model for receipt OCR. ~2.0 GB download.',
  version: '1.0.0',
  driverId: 'llama-rn',
  contextWindowTokens: 4096,
  vision: true,
  url: 'https://huggingface.co/Qwen/Qwen3-VL-2B-Instruct-GGUF',
  files: [
    {
      filename: 'Qwen3VL-2B-Instruct-Q4_K_M.gguf',
      hfRepo: 'Qwen/Qwen3-VL-2B-Instruct-GGUF',
      sizeBytes: 1_720_574_976,
      role: 'model',
    },
    {
      filename: 'mmproj-Qwen3VL-2B-Instruct-Q8_0.gguf',
      hfRepo: 'Qwen/Qwen3-VL-2B-Instruct-GGUF',
      sizeBytes: 445_000_000,
      role: 'mmproj',
    },
  ],
};

export const MODEL_CATALOG: ModelManifest[] = [
  QWEN3_VL_2B_MANIFEST,
];

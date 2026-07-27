export interface ReceiptImageProcessorConfig {
  maxLongestSide: number;
  jpegQuality: number;
  format: 'jpeg';
}

export const DEFAULT_RECEIPT_IMAGE_CONFIG: ReceiptImageProcessorConfig = {
  maxLongestSide: 1600,
  jpegQuality: 82,
  format: 'jpeg',
};

export interface ProcessedImage {
  processedUri: string;
  width: number;
  height: number;
  sizeBytes: number;
}

export interface ImageProcessor {
  readonly id: string;

  process(
    inputUri: string,
    config?: ReceiptImageProcessorConfig,
    signal?: AbortSignal,
  ): Promise<ProcessedImage>;
}

export class ImageProcessingError extends Error {
  constructor(
    message: string,
    public readonly code: 'ai_image_processing' = 'ai_image_processing',
  ) {
    super(message);
    this.name = 'ImageProcessingError';
  }
}

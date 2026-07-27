import type { ImageProcessor } from './imageProcessor';

export async function getReceiptImageProcessor(): Promise<ImageProcessor> {
  const { expoImageProcessor } = await import('./drivers/ExpoImageProcessor');
  return expoImageProcessor;
}

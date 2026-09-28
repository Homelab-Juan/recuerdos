import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import { File, Paths } from 'expo-file-system';
import { Platform } from 'react-native';

import type {
  ImageProcessor,
  ProcessedImage,
  ReceiptImageProcessorConfig,
} from '../imageProcessor';
import {
  DEFAULT_RECEIPT_IMAGE_CONFIG,
  ImageProcessingError,
} from '../imageProcessor';

export class ExpoImageProcessor implements ImageProcessor {
  readonly id = 'expo-image-manipulator';

  async process(
    inputUri: string,
    config: ReceiptImageProcessorConfig = DEFAULT_RECEIPT_IMAGE_CONFIG,
    signal?: AbortSignal,
  ): Promise<ProcessedImage> {
    try {
      if (signal?.aborted) {
        throw new ImageProcessingError('Aborted before processing.');
      }

      const ctx = ImageManipulator.manipulate(inputUri);

      if (signal?.aborted) {
        throw new ImageProcessingError('Aborted during processing.');
      }

      const originalRef = await ctx.renderAsync();
      const sourceWidth = originalRef.width;
      const sourceHeight = originalRef.height;

      const longestSide = Math.max(sourceWidth, sourceHeight);
      const scale = Math.min(1, config.maxLongestSide / longestSide);
      const targetWidth = Math.round(sourceWidth * scale);
      const targetHeight = Math.round(sourceHeight * scale);

      ctx.reset();

      if (scale < 1) {
        ctx.resize({ width: targetWidth, height: targetHeight });
      }

      if (signal?.aborted) {
        throw new ImageProcessingError('Aborted during processing.');
      }

      const finalRef = await ctx.renderAsync();
      const result = await finalRef.saveAsync({
        compress: config.jpegQuality / 100,
        format: SaveFormat.JPEG,
      });

      // On web there is no filesystem to copy into: `Paths.document` and
      // `File.copy` are native-only, and the manipulator already hands back a
      // usable data/blob URI from the canvas. Copying there threw, which made
      // every web receipt fail at this step before the model was ever reached.
      if (Platform.OS === 'web') {
        return {
          processedUri: result.uri,
          width: result.width,
          height: result.height,
          sizeBytes: 0,
        };
      }

      const tempFile = new File(result.uri);
      const stableFile = new File(Paths.document, `receipt_${Date.now()}.jpg`);
      await tempFile.copy(stableFile);
      const info = stableFile.info();

      return {
        processedUri: stableFile.uri,
        width: result.width,
        height: result.height,
        sizeBytes: info.size ?? 0,
      };
    } catch (e) {
      if (e instanceof ImageProcessingError) throw e;
      throw new ImageProcessingError(`Image preprocessing failed: ${String(e)}`);
    }
  }
}

export const expoImageProcessor = new ExpoImageProcessor();

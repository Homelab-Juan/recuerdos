/**
 * Getting an image into the flow: camera, library, or the clipboard.
 *
 * All three converge on the same contract — a URI, or a typed refusal. Nothing
 * here reads an image, and nothing here claims a model saw one; this is the
 * "capture" half of capture → extract → confirm → write.
 *
 * Preprocessing is delegated to the existing `lib/ai/imageProcessorFactory.ts`
 * (the same `expo-image-manipulator` step finance uses before its own extraction),
 * so a receipt is downscaled to 1600px/JPEG-82 on every path rather than twice in
 * two slightly different ways.
 *
 * Clipboard paste is the natural desktop gesture, so it is supported two ways: an
 * explicit `ai-paste-image` control (`navigator.clipboard.read()`) and a document
 * `paste` listener for Cmd/Ctrl+V. Both funnel into the same handler, and both are
 * web-only — a native build has no clipboard image surface here, and pretending
 * otherwise would offer a button that silently does nothing.
 */
import { Platform } from 'react-native';
import { useEffect } from 'react';

import { getReceiptImageProcessor } from '@/lib/ai';

export type CaptureSource = 'camera' | 'library' | 'paste';

export type CaptureFailure = 'cancelled' | 'unavailable' | 'not_an_image' | 'denied' | 'processing_failed';

export type CaptureOutcome =
  | { ok: true; uri: string }
  | { ok: false; reason: CaptureFailure };

/** Web only: the async clipboard read the paste control uses. */
function webClipboard(): Clipboard | undefined {
  if (Platform.OS !== 'web') return undefined;
  const nav = typeof navigator === 'undefined' ? undefined : navigator;
  const clipboard = nav?.clipboard;
  return clipboard && typeof clipboard.read === 'function' ? clipboard : undefined;
}

function blobToDataUri(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(reader.error ?? new Error('read failed'));
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.readAsDataURL(blob);
  });
}

/**
 * The image on the clipboard, as a data URI.
 *
 * `navigator.clipboard.read()` requires a user gesture and can be refused by the
 * browser; both surface as `unavailable` rather than as an error, because from the
 * user's point of view "the clipboard had no image I can use" and "the browser
 * said no" are the same thing to do about: offer the file picker.
 */
export async function readClipboardImage(): Promise<CaptureOutcome> {
  const clipboard = webClipboard();
  if (!clipboard) return { ok: false, reason: 'unavailable' };

  try {
    const items = await clipboard.read();
    for (const item of items) {
      const type = item.types.find((candidate) => candidate.startsWith('image/'));
      if (!type) continue;
      const blob = await item.getType(type);
      const uri = await blobToDataUri(blob);
      if (uri) return { ok: true, uri };
    }
    return { ok: false, reason: 'not_an_image' };
  } catch {
    return { ok: false, reason: 'unavailable' };
  }
}

/** Camera or photo library, via the picker finance already uses. */
async function pickWithImagePicker(
  source: 'camera' | 'library',
): Promise<CaptureOutcome> {
  try {
    const picker = await import('expo-image-picker');
    const permission =
      source === 'camera'
        ? await picker.requestCameraPermissionsAsync()
        : await picker.requestMediaLibraryPermissionsAsync();
    if (permission.status !== 'granted') return { ok: false, reason: 'denied' };

    const launch =
      source === 'camera' ? picker.launchCameraAsync : picker.launchImageLibraryAsync;
    const result = await launch({ mediaTypes: ['images'], quality: 1 });
    if (result.canceled) return { ok: false, reason: 'cancelled' };
    const uri = result.assets?.[0]?.uri;
    if (!uri) return { ok: false, reason: 'not_an_image' };
    return { ok: true, uri };
  } catch {
    return { ok: false, reason: 'unavailable' };
  }
}

/**
 * Downscale to the shape the models expect, via the shared processor.
 *
 * A failure here is not silently skipped: passing an unprocessed multi-megabyte
 * photo to a 4k-context on-device model is how an extraction starts timing out,
 * so a processing failure is reported rather than ignored.
 */
export async function prepareImage(uri: string): Promise<CaptureOutcome> {
  try {
    const processor = await getReceiptImageProcessor();
    const processed = await processor.process(uri);
    if (!processed.processedUri) return { ok: false, reason: 'processing_failed' };
    return { ok: true, uri: processed.processedUri };
  } catch {
    return { ok: false, reason: 'processing_failed' };
  }
}

/** Capture an image from one source. Does not preprocess. */
export async function captureImage(source: CaptureSource): Promise<CaptureOutcome> {
  if (source === 'paste') return readClipboardImage();
  return pickWithImagePicker(source);
}

/** The first image in a DOM paste event, as a data URI. Web only. */
async function imageFromPasteEvent(event: ClipboardEvent): Promise<CaptureOutcome> {
  const items = event.clipboardData?.items;
  if (!items) return { ok: false, reason: 'not_an_image' };
  for (const item of Array.from(items)) {
    if (!item.type.startsWith('image/')) continue;
    const file = item.getAsFile();
    if (!file) continue;
    try {
      return { ok: true, uri: await blobToDataUri(file) };
    } catch {
      return { ok: false, reason: 'unavailable' };
    }
  }
  return { ok: false, reason: 'not_an_image' };
}

/**
 * Cmd/Ctrl+V anywhere on the page hands the assistant a pasted receipt.
 *
 * Deliberately not re-entrant: a second paste while one is in flight is dropped,
 * so pasting twice cannot leave a half-captured proposal behind.
 */
export function useClipboardImagePaste(onImage: (uri: string) => void, enabled = true): void {
  useEffect(() => {
    if (Platform.OS !== 'web' || typeof document === 'undefined' || !enabled) return;
    let busy = false;

    const handler = (event: Event) => {
      if (busy) return;
      const paste = event as ClipboardEvent;
      void imageFromPasteEvent(paste).then((outcome) => {
        if (!outcome.ok) return;
        busy = true;
        onImage(outcome.uri);
        paste.preventDefault();
        setTimeout(() => {
          busy = false;
        }, 0);
      });
    };

    document.addEventListener('paste', handler);
    return () => document.removeEventListener('paste', handler);
  }, [onImage, enabled]);
}

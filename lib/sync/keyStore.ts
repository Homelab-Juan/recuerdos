import * as SecureStore from 'expo-secure-store';

const KEY = 'syncEncryptionKeyB64';

/**
 * Load the base64 AES-256 key derived from the user's credentials +
 * salt. Returns null when the user is signed out, when no key has been
 * derived yet, or when SecureStore is unavailable (web dev mode).
 *
 * Implemented in Task 15 (with Convex-stored salt + cross-device
 * encryption).
 */
export async function loadEncryptionKey(): Promise<string | null> {
  try {
    return await SecureStore.getItemAsync(KEY);
  } catch {
    return null;
  }
}

export async function storeEncryptionKey(keyB64: string): Promise<void> {
  await SecureStore.setItemAsync(KEY, keyB64);
}

export async function clearEncryptionKey(): Promise<void> {
  try {
    await SecureStore.deleteItemAsync(KEY);
  } catch {
    // Ignore — best-effort on sign-out.
  }
}

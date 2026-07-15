import * as SecureStore from 'expo-secure-store';
import { payloadCrypto } from './crypto';
import { convexClient } from '@/lib/convex/client';
import { api } from '@/convex/_generated/api';
import type { ConvexReactClient } from 'convex/react';

const SECURE_KEY = 'syncEncryptionKeyB64';

let inMemoryKey: string | null = null;
let inMemoryUserId: string | null = null;

/**
 * Convenience wrapper that uses the shared Convex client.
 * `useSyncEngine` calls this directly.
 */
export async function ensureEncryptionKeyForUser(
  userId: string,
  convex?: ConvexReactClient,
): Promise<string> {
  const client = convex ?? convexClient;

  // If the cached key belongs to the same user, reuse it.
  if (inMemoryKey && inMemoryUserId === userId) {
    return inMemoryKey;
  }

  // Always fetch fresh salt from Convex first; SecureStore only stores
  // the derived key, not the salt.
  const salt = await client.mutation(api['users'].ensureSyncSalt, {});

  const existing = await SecureStore.getItemAsync(SECURE_KEY).catch(() => null);
  if (existing && inMemoryUserId === userId) {
    inMemoryKey = existing;
    return existing;
  }

  const derived = await payloadCrypto.deriveKey(userId, salt);
  await SecureStore.setItemAsync(SECURE_KEY, derived).catch(() => {
    // best-effort — failure here just means the next mount re-derives
  });
  inMemoryKey = derived;
  inMemoryUserId = userId;
  return derived;
}

/**
 * Returns the in-memory cached key, falling back to SecureStore read.
 * Returns null when the user is signed out or no key has ever been
 * derived.
 */
export async function loadEncryptionKey(): Promise<string | null> {
  if (inMemoryKey) return inMemoryKey;
  try {
    const k = await SecureStore.getItemAsync(SECURE_KEY);
    inMemoryKey = k ?? null;
    return inMemoryKey;
  } catch {
    return null;
  }
}

export async function clearEncryptionKey(): Promise<void> {
  inMemoryKey = null;
  inMemoryUserId = null;
  try {
    await SecureStore.deleteItemAsync(SECURE_KEY);
  } catch {
    // best-effort cleanup
  }
}

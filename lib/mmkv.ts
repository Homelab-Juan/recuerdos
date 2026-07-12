import { Platform } from 'react-native';
import * as SecureStore from 'expo-secure-store';

type StorageLike = {
  getString: (key: string) => string | undefined;
  set: (key: string, value: string) => void;
  remove: (key: string) => boolean;
  getAllKeys: () => string[];
  clearAll: () => void;
};

const WEB_PREFIX = 'recuerdos.';

function createWebStorage(): StorageLike {
  const local = globalThis.localStorage;

  return {
    getString: (key) => {
      const value = local.getItem(`${WEB_PREFIX}${key}`);
      return value ?? undefined;
    },
    set: (key, value) => {
      local.setItem(`${WEB_PREFIX}${key}`, value);
    },
    remove: (key) => {
      const scopedKey = `${WEB_PREFIX}${key}`;
      const existed = local.getItem(scopedKey) !== null;
      local.removeItem(scopedKey);
      return existed;
    },
    getAllKeys: () => {
      const keys: string[] = [];
      for (let i = 0; i < local.length; i += 1) {
        const key = local.key(i);
        if (key?.startsWith(WEB_PREFIX)) {
          keys.push(key.slice(WEB_PREFIX.length));
        }
      }
      return keys;
    },
    clearAll: () => {
      const keysToRemove: string[] = [];
      for (let i = 0; i < local.length; i += 1) {
        const key = local.key(i);
        if (key?.startsWith(WEB_PREFIX)) {
          keysToRemove.push(key);
        }
      }
      keysToRemove.forEach((key) => local.removeItem(key));
    },
  };
}

function createMemoryStorage(): StorageLike {
  const map = new Map<string, string>();
  return {
    getString: (key) => map.get(key),
    set: (key, value) => {
      map.set(key, value);
    },
    remove: (key) => map.delete(key),
    getAllKeys: () => Array.from(map.keys()),
    clearAll: () => {
      map.clear();
    },
  };
}

function createStorage(): StorageLike {
  if (Platform.OS === 'web' && typeof globalThis.localStorage !== 'undefined') {
    return createWebStorage();
  }

  return createMemoryStorage();
}

export const storage = createStorage();

export function getStringItem(key: string): string | undefined {
  try {
    return storage.getString(key);
  } catch (error) {
    console.warn('[mmkv] Failed to read string item', { key, error });
    return undefined;
  }
}

export function setStringItem(key: string, value: string): boolean {
  try {
    storage.set(key, value);
    return true;
  } catch (error) {
    console.warn('[mmkv] Failed to write string item', { key, error });
    return false;
  }
}

export function removeItem(key: string): boolean {
  try {
    return storage.remove(key);
  } catch (error) {
    console.warn('[mmkv] Failed to remove item', { key, error });
    return false;
  }
}

export function getItem<T>(key: string): T | undefined {
  try {
    const raw = getStringItem(key);
    if (raw === undefined) return undefined;
    return JSON.parse(raw) as T;
  } catch (error) {
    console.warn('[mmkv] Failed to parse cached item', { key, error });
    return undefined;
  }
}

export function setItem<T>(key: string, value: T): boolean {
  try {
    return setStringItem(key, JSON.stringify(value));
  } catch (error) {
    console.warn('[mmkv] Failed to write cached item', { key, error });
    return false;
  }
}

export const secureStorage = {
  getItem: async (key: string): Promise<string | null> => {
    try {
      if (Platform.OS === 'web') {
        return globalThis.localStorage.getItem(`${WEB_PREFIX}${key}`);
      }
      return await SecureStore.getItemAsync(key);
    } catch (error) {
      console.warn('[mmkv] secureStorage.getItem failed', { key, error });
      return null;
    }
  },
  setItem: async (key: string, value: string): Promise<void> => {
    try {
      if (Platform.OS === 'web') {
        globalThis.localStorage.setItem(`${WEB_PREFIX}${key}`, value);
        return;
      }
      await SecureStore.setItemAsync(key, value);
    } catch (error) {
      console.warn('[mmkv] secureStorage.setItem failed', { key, error });
    }
  },
  removeItem: async (key: string): Promise<void> => {
    try {
      if (Platform.OS === 'web') {
        globalThis.localStorage.removeItem(`${WEB_PREFIX}${key}`);
        return;
      }
      await SecureStore.deleteItemAsync(key);
    } catch (error) {
      console.warn('[mmkv] secureStorage.removeItem failed', { key, error });
    }
  },
};

export function clearAll() {
  storage.clearAll();
}

const CONVEX_CACHE_PREFIX = 'convex-cache:';

export function clearConvexCache() {
  const keys = storage.getAllKeys();
  keys.forEach((key) => {
    if (key.startsWith(CONVEX_CACHE_PREFIX)) {
      storage.remove(key);
    }
  });
}

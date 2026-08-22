import { Platform } from 'react-native';
import { Paths, File } from 'expo-file-system';
import * as SecureStore from 'expo-secure-store';

const STATE_FILENAME = 'app-state.json';
const WEB_PREFIX = 'recuerdos.';

// ── In-memory store (fast reads/writes, debounced to disk on native) ──────

let _mem: Map<string, string> | null = null;
let _stateFile: File | null = null;
let _saveTimer: ReturnType<typeof setTimeout> | null = null;

function ensureMem(): Map<string, string> {
  if (_mem) return _mem;
  _mem = new Map();
  if (Platform.OS !== 'web') {
    try {
      const file = new File(Paths.document, STATE_FILENAME);
      _stateFile = file;
      if (file.exists) {
        const raw = file.textSync();
        if (raw) {
          const parsed = JSON.parse(raw);
          for (const [k, v] of Object.entries(parsed)) _mem.set(k, String(v));
        }
      }
    } catch {
      console.warn('[kvStore] Could not load state file, starting fresh');
    }
  }
  return _mem;
}

function debouncePersist(): void {
  if (Platform.OS === 'web') return;
  if (_saveTimer) clearTimeout(_saveTimer);
  _saveTimer = setTimeout(() => {
    try {
      const file = _stateFile ?? new File(Paths.document, STATE_FILENAME);
      _stateFile = file;
      const obj: Record<string, string> = {};
      if (_mem) for (const [k, v] of _mem) obj[k] = v;
      file.write(JSON.stringify(obj));
    } catch (e) {
      console.warn('[kvStore] persist failed', e);
    }
    _saveTimer = null;
  }, 300);
}

export function getStringItem(key: string): string | undefined {
  try {
    if (Platform.OS === 'web') {
      const val = globalThis.localStorage.getItem(`${WEB_PREFIX}${key}`);
      return val ?? undefined;
    }
    return ensureMem().get(key);
  } catch {
    return undefined;
  }
}

export function setStringItem(key: string, value: string): boolean {
  try {
    if (Platform.OS === 'web') {
      globalThis.localStorage.setItem(`${WEB_PREFIX}${key}`, value);
      return true;
    }
    ensureMem().set(key, value);
    debouncePersist();
    return true;
  } catch {
    return false;
  }
}

export function removeItem(key: string): boolean {
  try {
    if (Platform.OS === 'web') {
      const scopedKey = `${WEB_PREFIX}${key}`;
      const existed = globalThis.localStorage.getItem(scopedKey) !== null;
      globalThis.localStorage.removeItem(scopedKey);
      return existed;
    }
    const existed = ensureMem().has(key);
    ensureMem().delete(key);
    debouncePersist();
    return existed;
  } catch {
    return false;
  }
}

export function getItem<T>(key: string): T | undefined {
  const raw = getStringItem(key);
  if (raw === undefined) return undefined;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return undefined;
  }
}

export function setItem<T>(key: string, value: T): boolean {
  return setStringItem(key, JSON.stringify(value));
}

export function clearAll(): void {
  if (Platform.OS === 'web') {
    const keysToRemove: string[] = [];
    for (let i = 0; i < globalThis.localStorage.length; i++) {
      const k = globalThis.localStorage.key(i);
      if (k?.startsWith(WEB_PREFIX)) keysToRemove.push(k);
    }
    keysToRemove.forEach((k) => globalThis.localStorage.removeItem(k));
    return;
  }
  ensureMem().clear();
  debouncePersist();
}

export function clearConvexCache(): void {
  const CONVEX_CACHE_PREFIX = 'convex-cache:';
  if (Platform.OS === 'web') {
    for (let i = 0; i < globalThis.localStorage.length; i++) {
      const k = globalThis.localStorage.key(i);
      if (k?.startsWith(`${WEB_PREFIX}${CONVEX_CACHE_PREFIX}`)) {
        globalThis.localStorage.removeItem(k);
      }
    }
    return;
  }
  for (const k of ensureMem().keys()) {
    if (k.startsWith(CONVEX_CACHE_PREFIX)) ensureMem().delete(k);
  }
  debouncePersist();
}

// ── Secure storage (unchanged) ─────────────────────────────────────────────

export const secureStorage = {
  getItem: async (key: string): Promise<string | null> => {
    try {
      if (Platform.OS === 'web') {
        return globalThis.localStorage.getItem(`${WEB_PREFIX}${key}`);
      }
      return await SecureStore.getItemAsync(key);
    } catch {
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
    } catch (e) {
      console.warn('[kvStore] secureStorage.setItem failed', { key, error: e });
    }
  },
  removeItem: async (key: string): Promise<void> => {
    try {
      if (Platform.OS === 'web') {
        globalThis.localStorage.removeItem(`${WEB_PREFIX}${key}`);
        return;
      }
      await SecureStore.deleteItemAsync(key);
    } catch (e) {
      console.warn('[kvStore] secureStorage.removeItem failed', { key, error: e });
    }
  },
};

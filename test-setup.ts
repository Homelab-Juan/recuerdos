import { vi } from 'vitest';

process.env.SOCIAL_INVITE_TOKEN_SECRET ??= 'recuerdos-test-social-invite-secret';

Object.defineProperty(global, '__DEV__', {
  value: true,
  writable: true,
});

vi.mock('expo-secure-store', () => ({
  getItemAsync: vi.fn().mockResolvedValue(null),
  setItemAsync: vi.fn().mockResolvedValue(undefined),
  deleteItemAsync: vi.fn().mockResolvedValue(undefined),
}));

// RN-only modules that cannot load in the edge-runtime test env. The sync
// logger (`lib/sync/logger.ts`) imports these transitively via SyncEngine.
vi.mock('expo-constants', () => ({
  default: { expoConfig: { version: '0.0.0' } },
}));

// idGenerator's `import 'react-native-get-random-values'` polyfill fails to
// parse under Vite SSR transform; uuid falls back to node's crypto anyway.
vi.mock('react-native-get-random-values', () => ({ default: {} }));

vi.mock('@/lib/kvStore', () => ({
  getItem: vi.fn(() => undefined),
  setItem: vi.fn(() => true),
  getStringItem: vi.fn(() => undefined),
  setStringItem: vi.fn(() => true),
  removeItem: vi.fn(() => true),
  clearAll: vi.fn(),
  clearConvexCache: vi.fn(),
  secureStorage: {
    getItem: vi.fn(async () => null),
    setItem: vi.fn(async () => undefined),
    removeItem: vi.fn(async () => undefined),
  },
}));

vi.mock('expo-clipboard', () => ({
  setStringAsync: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('expo-linking', () => ({
  canOpenURL: vi.fn().mockResolvedValue(true),
  openURL: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('react-native-quick-crypto', () => {
  const crypto = require('node:crypto');
  return {
    default: {
      getRandomValues: (arr: Uint8Array) => crypto.randomFillSync(arr),
      pbkdf2Sync: crypto.pbkdf2Sync,
      createCipheriv: crypto.createCipheriv,
      createDecipheriv: crypto.createDecipheriv,
    },
    Buffer,
  };
});

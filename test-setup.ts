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

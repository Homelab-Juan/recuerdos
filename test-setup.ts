import { vi } from 'vitest';

process.env.SOCIAL_INVITE_TOKEN_SECRET ??= 'recuerdos-test-social-invite-secret';

Object.defineProperty(global, '__DEV__', {
  value: true,
  writable: true,
});

vi.mock('react-native-mmkv', () => ({
  MMKV: vi.fn().mockImplementation(() => ({
    getString: vi.fn(),
    set: vi.fn(),
    delete: vi.fn(),
  })),
}));

vi.mock('expo-clipboard', () => ({
  setStringAsync: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('expo-linking', () => ({
  canOpenURL: vi.fn().mockResolvedValue(true),
  openURL: vi.fn().mockResolvedValue(undefined),
}));

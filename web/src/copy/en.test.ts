import { describe, expect, it } from 'vitest';
import { en, t } from './en';

describe('copy dictionary', () => {
  it('returns the seeded string for a plain key', () => {
    expect(t('api.ok')).toBe('API OK');
    expect(t('api.ok')).toBe(en['api.ok']);
  });

  it('interpolates named parameters', () => {
    expect(t('device.queued', { count: 3 })).toBe('3 queued on this device');
    expect(t('device.queued', { count: 0 })).toBe('0 queued on this device');
  });

  it('leaves unknown placeholders untouched instead of throwing', () => {
    expect(t('device.queued')).toBe('{count} queued on this device');
    expect(t('device.queued', { other: 1 })).toBe('{count} queued on this device');
  });
});

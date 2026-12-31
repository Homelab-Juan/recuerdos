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

  it('the multi-conversation plane carries its copy (ADR 0032)', () => {
    // The e2e pins these texts wherever the switcher, the row actions
    // and the archived read view render.
    expect(t('chat.newChat')).toBe('New chat');
    expect(t('chat.conversations')).toBe('Conversations');
    expect(t('chat.untitled')).toBe('Untitled conversation');
    expect(t('chat.archivedSection')).toBe('Archived');
    expect(t('chat.archive')).toBe('Archive');
    expect(t('chat.restore')).toBe('Restore');
    expect(t('chat.rename')).toBe('Rename');
    expect(t('chat.renameTitle')).toBe('Rename conversation');
    expect(t('chat.archivedBadge')).toBe('Archived');
    expect(t('chat.archivedHint')).toContain('restore');
    expect(t('chat.noConversations')).toContain('New chat');
  });
});

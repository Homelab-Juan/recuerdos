import { describe, expect, it } from 'vitest';
import { buildQueryHref, createTabState } from './tabState';

const HEALTH_TABS = createTabState({
  slugs: ['summary', 'history', 'settings'],
  defaultSlug: 'summary',
});

const SETTINGS_TABS = createTabState({
  slugs: ['general', 'models'],
  defaultSlug: 'general',
});

describe('createTabState parse', () => {
  it('accepts slugs from the allowlist', () => {
    expect(HEALTH_TABS.parse('summary')).toBe('summary');
    expect(HEALTH_TABS.parse('history')).toBe('history');
    expect(HEALTH_TABS.parse('settings')).toBe('settings');
  });

  it('falls back to the default slug for missing values', () => {
    expect(HEALTH_TABS.parse(undefined)).toBe('summary');
    expect(HEALTH_TABS.parse(null)).toBe('summary');
    expect(HEALTH_TABS.parse('')).toBe('summary');
  });

  it('falls back to the default slug for unknown or legacy values', () => {
    expect(HEALTH_TABS.parse('dashboard')).toBe('summary');
    expect(HEALTH_TABS.parse('measurements')).toBe('summary');
    expect(HEALTH_TABS.parse('SUMMARY')).toBe('summary');
  });

  it('falls back to the default slug for non-string and repeated values', () => {
    expect(HEALTH_TABS.parse(2)).toBe('summary');
    expect(HEALTH_TABS.parse(['history'])).toBe('summary');
    expect(HEALTH_TABS.parse(['history', 'settings'])).toBe('summary');
  });

  it('uses the declared default for each state', () => {
    expect(SETTINGS_TABS.parse('unknown')).toBe('general');
    expect(SETTINGS_TABS.parse('models')).toBe('models');
  });
});

describe('createTabState index mapping', () => {
  it('maps slugs to their declared index', () => {
    expect(HEALTH_TABS.indexOf('summary')).toBe(0);
    expect(HEALTH_TABS.indexOf('history')).toBe(1);
    expect(HEALTH_TABS.indexOf('settings')).toBe(2);
  });

  it('maps indexes back to slugs', () => {
    expect(HEALTH_TABS.slugAt(0)).toBe('summary');
    expect(HEALTH_TABS.slugAt(1)).toBe('history');
    expect(HEALTH_TABS.slugAt(2)).toBe('settings');
  });

  it('clamps out-of-range indexes to the default slug', () => {
    expect(HEALTH_TABS.slugAt(-1)).toBe('summary');
    expect(HEALTH_TABS.slugAt(9)).toBe('summary');
    expect(SETTINGS_TABS.slugAt(9)).toBe('general');
  });
});

describe('createTabState href', () => {
  it('appends the tab query to the route path', () => {
    expect(HEALTH_TABS.href('/health', 'history')).toBe('/health?tab=history');
    expect(SETTINGS_TABS.href('/settings/user', 'models')).toBe('/settings/user?tab=models');
  });

  it('encodes slugs that need escaping', () => {
    const encoded = createTabState({
      slugs: ['models+ai', 'plain'],
      defaultSlug: 'plain',
    });
    expect(encoded.href('/settings/user', 'models+ai')).toBe('/settings/user?tab=models%2Bai');
  });
});

describe('buildQueryHref', () => {
  it('drops empty, missing and repeated values', () => {
    expect(
      buildQueryHref('/finance/budget', {
        tab: 'templates',
        view: undefined,
        empty: '',
        repeated: ['list', 'table'],
      }),
    ).toBe('/finance/budget?tab=templates&repeated=list');
  });

  it('falls back to the bare pathname when no value survives', () => {
    expect(buildQueryHref('/finance/budget', { view: undefined, empty: '' })).toBe('/finance/budget');
    expect(buildQueryHref('/finance/budget', {})).toBe('/finance/budget');
  });

  it('keeps sibling params such as tab and view together', () => {
    expect(
      buildQueryHref('/finance/budget', { view: 'table', tab: 'templates' }),
    ).toBe('/finance/budget?view=table&tab=templates');
  });
});

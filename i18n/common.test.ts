// Regression test for audit finding #11: the funding-sources modal renders
// t('common.empty') for account-less groups (e.g. Inversiones), but the key
// existed in neither locale, so t() returned the raw key path literally.
import { describe, expect, it } from 'vitest';

import { setLocale, t } from './index';

describe('common.empty (audit #11)', () => {
  it('resolves in Spanish instead of leaking the key path', () => {
    setLocale('es');
    expect(t('common.empty')).not.toBe('common.empty');
  });

  it('resolves in English instead of leaking the key path', () => {
    setLocale('en');
    expect(t('common.empty')).not.toBe('common.empty');
    setLocale('es');
  });
});

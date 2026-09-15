// Regression test for audit finding #12: untranslated English values in
// health. The Medicación table rendered stored zone/medication strings raw,
// and optionLabel() leaked the literal key path (e.g.
// "medication.DevSeed · TestMed") for any value missing from the dictionary.
import { describe, expect, it } from 'vitest';

import { setLocale } from '@/i18n';
import { optionLabel } from './healthFormatting';

describe('optionLabel (audit #12)', () => {
  it('translates known injection sites', () => {
    setLocale('es');
    expect(optionLabel('injection_sites', 'stomach')).toBe('Estómago');
    setLocale('en');
    expect(optionLabel('injection_sites', 'stomach')).toBe('Stomach');
    setLocale('es');
  });

  it('translates known medications (no lowercase raw render)', () => {
    setLocale('es');
    expect(optionLabel('medication', 'mounjaro')).toBe('Mounjaro');
  });

  it('falls back to the raw value instead of leaking the key path', () => {
    setLocale('es');
    expect(optionLabel('medication', 'DevSeed · TestMed')).toBe('DevSeed · TestMed');
  });

  it('translates the seeded abdomen site instead of rendering English raw', () => {
    setLocale('es');
    expect(optionLabel('injection_sites', 'abdomen')).toBe('Abdomen');
  });
});

import fs from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';

const FORM_DIR = path.resolve(__dirname);
const MODAL_SOURCE = fs.readFileSync(path.join(FORM_DIR, 'AccountFormModal.tsx'), 'utf-8');
const EN_SOURCE = fs.readFileSync(path.resolve(__dirname, '../../../../i18n/en.ts'), 'utf-8');
const ES_SOURCE = fs.readFileSync(path.resolve(__dirname, '../../../../i18n/es.ts'), 'utf-8');

describe('account form modal — timezone picker', () => {
  it('builds the picker list from Intl.supportedValuesOf("timeZone") (not a hardcoded subset)', () => {
    // The old implementation used a 15-entry hardcoded list. The new
    // implementation must read from the runtime's canonical IANA list.
    expect(MODAL_SOURCE).toMatch(/Intl[\s\S]*supportedValuesOf[\s\S]*['"]timeZone['"]/);
    // The old hardcoded list must be gone.
    expect(MODAL_SOURCE).not.toContain('COMMON_TIMEZONES');
    expect(MODAL_SOURCE).not.toContain("'Europe/Madrid', label: 'Europe/Madrid (UTC+1/+2)'");
  });

  it('promotes the device timezone to the first option, with a localized hint', () => {
    // The picker must compute the device timezone via
    // Intl.DateTimeFormat().resolvedOptions().timeZone (same pattern
    // useAccountForm.ts uses for the hidden default), and the device
    // entry must come before the rest of the list with the hint
    // appended to its label.
    expect(MODAL_SOURCE).toContain('Intl.DateTimeFormat().resolvedOptions().timeZone');
    expect(MODAL_SOURCE).toContain("t('finance.timezone_device_hint')");
    // The device-tz entry is built before the spread of the rest of
    // the list, so it renders first.
    const buildFn = MODAL_SOURCE.match(/function buildTimezoneOptions\(\)[\s\S]*?^\}/m);
    expect(buildFn).not.toBeNull();
    if (buildFn) {
      const body = buildFn[0];
      const deviceEntryIndex = body.indexOf('deviceTz');
      const restIndex = body.indexOf('.filter((tz) => tz !== deviceTz)');
      expect(deviceEntryIndex).toBeGreaterThan(-1);
      expect(restIndex).toBeGreaterThan(-1);
      expect(deviceEntryIndex).toBeLessThan(restIndex);
    }
  });

  it('de-dupes the device timezone out of the rest of the list', () => {
    // The full list comes from supportedValuesOf which includes the
    // device's tz by name. The picker must remove that duplicate so
    // the device tz doesn't appear twice.
    expect(MODAL_SOURCE).toMatch(/filter\(\(tz\) => tz !== deviceTz\)/);
  });

  it('falls back to a localized label when the runtime cannot detect the device timezone', () => {
    // The detectDeviceTimezone function wraps Intl access in try/catch
    // and returns the fallback string from i18n if it throws or returns
    // an empty value.
    expect(MODAL_SOURCE).toContain("t('finance.timezone_fallback')");
  });

  it('enables the searchable flag on the timezone PickerField', () => {
    // 400+ entries need a search box. PickerField's default is already
    // searchable=true, but we pass it explicitly here so the intent is
    // clear and a future default change can't silently break this UI.
    const picker = MODAL_SOURCE.match(/<PickerField<string>[\s\S]*?\/>/);
    expect(picker).not.toBeNull();
    if (picker) {
      expect(picker[0]).toMatch(/searchable/);
      expect(picker[0]).toMatch(/options=\{\[\.\.\.TIMEZONE_OPTIONS\]\}/);
    }
  });

  it('has matching i18n keys in en and es for the device hint and fallback', () => {
    expect(EN_SOURCE).toMatch(/timezone_device_hint:\s*['"][^'"]+['"]/);
    expect(ES_SOURCE).toMatch(/timezone_device_hint:\s*['"][^'"]+['"]/);
    expect(EN_SOURCE).toMatch(/timezone_fallback:\s*['"][^'"]+['"]/);
    expect(ES_SOURCE).toMatch(/timezone_fallback:\s*['"][^'"]+['"]/);
  });
});

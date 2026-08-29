import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const source = readFileSync(resolve(__dirname, 'useHealthSettings.ts'), 'utf8');

function getNextMeasurementFields(current: readonly string[], field: string): string[] {
  return current.includes(field)
    ? current.filter((item) => item !== field)
    : [...current, field];
}

describe('health settings measurement selection', () => {
  it('computes the next selection synchronously for same-event save handlers', () => {
    const current = ['body_fat', 'waist'];

    expect(getNextMeasurementFields(current, 'hips')).toEqual(['body_fat', 'waist', 'hips']);
    expect(getNextMeasurementFields(current, 'waist')).toEqual(['body_fat']);
    expect(source).toMatch(/measurementFieldsRef\.current = next;\s*pendingMeasurementFieldsRef\.current = next;/);
    expect(source).toMatch(/const selectedFields = measurementFieldsRef\.current\.filter/);
    expect(source).toMatch(/toggleMeasureField\(field\);[\s\S]*requestAnimationFrame\(/);
    expect(source).toMatch(/toggleMeasureFieldAndSave/);
    expect(source.indexOf('toggleMeasureField(field)')).toBeLessThan(source.indexOf('requestAnimationFrame('));
    expect(source).toMatch(/scheduledMeasurementSaveRef\.current = requestAnimationFrame/);
  });

  it('supports rapid toggles from the latest selection', () => {
    const afterFirstToggle = getNextMeasurementFields([], 'waist');
    const afterSecondToggle = getNextMeasurementFields(afterFirstToggle, 'hips');
    const afterThirdToggle = getNextMeasurementFields(afterSecondToggle, 'waist');

    expect(afterThirdToggle).toEqual(['hips']);
  });
});

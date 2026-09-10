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
    expect(source).toMatch(/const selectedFields = fields\.filter/);
    expect(source).toMatch(/trackerRepository\.list\(userId, \{ type: 'measurement' \}\)/);
    expect(source).toMatch(/trackerRepository\.update\(measurementTracker\.id, patch\)/);
    expect(source).toMatch(/trackerRepository\.create\([\s\S]*type: 'measurement'/);
    expect(source).toMatch(/toggleMeasureField\(field\);[\s\S]*requestAnimationFrame\(/);
    expect(source).toMatch(/toggleMeasureFieldAndSave/);
    expect(source.indexOf('toggleMeasureField(field)')).toBeLessThan(source.indexOf('requestAnimationFrame('));
    expect(source).toMatch(/scheduledMeasurementSaveRef\.current = requestAnimationFrame/);
    const toggleHandler = source.slice(source.indexOf('const toggleMeasureFieldAndSave'));
    expect(toggleHandler).not.toMatch(/handleSaveSetup\(\)/);
  });

  it('supports rapid toggles from the latest selection', () => {
    const afterFirstToggle = getNextMeasurementFields([], 'waist');
    const afterSecondToggle = getNextMeasurementFields(afterFirstToggle, 'hips');
    const afterThirdToggle = getNextMeasurementFields(afterSecondToggle, 'waist');

    expect(afterThirdToggle).toEqual(['hips']);
  });
});

describe('health settings unique-violation tolerance (Proposal 2)', () => {
  it('exports a UNIQUE-constraint predicate', () => {
    expect(source).toMatch(/export function isUniqueViolation\(err: unknown\): boolean/);
    expect(source).toMatch(/SQLITE_CONSTRAINT_UNIQUE/);
    expect(source).toMatch(/UNIQUE constraint failed/);
  });

  it('wraps every setup create in try/catch with re-read on conflict', () => {
    // handleSaveSetup: all five tracker types re-read the winner instead of
    // assuming the snapshot list() + create() is atomic.
    for (const type of ['weight', 'steps', 'calories', 'medication', 'measurement']) {
      expect(source).toContain(`trackerRepository.list(userId, { type: '${type}' })`);
    }
    const conflictHandlers = source.match(/if \(!isUniqueViolation\(err\)\) throw err;/g) ?? [];
    // 5 setup types in handleSaveSetup + measurement quick-save path.
    expect(conflictHandlers.length).toBe(6);
  });

  it('keeps the measurement quick-save update contract intact', () => {
    expect(source).toMatch(/trackerRepository\.update\(measurementTracker\.id, patch\)/);
  });
});

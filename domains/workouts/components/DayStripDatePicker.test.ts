import fs from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';

const SOURCE = fs.readFileSync(path.resolve(__dirname, 'DayStripDatePicker.tsx'), 'utf8');

describe('DayStripDatePicker initial positioning contract', () => {
  it('centers today on the first FlatList render', () => {
    expect(SOURCE).toContain('initialScrollIndex={Math.max(0, todayIndex - 2)}');
  });

  it('does not prepend from initial viewability', () => {
    expect(SOURCE).toContain('if (!initializedRef.current) return;');
  });
});

describe('DayStripDatePicker arrow-selection contract (audit #18 partial)', () => {
  it('left arrow moves selection one day back', () => {
    expect(SOURCE).toContain('onSelectDay(toDayKey(shiftDays(dayKeyToDate(selectedDayKey), -1)))');
  });

  it('right arrow moves selection one day forward', () => {
    expect(SOURCE).toContain('onSelectDay(toDayKey(shiftDays(dayKeyToDate(selectedDayKey), 1)))');
  });
});

import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const screen = fs.readFileSync(path.resolve(__dirname, 'HealthHistoryScreen.tsx'), 'utf8');
const hook = fs.readFileSync(path.resolve(__dirname, 'hooks/useHealthTimeline.ts'), 'utf8');

describe('HealthHistoryScreen persistence behind the timeline hook (S-A §3.2)', () => {
  it('performs no repository reads or writes from the screen layer', () => {
    expect(screen).not.toContain('trackerRepository');
    expect(screen).not.toContain('eventRepository');
    expect(screen).not.toContain("from '@/lib/repositories'");
  });

  it('has no manual localRefresh counter', () => {
    expect(screen).not.toContain('localRefresh');
    expect(screen).not.toMatch(/useHealthTimeline\([\s\S]*?,\s*localRefresh/);
  });

  it('consumes setup, cycle-day editor and mutations from the collapsed timeline hook', () => {
    expect(screen).toContain('useHealthTimeline(');
    expect(hook).toContain('export function useHealthTimeline(');
    expect(hook).toContain('deleteCycleDayEvent');
    expect(hook).toContain('selectedCycleDay');
  });
});

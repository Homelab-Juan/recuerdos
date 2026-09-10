import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const source = fs.readFileSync(path.resolve(__dirname, 'useWorkoutList.ts'), 'utf8');
const card = fs.readFileSync(path.resolve(__dirname, '../components/WorkoutsCard.tsx'), 'utf8');

describe('shared workout list snapshot', () => {
  it('uses a stable user-scoped runtime resource', () => {
    expect(source).toContain("queryKey: 'fitness.workouts.list'");
    expect(source).toContain('userId: userId ?? undefined');
    expect(source).toContain('resourceKey: `limit=${limit}${dayKey');
  });

  it('pushes the day predicate to the repository instead of filtering a capped list', () => {
    expect(source).toContain('dayKey');
    expect(source).toMatch(/listWorkouts\(userId, \{[^}]*dayKey/);
  });

  it('keeps WorkoutsCard on the shared hook instead of reading SQLite itself', () => {
    expect(card).toContain('useWorkoutList');
    expect(card).not.toContain('workoutRepository.listWorkouts');
  });

  it('passes dayKey into the hook instead of filtering client-side', () => {
    expect(card).toMatch(/useWorkoutList\(dayKey \? 90 : 10,[\s\S]*?dayKey\)/);
    expect(card).not.toContain('.filter((workout)');
  });
});

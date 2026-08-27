import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const source = fs.readFileSync(path.resolve(__dirname, 'useWorkoutDay.ts'), 'utf8');

describe('useWorkoutDay invalidation scopes', () => {
  it('scopes volume refresh to workouts and workout logs only', () => {
    expect(source).toContain(
      "useSwipeableTab(['fitness_workouts', 'fitness_workout_logs'])",
    );
    expect(source).not.toContain(
      "useSwipeableTab(['fitness_workouts', 'fitness_workout_logs', 'fitness_exercise_notes'])",
    );
  });
});

import fs from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';

const SCREEN = path.resolve(__dirname, 'WorkoutsScreen.tsx');

describe('WorkoutsScreen: WorkoutDetailModal wiring', () => {
  it('imports WorkoutDetailModal', () => {
    const content = fs.readFileSync(SCREEN, 'utf-8');

    expect(content).toContain('WorkoutDetailModal');
  });

  it('passes onWorkoutPress to WorkoutsCard', () => {
    const content = fs.readFileSync(SCREEN, 'utf-8');

    expect(content).toMatch(/<WorkoutsCard[\s\S]*?onWorkoutPress=\{setSelectedWorkoutId\}/);
  });

  it('renders WorkoutDetailModal with visible, workoutId, and onClose', () => {
    const content = fs.readFileSync(SCREEN, 'utf-8');

    expect(content).toContain('<WorkoutDetailModal');
    expect(content).toMatch(/visible=\{selectedWorkoutId !== null\}/);
    expect(content).toMatch(/workoutId=\{selectedWorkoutId \?\? ''\}/);
    expect(content).toMatch(/onClose=\{\(\) => setSelectedWorkoutId\(null\)\}/);
  });
});

import fs from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';

const MODAL = path.resolve(__dirname, 'WorkoutDetailModal.tsx');

describe('WorkoutDetailModal: local-first read contract', () => {
  const content = () => fs.readFileSync(MODAL, 'utf-8');

  it('does not import from @/lib/convex', () => {
    expect(content()).not.toContain('@/lib/convex');
  });

  it('does not reference api.workout.*', () => {
    expect(content()).not.toContain('api.workout.');
  });

  it('does not use useCachedQuery or useConvexMutation', () => {
    expect(content()).not.toContain('useCachedQuery');
    expect(content()).not.toContain('useConvexMutation');
  });

  it('is driven by the workout: WorkoutDetail prop, not a hook read', () => {
    expect(content()).not.toContain('useWorkoutDetail');
    expect(content()).toContain('workout: WorkoutDetail');
    expect(content()).toContain('onSaveMetadata');
  });
});

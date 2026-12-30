/**
 * ExerciseRow.test.tsx — the exercise row at its hermetic boundary. The
 * repo's suite pattern is the pure-function suite (markdown.test.tsx's
 * renderToStaticMarkup: the component paints the decision, no DOM) — so this
 * renders to a markup string and asserts the text/img, pinning the render
 * authority's honesty rules (owner decision 2026-12-30): openGym canonical
 * data + still on a mapped row, Speediance-verbatim + an honest "custom"
 * marker on a miss, no fake marker while the map is still loading.
 */
import type { ComponentProps } from 'react';
import { MantineProvider } from '@mantine/core';
import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { ExerciseRow } from './ExerciseRow';
import type { MapEntry, ResolveResult, ResolveTier } from '../vendor/opengym/speediance-resolve';
import type { Exercise } from '../vendor/opengym/types/library';

const ENTRY: MapEntry = {
  speediance_id: 455,
  speediance_name: 'Barbell Deadlift',
  muscle: 'Glutes',
  opengym_id: 32,
  opengym_name: 'barbell deadlift',
  tier: 'exact',
};

const result = (ex: Exercise | null, tier: ResolveTier, entry: MapEntry = ENTRY): ResolveResult => ({ ex, tier, entry });

/** Render the row to an HTML string (hermetic; no DOM). Mantine v9's
 *  components read the theme from context, so the row renders inside a
 *  MantineProvider — the app's own shell provides the real one. */
function row(props: ComponentProps<typeof ExerciseRow>): string {
  return renderToStaticMarkup(<MantineProvider><ExerciseRow {...props} /></MantineProvider>);
}

/** The markup without React's text-node separators (adjacent expressions
 *  render as `a<!-- -->b`; the assertions read the markup's text). */
const plain = (markup: string) => markup.replace(/<!-- -->/g, '');

describe('ExerciseRow — a mapped row', () => {
  const markup = plain(row({
    name: 'Barbell Deadlift',
    resolved: result({ id: '0032', n: 'barbell deadlift', tg: 'glutes', eq: 'barbell' }, 'exact'),
    still: 'https://opengym.juancasa.party/exercise-media/still/0032.webp',
  }));

  it('renders the openGym canonical name with muscles and equipment', () => {
    expect(markup).toContain('barbell deadlift · glutes · barbell');
  });

  it('renders the still on the openGym origin', () => {
    expect(markup).toContain('src="https://opengym.juancasa.party/exercise-media/still/0032.webp"');
    expect(markup).toContain('<img');
  });

  it('keeps the Speediance name visible as secondary text', () => {
    expect(markup).toContain('Speediance: Barbell Deadlift');
  });

  it('carries no custom marker on a hit', () => {
    expect(markup).not.toContain('>custom<');
  });

  it('appends the row detail to the Speediance line', () => {
    const withDetail = plain(row({
      name: 'Barbell Deadlift',
      resolved: result({ id: '0032', n: 'barbell deadlift' }, 'exact'),
      detail: 'ID 455',
    }));
    expect(withDetail).toContain('Speediance: Barbell Deadlift · ID 455');
  });
});

describe('ExerciseRow — fallbacks', () => {
  it('marks a custom-tier row and drops the still', () => {
    const customEntry: MapEntry = { ...ENTRY, speediance_name: 'Assisted Squat', opengym_id: null, tier: 'custom' };
    const markup = plain(row({ name: 'Assisted Squat', resolved: result(null, 'custom', customEntry) }));
    expect(markup).toContain('Assisted Squat');
    expect(markup).toContain('>custom<');
    expect(markup).not.toContain('<img');
  });

  it('marks an unmapped or stale row (resolveExercise answered null)', () => {
    const markup = plain(row({ name: 'Some Machine Press', resolved: null }));
    expect(markup).toContain('Some Machine Press');
    expect(markup).toContain('>custom<');
  });

  it('shows the name verbatim unmarked while the map is still loading', () => {
    // undefined ≠ null: a pending resolve is not a miss (DESIGN §5).
    const markup = plain(row({ name: 'Barbell Deadlift', resolved: undefined }));
    expect(markup).toContain('Barbell Deadlift');
    expect(markup).not.toContain('>custom<');
    expect(markup).not.toContain('<img');
  });

  it('renders the order number and the detail on a fallback row', () => {
    const markup = plain(row({ name: 'Assisted Squat', resolved: null, detail: '3 × 10 reps', order: 1 }));
    expect(markup).toContain('2. Assisted Squat');
    expect(markup).toContain('3 × 10 reps');
  });
});

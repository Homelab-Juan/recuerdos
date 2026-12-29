import { describe, expect, it } from 'vitest';
import { domainByKey, matchSection, summaryRoute } from './registry';
import { resolvePathname } from './router';
import { t } from '../copy/en';

/**
 * ADR 0026: the training plane is ours — the engine document under the
 * Mantine screens (workouts/plans/coach/settings), and the embedded
 * openGym iframe section retired with the pod. The registry is the
 * single typed source (redesign D1) — these assertions keep the nav
 * items, the routes and the copy keys in agreement without rendering
 * the shell.
 */
describe('training sections (ADR 0026)', () => {
  it('registers the engine screens before the domain settings', () => {
    const keys = domainByKey('training').sections.map((s) => s.key);
    expect(keys).toEqual(['summary', 'workouts', 'plans', 'coach', 'settings']);
    expect(matchSection('/training/coach')?.section.route).toBe('/training/coach');
  });

  it('routes a section inside the training domain', () => {
    const resolved = resolvePathname('/training/coach', null);
    expect(resolved.kind).toBe('match');
    if (resolved.kind !== 'match') return;
    expect(resolved.match.path).toBe('/training/coach');
    expect(resolved.match.domainKey).toBe('training');
    expect(resolved.match.section.key).toBe('coach');
    // The domain landing is untouched by the sections.
    expect(summaryRoute('training')).toBe('/training/summary');
  });

  it('labels the sections from the copy dictionary', () => {
    expect(t('nav.trainingCoach')).toBe('Coach');
    expect(t('nav.trainingSettings')).toBe('Training settings');
  });
});
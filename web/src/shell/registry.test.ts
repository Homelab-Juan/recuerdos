import { describe, expect, it } from 'vitest';
import { domainByKey, matchSection, summaryRoute } from './registry';
import { resolvePathname } from './router';
import { t } from '../copy/en';

/**
 * ADR 0025 D2: the embedded openGym training plane is a training-domain
 * section. The registry is the single typed source (redesign D1) — these
 * assertions are what keep the nav item, the route and the copy key in
 * agreement without rendering the shell.
 */
describe('embedded openGym section (ADR 0025)', () => {
  it('registers /training/opengym before the domain settings', () => {
    const keys = domainByKey('training').sections.map((s) => s.key);
    expect(keys).toContain('opengym');
    expect(keys.indexOf('opengym')).toBeLessThan(keys.indexOf('settings'));
    expect(matchSection('/training/opengym')?.section.route).toBe('/training/opengym');
  });

  it('routes the section inside the training domain', () => {
    const resolved = resolvePathname('/training/opengym', null);
    expect(resolved.kind).toBe('match');
    if (resolved.kind !== 'match') return;
    expect(resolved.match.path).toBe('/training/opengym');
    expect(resolved.match.domainKey).toBe('training');
    expect(resolved.match.section.key).toBe('opengym');
    // The domain landing is untouched by the new section.
    expect(summaryRoute('training')).toBe('/training/summary');
  });

  it('labels the section from the copy dictionary', () => {
    expect(t('nav.trainingOpengym')).toBe('openGym');
    expect(t('training.opengym.openTab')).toBe('Open openGym in a new tab');
  });
});
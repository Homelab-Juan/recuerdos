import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const SOURCE = readFileSync(fileURLToPath(new URL('./useSignOut.ts', import.meta.url)), 'utf8');

describe('useSignOut cache cleanup contract', () => {
  it('clears the query runtime in finally so success and rejection both clean up', () => {
    expect(SOURCE).toContain("import { queryRuntime } from '@/lib/queryRuntime';");
    expect(SOURCE).toMatch(/try \{[\s\S]*await rawSignOut\(\);[\s\S]*finally \{/);
    expect(SOURCE).toContain('queryRuntime.clearAll();');
    expect(SOURCE).toMatch(/finally \{[\s\S]*queryRuntime\.clearAll\(\);[\s\S]*\}/);
  });

  it('does not replace the raw signOut rejection with a cleanup result', () => {
    expect(SOURCE).toContain('await rawSignOut();');
    expect(SOURCE).not.toContain('catch (');
  });
});

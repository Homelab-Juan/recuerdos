import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const source = fs.readFileSync(path.resolve(__dirname, 'GlobalCreateFab.tsx'), 'utf8');

describe('GlobalCreateFab categories via shared hook', () => {
  it('reads categories through useFinanceCategories instead of a component-level fetch', () => {
    expect(source).toContain('useFinanceCategories()');
    expect(source).toContain("from \"../../hooks\"");
  });

  it('owns no subscription or repository read in the component', () => {
    expect(source).not.toContain('useWriteCount');
    expect(source).not.toContain('categoryRepository');
  });
});

import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const source = fs.readFileSync(path.resolve(__dirname, 'GlobalCreateFab.tsx'), 'utf8');

describe('GlobalCreateFab category invalidation', () => {
  it('subscribes to category and grant writes when loading categories', () => {
    expect(source).toContain("useWriteCount(['finance_categories', 'share_grants'])");
    expect(source).toContain('categoryRepository.list(userId)');
    expect(source).toMatch(/categoryRepository\.list\(userId\)[\s\S]*?\}, \[userId, categoryWriteCount\]\)/);
    expect(source).toContain('if (!cancelled) setCategories(rows);');
  });
});

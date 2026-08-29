import fs from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';

const SOURCE = fs.readFileSync(path.resolve(__dirname, 'Skeleton.tsx'), 'utf8');

describe('ScreenSkeleton contract', () => {
  it('uses the active theme for its surface and placeholder colors', () => {
    expect(SOURCE).toContain("import { useTheme } from '@/shared/ui/theme';");
    expect(SOURCE).toContain('colors.background');
    expect(SOURCE).toContain('colors.border');
  });

  it('renders a stable card and repeated row structure', () => {
    expect(SOURCE).toContain('export function ScreenSkeleton');
    expect(SOURCE).toContain('Array.from({ length: rows }');
    expect(SOURCE).toContain('accessibilityRole="progressbar"');
  });
});

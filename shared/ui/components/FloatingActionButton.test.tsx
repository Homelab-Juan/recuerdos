import fs from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';

const SOURCE = fs.readFileSync(path.resolve(__dirname, 'FloatingActionButton.tsx'), 'utf8');

describe('FloatingActionButton native parity', () => {
  it('does not mix className with a Pressable function style (dropped on native)', () => {
    // NativeWind v5-preview does not merge className with Pressable's
    // `style={({ pressed }) => ...}` on native: the function style is lost,
    // leaving only the bg fill -> full-width brown bar with left-aligned +.
    expect(SOURCE).not.toMatch(/className=/);
  });

  it('derives its fill from the active theme via style', () => {
    expect(SOURCE).toContain('backgroundColor: colors.primary');
  });

  it('keeps the circular 56px absolute geometry in the StyleSheet', () => {
    expect(SOURCE).toContain('width: 56');
    expect(SOURCE).toContain('height: 56');
    expect(SOURCE).toContain('borderRadius: 28');
    expect(SOURCE).toContain('position: "absolute"');
  });
});

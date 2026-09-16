import fs from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';

const PICKER = fs.readFileSync(path.resolve(__dirname, '../HealthActionPickerModal.tsx'), 'utf8');
const INJECTION_EDITOR = fs.readFileSync(path.resolve(__dirname, 'InjectionDayEditor.tsx'), 'utf8');

describe('Health sheets: desktop 480px width (audit §7.10, proposal §7.10)', () => {
  it('caps the action picker at 480px on desktop and near-full-screen on mobile', () => {
    expect(PICKER).toContain('const wide = useWideLayout();');
    expect(PICKER).toContain('width={wide ? 480 : undefined}');
  });

  it('caps the injection day editor at 480px on desktop and near-full-screen on mobile', () => {
    expect(INJECTION_EDITOR).toContain('const wide = useWideLayout();');
    expect(INJECTION_EDITOR).toContain('width={wide ? 480 : undefined}');
  });
});

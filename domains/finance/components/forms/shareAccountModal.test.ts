import fs from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';

const FORM_DIR = path.resolve(__dirname);

describe('finance share account modal', () => {
  it('uses the finance sharing hook and shared editor modal shell', () => {
    const content = fs.readFileSync(path.join(FORM_DIR, 'ShareAccountModal.tsx'), 'utf-8');

    expect(content).toContain('SharedEditorModal');
    expect(content).toContain('useShareAccountModal');
    expect(content).toContain('revokeGrant');
    expect(content).toContain('finance.share_action');
  });

  it('exports the modal from the forms barrel', () => {
    const content = fs.readFileSync(path.join(FORM_DIR, 'index.ts'), 'utf-8');

    expect(content).toContain('ShareAccountModal');
  });
});

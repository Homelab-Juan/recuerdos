import fs from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';

const FORM_DIR = path.resolve(__dirname);

describe('finance share account modal', () => {
  it('delegates to ShareEntitySheet', () => {
    const content = fs.readFileSync(path.join(FORM_DIR, 'ShareAccountModal.tsx'), 'utf-8');

    expect(content).toContain('ShareEntitySheet');
    expect(content).toContain('entityType="account"');
  });

  it('exports the modal from the forms barrel', () => {
    const content = fs.readFileSync(path.join(FORM_DIR, 'index.ts'), 'utf-8');

    expect(content).toContain('ShareAccountModal');
  });
});

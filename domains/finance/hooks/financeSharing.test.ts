import fs from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';

const HOOKS_DIR = path.resolve(__dirname);

describe('finance sharing hooks', () => {
  it('exports the new finance sharing hooks from the barrel', () => {
    const content = fs.readFileSync(path.join(HOOKS_DIR, 'index.ts'), 'utf-8');

    expect(content).toContain('useVisibleAccounts');
    expect(content).toContain('useSharedAccounts');
    expect(content).toContain('useGrantsForAccount');
    expect(content).toContain('useMyIssuedGrants');
  });

  it('keeps the legacy useAccounts alias pointed at visible accounts', () => {
    const content = fs.readFileSync(path.join(HOOKS_DIR, 'useAccounts.ts'), 'utf-8');

    expect(content).toContain('useVisibleAccounts as useAccounts');
  });

  it('uses the visibility and grants queries in the sharing hook module', () => {
    const content = fs.readFileSync(path.join(HOOKS_DIR, 'useFinanceSharing.ts'), 'utf-8');

    expect(content).toContain("api['finance/visibility'].listVisibleAccounts");
    expect(content).toContain("api['social/grants'].listGrantsForFinanceEntity");
    expect(content).toContain("api['social/grants'].listGrantsCreatedByUser");
  });
});

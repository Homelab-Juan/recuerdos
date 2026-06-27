// Contract test for the transactionTime plumbing in
// domains/finance/hooks/useTransactionForm.ts. Follows the same
// string-grep convention used by the other form tests in this
// directory (e.g. shareAccountModal.test.ts, accountFormTimezonePicker.test.ts):
// the source must contain the expected patterns so a future refactor
// can't silently drop the field.
//
// The runtime contract — that createTransaction/updateTransaction
// actually accept/persist the field — is covered by the
// convex/tests/transactionTime.test.ts integration suite, which
// calls the real mutations end-to-end.

import fs from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';

const FORM_SOURCE = fs.readFileSync(
  path.resolve(__dirname, 'useTransactionForm.ts'),
  'utf-8',
);

describe('useTransactionForm — transactionTime contract', () => {
  it('declares transactionTime in the form state', () => {
    expect(FORM_SOURCE).toMatch(/transactionTime:\s*string/);
  });

  it('initializes transactionTime via getCurrentDeviceHHMM on mount (lazy useState initializer)', () => {
    // The lazy initializer pattern is the only way to get a fresh
    // value per-form-creation: a top-level const would be captured
    // at module load and stale by the time the form opens.
    expect(FORM_SOURCE).toMatch(/useState<TransactionFormState>\(\(\) => \(\{/);
    expect(FORM_SOURCE).toMatch(/transactionTime:\s*getCurrentDeviceHHMM\(\)/);
  });

  it('defines getCurrentDeviceHHMM producing HH:mm from the device clock', () => {
    // Two-space-padded HH and MM joined by ':' produces the format
    // the backend validator accepts.
    expect(FORM_SOURCE).toMatch(/padStart\(2,\s*'0'\)/);
    expect(FORM_SOURCE).toMatch(/function\s+getCurrentDeviceHHMM/);
  });

  it('exposes a setTransactionTime setter on the hook return', () => {
    expect(FORM_SOURCE).toMatch(/setTransactionTime,\s*\n\s*setRecurringId/);
    expect(FORM_SOURCE).toMatch(/setEditingTransaction/);
  });

  it('loads transactionTime from the tx in setEditingTransaction', () => {
    const fn = FORM_SOURCE.match(/const setEditingTransaction\s*=[\s\S]*?^\s*\}, \[\]\);/m);
    expect(fn).not.toBeNull();
    if (fn) {
      expect(fn[0]).toContain('transactionTime: tx.tx.transactionTime');
    }
  });

  it('validates HH:mm before calling the mutation (mirrors backend regex)', () => {
    expect(FORM_SOURCE).toMatch(/HHMM_REGEX\s*=\s*\/\^/);
    // The error message is the same Spanish string the backend
    // throws, so the form catches it locally before the round trip.
    expect(FORM_SOURCE).toMatch(/HH:mm \(24h\)/);
  });

  it('create: omits transactionTime when the field is empty', () => {
    // The payload spread pattern must NOT include transactionTime
    // when trimmedTime is falsy AND the form is not editing.
    expect(FORM_SOURCE).toMatch(/trimmedTime\s*\?\s*\{\s*transactionTime:\s*trimmedTime/);
  });

  it('update: sends `null` to clear the field when the user empties it', () => {
    expect(FORM_SOURCE).toMatch(/formState\.editingId\s*\?\s*\{\s*transactionTime:\s*null/);
  });

  it('does not silently change occurredAt when transactionTime is set (cycle-math safety)', () => {
    // The user explicitly asked for this separation: occurredAt is
    // the system instant and must not be reconstructed from
    // dayKey + transactionTime. The form hook should never write to
    // occurredAt directly.
    expect(FORM_SOURCE).not.toMatch(/occurredAt\s*[:=]/);
  });
});

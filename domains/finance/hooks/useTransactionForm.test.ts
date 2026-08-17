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
    expect(FORM_SOURCE).toMatch(/setTransactionTime,\s*\n\s*setReceiptPath/);
    expect(FORM_SOURCE).toMatch(/setEditingTransaction/);
  });

  it('exposes a setReceiptPath setter on the hook return', () => {
    expect(FORM_SOURCE).toMatch(/setReceiptPath,\s*\n\s*setRecurringId/);
  });

  it('passes receiptPath on create if non-empty', () => {
    expect(FORM_SOURCE).toMatch(/\.\.\.\(formState\.receiptPath \? \{ receiptPath: formState\.receiptPath \} : \{\}\)/);
  });

  it('loads transactionTime from the tx in setEditingTransaction', () => {
    // When editing an existing tx, the form loads its transactionTime field.
    expect(FORM_SOURCE).toMatch(/transactionTime:\s*tx\.tx\.transactionTime/);
  });

  it('validates HH:mm before calling the mutation (mirrors backend regex)', () => {
    expect(FORM_SOURCE).toMatch(/HHMM_REGEX\s*=\s*\/\^/);
    // The error message is the same Spanish string the backend
    // throws, so the form catches it locally before the round trip.
    expect(FORM_SOURCE).toMatch(/HH:mm \(24h\)/);
  });

  it('create: passes transactionTime as trimmedTime || undefined', () => {
    // On create, an empty transactionTime is passed as undefined
    // (implicitly omitted from the payload by the spread).
    expect(FORM_SOURCE).toMatch(/transactionTime:\s*trimmedTime\s*\|\|\s*undefined/);
  });

  it('update: sends null to clear the field when the user empties it', () => {
    expect(FORM_SOURCE).toMatch(/transactionTime:\s*trimmedTime\s*\?\s*trimmedTime\s*:\s*null/);
  });

  it('sets occurredAt to Date.now() on create, not reconstructed from dayKey (cycle-math safety)', () => {
    // In the local-first model, the form hook captures the system
    // instant at submission time. occurredAt is set to Date.now(),
    // NOT reconstructed from dayKey + transactionTime, preserving
    // the cycle-math invariant.
    expect(FORM_SOURCE).toMatch(/occurredAt:\s*Date\.now\(\)/);
    expect(FORM_SOURCE).not.toMatch(/occurredAt.*dayKey/);
  });

  it('clears category state and omits categoryId for transfers', () => {
    expect(FORM_SOURCE).toMatch(/kind === 'transfer'\s*\n?\s*\? \{ \.\.\.prev, kind, categoryId: undefined, categoryText: '' \}/);
    expect(FORM_SOURCE).toMatch(/formState\.kind !== 'transfer' && formState\.categoryId/);
  });
});

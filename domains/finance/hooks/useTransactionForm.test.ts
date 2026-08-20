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

describe('useTransactionForm — wealth allocation sections', () => {
  it('derives an allocationSections list (deposit/withdrawal per pillar) instead of a single boolean', () => {
    expect(FORM_SOURCE).toContain('allocationSections');
    expect(FORM_SOURCE).not.toContain('showAllocation');
    expect(FORM_SOURCE).toMatch(/direction: 'deposit'/);
    expect(FORM_SOURCE).toMatch(/direction: 'withdrawal'/);
  });

  it('savings outflows produce a withdrawal section', () => {
    // expense / transfer source-side savings => Origen de fondos
    expect(FORM_SOURCE).toMatch(/kind === 'expense' && sourcePillar === 'savings'/);
    expect(FORM_SOURCE).toMatch(/sourcePillar === 'savings' && destinationPillar !== 'savings'/);
  });

  it('edits a section without clobbering the other side (setSectionAllocations)', () => {
    expect(FORM_SOURCE).toContain('setSectionAllocations');
    expect(FORM_SOURCE).toMatch(/allocations: \[\.\.\.other, \.\.\.lines\]/);
  });

  it('validates each section independently on submit', () => {
    expect(FORM_SOURCE).toContain('hasValidWithdrawalAllocation');
    expect(FORM_SOURCE).toContain('finance.validation_funds_source_total');
  });

  it('persists wealth lines for every submit and drops stale lines on kind changes', () => {
    // replaceAllocations is called idempotently on any wealth-affecting
    // submit (income/expense/transfer, create or edit), and the
    // investment source-side synthetic line is preserved separately.
    expect(FORM_SOURCE).toMatch(/replaceAllocations\(userId, String\(result\.id\), persistedAllocations\)/);
    expect(FORM_SOURCE).toContain("purpose: 'free', amount: -amount");
  });
});

describe('useTransactionForm — insufficient source balance guard', () => {
  it('threads currentBalance through the account list so balance checks can run', () => {
    // The hook needs the account's current balance (not just id/name/type)
    // to decide whether a savings withdrawal exceeds available funds.
    expect(FORM_SOURCE).toMatch(/currentBalance: number \}\[\],/);
    expect(FORM_SOURCE).toMatch(/selectedAccount\.currentBalance/);
  });

  it('derives hasInsufficientFunds from withdrawal sections vs the source account balance', () => {
    expect(FORM_SOURCE).toContain('hasInsufficientFunds');
    expect(FORM_SOURCE).toContain('direction === \'withdrawal\'');
    expect(FORM_SOURCE).toMatch(/parsedAmount > selectedAccount\.currentBalance/);
  });

  it('exposes a localized warning message for the funds-source section', () => {
    expect(FORM_SOURCE).toMatch(/insufficientFundsMessage/);
    expect(FORM_SOURCE).toMatch(/finance\.funds_source_insufficient_balance/);
  });

  it('blocks submit with an localized error when the source account lacks balance', () => {
    expect(FORM_SOURCE).toMatch(/hasInsufficientFunds\) \{\n\s+setError\(t\('finance\.validation_insufficient_balance'\)\)/);
    expect(FORM_SOURCE).toMatch(/finance\.validation_insufficient_balance/);
  });
});
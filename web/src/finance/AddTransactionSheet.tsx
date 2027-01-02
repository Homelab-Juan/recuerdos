import { useEffect, useState } from 'react';
import { Alert, Button, Group, SegmentedControl, Select, Stack, Text, TextInput } from '@mantine/core';
import { useLiveQuery } from '@tanstack/react-db';
import { t } from '../copy/en';
import { Sheet } from '../shell/Sheet';
import type { FinanceTransaction } from './api';
import { parseAmountToMinor, todayLocalDate } from './money';
import { errText, randomKey, trackOp, type PanelCtx } from './panelActions';

/**
 * Add/Edit transaction sheet (redesign task 12, D4/A6/A7).
 * Create modes: Expense | Income | Transfer (third segment, D4).
 * Edit mode mirrors the former inline edit form (transfer legs and
 * openings were never editable there and stay so). All mutations go
 * through the same runtime outbox actions with the same queue
 * tracking texts as the inline forms — full offline parity: create,
 * edit, void and transfer queue durably and sync idempotently; the
 * Save action is disabled only when the outbox itself is
 * unavailable. Account pickers list only the viewer's accessible
 * accounts (the scoped collection); transfer rows/pickers render
 * exactly what the API returned for this viewer (A7).
 */
export function AddTransactionSheet({
  ctx,
  opened,
  onClose,
  editing,
}: {
  ctx: PanelCtx;
  opened: boolean;
  onClose: () => void;
  editing: FinanceTransaction | null;
}) {
  const accLive = useLiveQuery((q) => q.from({ accounts: ctx.runtime.accounts }));
  const catLive = useLiveQuery((q) => q.from({ categories: ctx.runtime.categories }));
  const payLive = useLiveQuery((q) => q.from({ payees: ctx.runtime.payees }));

  const accounts = [...accLive.data]
    .filter((a) => !a.archivedAt)
    .sort((a, b) => {
      if (a.visibility !== b.visibility) return a.visibility === 'shared' ? -1 : 1;
      return a.name.localeCompare(b.name);
    });
  const categories = [...catLive.data].filter((c) => !c.archivedAt);
  const payees = [...payLive.data].filter((p) => !p.archivedAt);

  const [segment, setSegment] = useState<string>('expense');
  const [amount, setAmount] = useState('');
  const [accountId, setAccountId] = useState<string | null>(null);
  const [fromId, setFromId] = useState<string | null>(null);
  const [toId, setToId] = useState<string | null>(null);
  const [date, setDate] = useState(todayLocalDate);
  const [categoryId, setCategoryId] = useState<string | null>(null);
  const [payeeId, setPayeeId] = useState<string | null>(null);
  const [description, setDescription] = useState('');
  const [confirmVoid, setConfirmVoid] = useState(false);
  // The sheet's own failures render inside the sheet: a page-level alert
  // hides behind the drawer overlay (walker audit, finance finding #9).
  const [sheetError, setSheetError] = useState<string | null>(null);
  const fail = (msg: string) => setSheetError(msg);
  const clearSheetMessages = () => {
    setSheetError(null);
    ctx.clearMessages();
  };
  // Sync validation lands only inside the sheet (the page-level alert
  // hides behind the drawer overlay — walker #9). ASYNC queue/durability
  // failures land in BOTH: the sheet shows them while it is open, and
  // the page-level finance-error keeps the honest record after the
  // person dismisses the sheet (the offline-finance e2e contract).
  const trackCtx: PanelCtx = {
    ...ctx,
    fail: (msg: string) => {
      setSheetError(msg);
      ctx.fail(msg);
    },
    clearMessages: clearSheetMessages,
  };

  // Reset/prefill on open (parity with the former inline forms).
  useEffect(() => {
    if (!opened) return;
    setConfirmVoid(false);
    setSheetError(null);
    if (editing) {
      setSegment(editing.amountMinor < 0 ? 'expense' : 'income');
      setAmount(String(Math.abs(editing.amountMinor) / 100));
      setAccountId(editing.accountId);
      setDate(editing.transactionDate);
      setCategoryId(editing.categoryId ?? null);
      setPayeeId(editing.payeeId ?? null);
      setDescription(editing.description);
    } else {
      setSegment('expense');
      setAmount('');
      setAccountId(null);
      setFromId(null);
      setToId(null);
      setDate(todayLocalDate());
      setCategoryId(null);
      setPayeeId(null);
      setDescription('');
    }
  }, [opened, editing]);

  const queueBlocked = ctx.runtime.queueUnavailableReason() !== null;

  const categoryOptions = (forKind: string) =>
    categories
      .filter((c) => c.kind === 'both' || c.kind === forKind)
      .map((c) => ({ value: c.id, label: c.name }));

  const submitCreate = () => {
    const acct = accounts.find((a) => a.id === (accountId ?? accounts[0]?.id));
    if (!acct) {
      fail('Create an account first.');
      return;
    }
    let magnitude: number;
    try {
      magnitude = parseAmountToMinor(amount);
    } catch (e) {
      fail(errText(e));
      return;
    }
    if (magnitude === 0) {
      fail('Amount must not be zero.');
      return;
    }
    const now = new Date().toISOString();
    const row: FinanceTransaction = {
      id: randomKey(),
      accountId: acct.id,
      accountName: acct.name,
      accountVisibility: acct.visibility,
      type: segment as FinanceTransaction['type'],
      amountMinor: segment === 'expense' ? -Math.abs(magnitude) : Math.abs(magnitude),
      currencyCode: acct.currencyCode,
      transactionDate: date,
      description: description.trim(),
      payeeId: payeeId ?? undefined,
      payeeName: payees.find((p) => p.id === payeeId)?.name,
      categoryId: categoryId ?? undefined,
      categoryName: categories.find((c) => c.id === categoryId)?.name,
      createdBy: ctx.userId,
      updatedBy: ctx.userId,
      createdAt: now,
      updatedAt: now,
      revision: 1,
    };
    try {
      const op = ctx.runtime.queueCreateTransaction(row);
      trackOp(
        trackCtx,
        op,
        {
          queued: 'Saved on this device — waiting to sync.',
          synced: 'Transaction synchronized.',
        },
        () => {
          setAmount((cur) => (cur === amount ? '' : cur));
          setDescription((cur) => (cur === description ? '' : cur));
          onClose();
        },
      );
    } catch (e) {
      fail(errText(e));
    }
  };

  const submitTransfer = () => {
    const fromAcct = accounts.find((a) => a.id === (fromId ?? accounts[0]?.id));
    const toAcct = accounts.find((a) => a.id === (toId ?? accounts[1]?.id));
    if (!fromAcct || !toAcct) {
      fail('Choose source and destination accounts.');
      return;
    }
    if (fromAcct.id === toAcct.id) {
      fail('Source and destination must be different accounts.');
      return;
    }
    let magnitude: number;
    try {
      magnitude = parseAmountToMinor(amount);
    } catch (e) {
      fail(errText(e));
      return;
    }
    if (magnitude <= 0) {
      fail('Transfer amount must be positive.');
      return;
    }
    const now = new Date().toISOString();
    const transferId = randomKey();
    const fromLegId = randomKey();
    const toLegId = randomKey();
    const desc = description.trim();
    // One outbox transaction carries both optimistic legs; the server
    // creates the atomic transfer in a single POST (ADR 0011 D1).
    const fromLeg: FinanceTransaction = {
      id: fromLegId,
      accountId: fromAcct.id,
      accountName: fromAcct.name,
      accountVisibility: fromAcct.visibility,
      type: 'transfer_leg',
      amountMinor: -magnitude,
      currencyCode: fromAcct.currencyCode,
      transactionDate: date,
      description: desc,
      transferId,
      counterpartAccountId: toAcct.id,
      counterpartAccountName: toAcct.name,
      counterpartTransactionId: toLegId,
      createdBy: ctx.userId,
      updatedBy: ctx.userId,
      createdAt: now,
      updatedAt: now,
      revision: 1,
    };
    const toLeg: FinanceTransaction = {
      ...fromLeg,
      id: toLegId,
      accountId: toAcct.id,
      accountName: toAcct.name,
      accountVisibility: toAcct.visibility,
      amountMinor: magnitude,
      currencyCode: toAcct.currencyCode,
      counterpartAccountId: fromAcct.id,
      counterpartAccountName: fromLeg.accountName,
      counterpartTransactionId: fromLegId,
    };
    try {
      const op = ctx.runtime.queueCreateTransfer(fromLeg, toLeg);
      trackOp(
        trackCtx,
        op,
        {
          queued: 'Transfer saved on this device — waiting to sync.',
          synced: 'Transfer recorded.',
        },
        () => {
          setAmount((cur) => (cur === amount ? '' : cur));
          setDescription((cur) => (cur === description ? '' : cur));
          onClose();
        },
      );
    } catch (e) {
      fail(errText(e));
    }
  };

  const submitEdit = () => {
    if (!editing) return;
    let magnitude: number;
    try {
      magnitude = parseAmountToMinor(amount);
    } catch (e) {
      fail(errText(e));
      return;
    }
    try {
      const op = ctx.runtime.queueUpdateTransaction(editing, {
        type: segment,
        amountMinor: segment === 'expense' ? -Math.abs(magnitude) : Math.abs(magnitude),
        transactionDate: date,
        description: description.trim(),
        categoryId,
        payeeId,
      });
      trackOp(
        trackCtx,
        op,
        { queued: 'Edit saved on this device — waiting to sync.', synced: 'Transaction updated.' },
        () => onClose(),
      );
    } catch (e) {
      fail(errText(e));
    }
  };

  const submitVoid = () => {
    if (!editing) return;
    try {
      const op = ctx.runtime.queueVoidTransaction(
        editing,
        editing.type === 'transfer_leg' ? editing.counterpartTransactionId : undefined,
      );
      trackOp(
        trackCtx,
        op,
        {
          queued: 'Void saved on this device — waiting to sync.',
          synced: 'Transaction voided.',
        },
        () => onClose(),
      );
    } catch (e) {
      fail(errText(e));
    }
  };

  const isTransfer = !editing && segment === 'transfer';
  const accountOptions = accounts.map((a) => ({ value: a.id, label: `${a.name} (${a.visibility})` }));

  const footer = (
    <Group justify="flex-end">
      <Button variant="subtle" onClick={onClose}>
        {t('common.cancel')}
      </Button>
      {editing ? (
        <Button
          onClick={() => void submitEdit()}
          disabled={queueBlocked}
          data-testid="txn-edit-save"
          style={{ backgroundColor: 'var(--rz-accent)', color: 'var(--rz-accent-fg)' }}
        >
          {t('finance.saveChanges')}
        </Button>
      ) : isTransfer ? (
        <Button
          onClick={() => void submitTransfer()}
          disabled={queueBlocked}
          data-testid="create-transfer-btn"
          style={{ backgroundColor: 'var(--rz-accent)', color: 'var(--rz-accent-fg)' }}
        >
          {t('common.save')}
        </Button>
      ) : (
        <Button
          onClick={() => void submitCreate()}
          disabled={queueBlocked}
          data-testid="create-transaction-btn"
          style={{ backgroundColor: 'var(--rz-accent)', color: 'var(--rz-accent-fg)' }}
        >
          {t('common.save')}
        </Button>
      )}
    </Group>
  );

  return (
    <Sheet
      opened={opened}
      onClose={onClose}
      title={editing ? t('finance.editTransaction') : t('action.addTransaction')}
      testId="transaction-sheet"
      footer={footer}
      error={sheetError}
    >
      <Stack gap="sm">
        {editing && (
          <Text size="sm" fw={600}>
            {editing.accountName} · revision {editing.revision}
          </Text>
        )}
        <SegmentedControl
          aria-label="Transaction kind"
          value={segment}
          onChange={setSegment}
          data={
            editing
              ? [
                  { value: 'expense', label: t('finance.expense') },
                  { value: 'income', label: t('finance.income') },
                ]
              : [
                  { value: 'expense', label: t('finance.expense') },
                  { value: 'income', label: t('finance.income') },
                  { value: 'transfer', label: t('finance.transfer') },
                ]
          }
        />
        {isTransfer ? (
          <>
            <Select
              label={t('finance.from')}
              value={fromId ?? accounts[0]?.id ?? null}
              onChange={setFromId}
              data-testid="transfer-from"
              data={accountOptions}
              placeholder={t('finance.source')}
            />
            <Select
              label={t('finance.to')}
              value={toId ?? accounts[1]?.id ?? null}
              onChange={setToId}
              data-testid="transfer-to"
              data={accountOptions}
              placeholder={t('finance.destination')}
            />
          </>
        ) : editing ? null : (
          <>
            {accounts.length === 0 && (
              <Alert color="yellow" data-testid="txn-no-accounts">
                No accounts yet. Create your first account on the Accounts page, then come back
                and add your first transaction.
              </Alert>
            )}
            <Select
              label={t('finance.account')}
              value={accountId ?? accounts[0]?.id ?? null}
              onChange={setAccountId}
              data-testid="txn-account-select"
              data={accountOptions}
              placeholder={t('finance.chooseAccount')}
            />
          </>
        )}
        <TextInput
          label={t('finance.amount')}
          value={amount}
          onChange={(e) => setAmount(e.currentTarget.value)}
          placeholder="12,34"
          data-testid={isTransfer ? 'transfer-amount' : 'txn-amount'}
          size="xl"
        />
        <TextInput
          type="date"
          label={t('finance.date')}
          value={date}
          onChange={(e) => setDate(e.currentTarget.value)}
        />
        {!isTransfer && (
          <>
            <Select
              label={editing ? t('finance.category') : t('finance.categoryOptional')}
              value={categoryId}
              onChange={setCategoryId}
              clearable
              data={categoryOptions(segment)}
              placeholder={t('finance.none')}
            />
            <Select
              label={editing ? t('finance.store') : t('finance.storeOptional')}
              value={payeeId}
              onChange={setPayeeId}
              clearable
              data={payees.map((p) => ({
                value: p.id,
                label: editing ? p.name : p.scope === 'private' ? `${p.name} (private)` : p.name,
              }))}
              placeholder={t('finance.none')}
            />
          </>
        )}
        <TextInput
          label={isTransfer ? t('finance.descriptionOptional') : t('finance.description')}
          value={description}
          onChange={(e) => setDescription(e.currentTarget.value)}
        />
        {editing && !editing.voidedAt && (
          <Group gap="xs" pt="sm">
            {confirmVoid ? (
              <>
                <Button
                  size="compact-sm"
                  color="red"
                  disabled={queueBlocked}
                  onClick={() => void submitVoid()}
                >
                  {t('finance.confirmVoid')}
                </Button>
                <Button size="compact-sm" variant="subtle" onClick={() => setConfirmVoid(false)}>
                  {t('finance.keep')}
                </Button>
              </>
            ) : (
              <Button
                size="compact-sm"
                variant="subtle"
                color="red"
                disabled={queueBlocked || ctx.pendingRecordIds.has(editing.id)}
                onClick={() => setConfirmVoid(true)}
              >
                {t('finance.void')}
              </Button>
            )}
          </Group>
        )}
      </Stack>
    </Sheet>
  );
}

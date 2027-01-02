import { useMemo, useState } from 'react';
import {
  Alert,
  Badge,
  Button,
  SegmentedControl,
  Select,
  TextInput,
} from '@mantine/core';
import { Plus } from '@phosphor-icons/react';
import { useLiveQuery } from '@tanstack/react-db';
import type { PrincipalScope } from '../../auth/scoped';
import { t } from '../../copy/en';
import { usePrimaryAction, type PrimaryActionDef } from '../../shell/PrimaryAction';
import type { FinanceTransaction } from '../api';
import { formatMinor, todayLocalDate } from '../money';
import { FINANCE_TXN_WORKING_SET, type FinanceRuntime } from '../store';
import { useFinanceContext } from '../FinanceProvider';
import { ConflictCard, errText, trackOp, usePanelActions } from '../panelActions';
import { AddTransactionSheet } from '../AddTransactionSheet';

/**
 * Finance Transactions page (redesign task 12; extraction of the
 * former TransactionsSection + TransferSection). Filters (period
 * presets, account, category, store) are presentation over the
 * authorized working-set collections — pickers list only accounts
 * the viewer can access (A7). Create/edit/void/transfer live in
 * AddTransactionSheet with full offline parity (A6). Transfer rows
 * render the "Transfer" treatment only when the DTO carries
 * counterpart fields (both-legs viewers, ADR 0010); single-leg rows
 * arrive as plain income/expense and render as such.
 */

type Preset = 'month' | '30d' | 'custom';

function isoLocal(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function FinanceTransactionsPage({
  scope,
  onSessionExpired,
}: {
  scope: PrincipalScope;
  onSessionExpired: (reason: string) => void;
}) {
  const { runtime, initError } = useFinanceContext();
  if (initError) {
    return (
      <Alert color="red" data-testid="finance-init-error">
        {initError}
      </Alert>
    );
  }
  if (!runtime) {
    return <p className="rz-panel-sub">Loading your finance data…</p>;
  }
  return (
    <TransactionsContent runtime={runtime} scope={scope} onSessionExpired={onSessionExpired} />
  );
}

function TransactionsContent({
  runtime,
  scope,
  onSessionExpired,
}: {
  runtime: FinanceRuntime;
  scope: PrincipalScope;
  onSessionExpired: (reason: string) => void;
}) {
  const { diag, pendingOps, failures } = useFinanceContext();
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [editing, setEditing] = useState<FinanceTransaction | null>(null);
  const [confirmVoid, setConfirmVoid] = useState<string | null>(null);
  const [preset, setPreset] = useState<Preset>('month');
  const [fFrom, setFFrom] = useState(() => isoLocal(new Date(new Date().getFullYear(), new Date().getMonth(), 1)));
  const [fTo, setFTo] = useState(todayLocalDate);
  const [fAccount, setFAccount] = useState<string | null>(null);
  const [fCategory, setFCategory] = useState<string | null>(null);
  const [fStore, setFStore] = useState<string | null>(null);

  const pendingRecordIds = useMemo(
    () => new Set(pendingOps.flatMap((o) => o.recordIds)),
    [pendingOps],
  );
  const ctx = usePanelActions(
    runtime,
    scope.userId,
    pendingRecordIds,
    diag,
    onSessionExpired,
    setNotice,
    setError,
  );

  const fabAction = useMemo<PrimaryActionDef>(
    () => ({
      label: t('action.addTransaction'),
      icon: <Plus size={26} aria-hidden="true" />,
      onPress: () => {
        setEditing(null);
        setSheetOpen(true);
      },
    }),
    [],
  );
  usePrimaryAction(fabAction);

  const accLive = useLiveQuery((q) => q.from({ accounts: runtime.accounts }));
  const txnLive = useLiveQuery((q) => q.from({ transactions: runtime.transactions }));
  const catLive = useLiveQuery((q) => q.from({ categories: runtime.categories }));
  const payLive = useLiveQuery((q) => q.from({ payees: runtime.payees }));

  const accounts = [...accLive.data]
    .filter((a) => !a.archivedAt)
    .sort((a, b) => {
      if (a.visibility !== b.visibility) return a.visibility === 'shared' ? -1 : 1;
      return a.name.localeCompare(b.name);
    });
  const transactions = [...txnLive.data].sort((a, b) =>
    b.transactionDate.localeCompare(a.transactionDate) || b.createdAt.localeCompare(a.createdAt),
  );
  const categories = [...catLive.data].filter((c) => !c.archivedAt);
  const payees = [...payLive.data].filter((p) => !p.archivedAt);

  const periodFrom = preset === 'custom' ? fFrom : undefined;
  const periodTo = preset === 'custom' ? fTo : undefined;
  const monthStart = isoLocal(new Date(new Date().getFullYear(), new Date().getMonth(), 1));
  const thirtyDaysAgo = isoLocal(new Date(new Date().getTime() - 29 * 86400000));
  const filtered = transactions.filter(
    (tx) =>
      (!fAccount || tx.accountId === fAccount) &&
      (!fCategory || tx.categoryId === fCategory) &&
      (!fStore || tx.payeeId === fStore) &&
      (!periodFrom || tx.transactionDate >= periodFrom) &&
      (!periodTo || tx.transactionDate <= periodTo) &&
      (preset !== 'month' || tx.transactionDate >= monthStart) &&
      (preset !== '30d' || tx.transactionDate >= thirtyDaysAgo),
  );

  const applyPreset = (value: string) => {
    const next = value as Preset;
    setPreset(next);
    if (next === 'custom') {
      setFFrom(isoLocal(new Date(new Date().getFullYear(), new Date().getMonth(), 1)));
      setFTo(todayLocalDate());
    }
  };

  if (!ctx) {
    return <p className="rz-panel-sub">Loading your finance data…</p>;
  }

  const queueBlocked = ctx.runtime.queueUnavailableReason() !== null;

  const openCreate = () => {
    setEditing(null);
    setSheetOpen(true);
  };

  return (
    <div className="rz-stack" data-testid="finance-panel">
      {queueBlocked && (
        <Alert color="yellow" data-testid="finance-storage-warning">
          {ctx.runtime.queueUnavailableReason()}
        </Alert>
      )}
      {failures.map((f) => (
        <ConflictCard key={f.id} ctx={ctx} failure={f} />
      ))}
      {notice && (
        <Alert color="green" data-testid="finance-notice">
          {notice}
        </Alert>
      )}
      {error && (
        <Alert color="red" data-testid="finance-error">
          {error}
        </Alert>
      )}

      <div className="rz-page-head">
        <div>
          <h1 className="rz-page-title">{t('nav.transactions')}</h1>
        </div>
        <div className="rz-actions">
          <Button
            visibleFrom="sm"
            leftSection={<Plus size={18} aria-hidden="true" />}
            data-testid="txn-add-btn"
            onClick={openCreate}
          >
            {t('action.addTransaction')}
          </Button>
        </div>
      </div>

      <section className="rz-panel" aria-label="Filters">
        <div className="rz-toolbar">
          <SegmentedControl
            aria-label={t('finance.periodFrom')}
            data-testid="txn-period-preset"
            value={preset}
            onChange={applyPreset}
            data={[
              { value: 'month', label: t('finance.periodThisMonth') },
              { value: '30d', label: t('finance.periodLast30') },
              { value: 'custom', label: t('finance.periodCustom') },
            ]}
          />
          <Select
            label={t('finance.filterAccount')}
            value={fAccount}
            onChange={setFAccount}
            clearable
            data={accounts.map((a) => ({ value: a.id, label: a.name }))}
            placeholder={t('finance.allAccounts')}
          />
          <Select
            label={t('finance.filterCategory')}
            value={fCategory}
            onChange={setFCategory}
            clearable
            data={categories.map((c) => ({ value: c.id, label: c.name }))}
            placeholder={t('finance.allCategories')}
          />
          <Select
            label={t('finance.filterStore')}
            value={fStore}
            onChange={setFStore}
            clearable
            data={payees.map((p) => ({ value: p.id, label: p.name }))}
            placeholder={t('finance.allStores')}
          />
          {preset === 'custom' && (
            <>
              <TextInput
                type="date"
                label={t('finance.periodFrom')}
                value={fFrom}
                onChange={(e) => setFFrom(e.currentTarget.value)}
              />
              <TextInput
                type="date"
                label={t('finance.periodTo')}
                value={fTo}
                onChange={(e) => setFTo(e.currentTarget.value)}
              />
            </>
          )}
        </div>
      </section>

      {filtered.length === 0 ? (
        <div className="rz-empty" data-testid="transactions-empty">
          <span className="rz-empty-title">{t('finance.noTransactionsPeriod')}</span>
          <span className="rz-empty-body">{t('finance.noTransactionsFilterHint')}</span>
          <Button variant="light" size="sm" onClick={openCreate}>
            {t('action.addTransaction')}
          </Button>
        </div>
      ) : (
        <section className="rz-panel" aria-label={t('nav.transactions')}>
          <div className="rz-ledger-head" aria-hidden="true">
            <span>{t('finance.date')}</span>
            <span>{t('finance.store')}</span>
            <span>{t('finance.category')}</span>
            <span>{t('finance.account')}</span>
            <span>{t('finance.amount')}</span>
            <span />
          </div>
          <div className="rz-list" style={{ borderTop: 'none' }}>
            {filtered.map((tx) => (
              <div className="rz-txn-row" key={tx.id} data-testid="txn-item">
                <span className="rz-txn-date">{tx.transactionDate}</span>
                <div className="rz-txn-main">
                  <div className="rz-txn-titleline">
                    <span className="rz-txn-title">
                      {tx.payeeName || tx.description || tx.categoryName || t('finance.uncategorised')}
                    </span>
                    {tx.type === 'transfer_leg' && (
                      <Badge size="xs" variant="light">
                        {tx.counterpartAccountName
                          ? `Transfer · ${tx.amountMinor < 0 ? 'to' : 'from'} ${tx.counterpartAccountName}`
                          : 'Transfer'}
                      </Badge>
                    )}
                    {tx.voidedAt && <Badge size="xs" color="gray">Voided</Badge>}
                    {ctx.pendingRecordIds.has(tx.id) && (
                      <Badge size="xs" color="yellow" data-testid="txn-pending-badge">
                        Pending sync
                      </Badge>
                    )}
                  </div>
                  {tx.payeeName && tx.description && tx.description !== tx.payeeName && (
                    <span className="rz-row-meta">{tx.description}</span>
                  )}
                  <span className="rz-txn-mobile-meta">
                    {tx.transactionDate}
                    {` · ${tx.categoryName || t('finance.uncategorised')}`}
                    {` · ${tx.accountName}`}
                  </span>
                </div>
                <span className="rz-txn-cat">{tx.categoryName || t('finance.uncategorised')}</span>
                <span className="rz-txn-account">{tx.accountName}</span>
                <span
                  className="rz-txn-amount"
                  style={{
                    color: tx.amountMinor < 0 ? 'var(--rz-danger-fg)' : 'var(--rz-ok)',
                  }}
                >
                  {formatMinor(tx.amountMinor, tx.currencyCode)}
                </span>
                <div className="rz-txn-actions">
                  {!tx.voidedAt && tx.type !== 'transfer_leg' && tx.type !== 'opening' && (
                    <Button
                      size="compact-xs"
                      variant="subtle"
                      disabled={queueBlocked || ctx.pendingRecordIds.has(tx.id)}
                      onClick={() => {
                        setEditing(tx);
                        setSheetOpen(true);
                      }}
                    >
                      Edit
                    </Button>
                  )}
                  {!tx.voidedAt && tx.type !== 'opening' && confirmVoid !== tx.id && (
                    <Button
                      size="compact-xs"
                      variant="subtle"
                      color="red"
                      disabled={queueBlocked || ctx.pendingRecordIds.has(tx.id)}
                      onClick={() => setConfirmVoid(tx.id)}
                    >
                      {t('finance.void')}
                    </Button>
                  )}
                  {confirmVoid === tx.id && (
                    <>
                      <Button
                        size="compact-xs"
                        color="red"
                        onClick={() => {
                          try {
                            const op = ctx.runtime.queueVoidTransaction(
                              tx,
                              tx.type === 'transfer_leg' ? tx.counterpartTransactionId : undefined,
                            );
                            trackOp(
                              ctx,
                              op,
                              {
                                queued: 'Void saved on this device. Waiting to sync.',
                                synced: 'Transaction voided.',
                              },
                              () => setConfirmVoid(null),
                            );
                          } catch (e) {
                            ctx.fail(errText(e));
                          }
                        }}
                      >
                        {t('finance.confirmVoid')}
                      </Button>
                      <Button size="compact-xs" variant="subtle" onClick={() => setConfirmVoid(null)}>
                        {t('finance.keep')}
                      </Button>
                    </>
                  )}
                </div>
              </div>
            ))}
          </div>
        </section>
      )}
      <p className="rz-footnote" data-testid="txn-working-set-note">
        Showing the latest {FINANCE_TXN_WORKING_SET} movements you can see.
        {(ctx.runtime.hasMoreTransactions() || transactions.length >= FINANCE_TXN_WORKING_SET) &&
          ' Older transactions are not available offline. Connect to see earlier history.'}
      </p>

      <AddTransactionSheet
        ctx={ctx}
        opened={sheetOpen}
        editing={editing}
        onClose={() => {
          setSheetOpen(false);
          setEditing(null);
        }}
      />
    </div>
  );
}

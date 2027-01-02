import { useMemo, useState } from 'react';
import {
  Alert,
  Badge,
  Button,
} from '@mantine/core';
import { Plus } from '@phosphor-icons/react';
import { useLiveQuery } from '@tanstack/react-db';
import type { PrincipalScope } from '../../auth/scoped';
import { t } from '../../copy/en';
import { usePrimaryAction, type PrimaryActionDef } from '../../shell/PrimaryAction';
import { archiveAccount, type FinanceAccount } from '../api';
import { formatMinor } from '../money';
import type { FinanceRuntime } from '../store';
import { useFinanceContext } from '../FinanceProvider';
import { run, usePanelActions } from '../panelActions';
import { AccountSheet } from '../AccountSheet';
import { CreditAccountPanel } from '../CreditAccountPanel';
import { StatementSheet } from '../StatementSheet';

/**
 * Finance Accounts page (redesign task 13): account list with
 * rename (sheet, name only) and archive actions; "New account"
 * opens the account sheet. Administration is online-only per the
 * Step 0 determination (FINDINGS §11): offline, the actions are
 * disabled with an inline explanation and nothing is queued.
 */
export function FinanceAccountsPage({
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
    <AccountsContent runtime={runtime} scope={scope} onSessionExpired={onSessionExpired} />
  );
}

function AccountsContent({
  runtime,
  scope,
  onSessionExpired,
}: {
  runtime: FinanceRuntime;
  scope: PrincipalScope;
  onSessionExpired: (reason: string) => void;
}) {
  const { diag, pendingOps } = useFinanceContext();
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [sheetAccount, setSheetAccount] = useState<FinanceAccount | null>(null);
  const [selectedCreditId, setSelectedCreditId] = useState<string | null>(null);
  const [openStatementId, setOpenStatementId] = useState<string | null>(null);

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

  const online = diag?.online ?? true;

  const fabAction = useMemo<PrimaryActionDef>(
    () => ({
      label: t('finance.newAccount'),
      icon: <Plus size={26} aria-hidden="true" />,
      onPress: () => {
        setSheetAccount(null);
        setSheetOpen(true);
      },
    }),
    [],
  );
  usePrimaryAction(fabAction);

  const { data } = useLiveQuery((q) => q.from({ accounts: runtime.accounts }));
  const { data: statementData } = useLiveQuery((q) => q.from({ statements: runtime.statements }));
  const statementsByAccount = useMemo(() => {
    const m = new Map<string, typeof statementData>();
    for (const s of statementData) {
      const list = m.get(s.creditAccountId) ?? [];
      list.push(s);
      m.set(s.creditAccountId, list);
    }
    return m;
  }, [statementData]);
  const accounts = [...data].sort((a, b) => {
    if (a.visibility !== b.visibility) return a.visibility === 'shared' ? -1 : 1;
    return a.name.localeCompare(b.name);
  });

  if (!ctx) return null;

  const openCreate = () => {
    setSheetAccount(null);
    setSheetOpen(true);
  };

  return (
    <div className="rz-stack" data-testid="finance-panel">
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
          <h1 className="rz-page-title">{t('nav.accounts')}</h1>
        </div>
        <div className="rz-actions">
          <Button
            visibleFrom="sm"
            leftSection={<Plus size={18} aria-hidden="true" />}
            data-testid="new-account-btn"
            disabled={!online}
            onClick={openCreate}
          >
            {t('finance.newAccount')}
          </Button>
        </div>
      </div>

      {!online && (
        <Alert color="yellow" data-testid="accounts-offline-hint">
          {t('finance.onlineOnlyHint')}
        </Alert>
      )}

      <section className="rz-panel" aria-label={t('nav.accounts')}>
        {accounts.length === 0 ? (
          <p className="rz-panel-sub" data-testid="accounts-empty">
            {t('finance.noAccounts')}
          </p>
        ) : (
          <div className="rz-ledger-list" data-testid="account-list">
            {accounts.map((ac) => {
              const due = (statementsByAccount.get(ac.id) ?? [])
                .filter((s) => s.status !== 'paid')
                .sort((a, b) => a.scheduledPaymentDate.localeCompare(b.scheduledPaymentDate))[0];
              return (
                <div className="rz-account-row" key={ac.id} data-testid="account-item">
                  <div className="rz-account-main">
                    <div className="rz-txn-titleline">
                      <span className="rz-txn-title">{ac.name}</span>
                      <Badge
                        size="xs"
                        style={
                          ac.visibility === 'shared'
                            ? { backgroundColor: 'var(--rz-chip-info-bg)', color: 'var(--rz-chip-info-fg)' }
                            : { backgroundColor: 'var(--rz-chip-purple-bg)', color: 'var(--rz-chip-purple-fg)' }
                        }
                      >
                        {ac.visibility === 'shared' ? t('finance.sharedBalance') : t('finance.privateYours')}
                      </Badge>
                      <Badge
                        size="xs"
                        style={{ backgroundColor: 'var(--rz-surface-2)', color: 'var(--rz-text-soft)' }}
                      >
                        {ac.type === 'credit' ? t('finance.credit') : ac.type}
                      </Badge>
                      {ac.archivedAt && (
                        <Badge
                          size="xs"
                          style={{ backgroundColor: 'var(--rz-surface-2)', color: 'var(--rz-text-soft)' }}
                        >
                          {t('finance.archived')}
                        </Badge>
                      )}
                    </div>
                    {ac.type === 'credit' && (
                      <span className="rz-row-meta" data-testid="credit-available-line">
                        {t('finance.availableCredit')}:{' '}
                        {formatMinor(ac.availableCreditMinor ?? 0, ac.currencyCode)}
                        {due
                          ? ` · ${formatMinor(due.amountDueMinor, ac.currencyCode)} due ${due.scheduledPaymentDate}`
                          : ''}
                      </span>
                    )}
                  </div>
                  <span className="rz-account-amount">
                    {ac.type === 'credit'
                      ? formatMinor(ac.outstandingMinor ?? 0, ac.currencyCode)
                      : formatMinor(ac.balanceMinor, ac.currencyCode)}
                  </span>
                  <div className="rz-account-actions">
                    {ac.type === 'credit' && (
                      <Button
                        size="compact-sm"
                        variant="subtle"
                        data-testid="account-details-btn"
                        onClick={() =>
                          setSelectedCreditId((cur) => (cur === ac.id ? null : ac.id))
                        }
                      >
                        {t('finance.creditDetails')}
                      </Button>
                    )}
                    <Button
                      size="compact-sm"
                      variant="subtle"
                      disabled={!online}
                      onClick={() => {
                        setSheetAccount(ac);
                        setSheetOpen(true);
                      }}
                    >
                      {ac.type === 'credit' ? t('finance.editCreditSettings') : t('finance.rename')}
                    </Button>
                    {!ac.archivedAt && (
                      <Button
                        size="compact-sm"
                        variant="light"
                        color="gray"
                        disabled={!online}
                        onClick={() =>
                          void run(ctx, () => archiveAccount(ac.id, ac.revision), 'Account archived. Its history is kept.')
                        }
                      >
                        {t('finance.archive')}
                      </Button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {selectedCreditId &&
        (() => {
          const selected = accounts.find((a) => a.id === selectedCreditId && a.type === 'credit');
          return selected ? (
            <CreditAccountPanel
              key={selected.id}
              ctx={ctx}
              account={selected}
              online={online}
              onEditSettings={(ac) => {
                setSheetAccount(ac);
                setSheetOpen(true);
              }}
              onOpenStatement={(id) => setOpenStatementId(id)}
            />
          ) : null;
        })()}

      <AccountSheet
        ctx={ctx}
        opened={sheetOpen}
        account={sheetAccount}
        online={online}
        accounts={accounts}
        onClose={() => {
          setSheetOpen(false);
          setSheetAccount(null);
        }}
      />
      <StatementSheet
        ctx={ctx}
        opened={openStatementId !== null}
        statementId={openStatementId}
        online={online}
        onClose={() => setOpenStatementId(null)}
      />
    </div>
  );
}

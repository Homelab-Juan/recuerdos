import { useMemo, useState } from 'react';
import {
  Alert,
  Badge,
  Button,
  Card,
  Group,
  Stack,
  Text,
  Title,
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
    return <Text c="dimmed">Loading your finance data…</Text>;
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
    <Stack gap="md" data-testid="finance-panel">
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

      <Group justify="space-between" align="flex-end" wrap="wrap">
        <Title order={1}>{t('nav.accounts')}</Title>
        <Button
          visibleFrom="sm"
          leftSection={<Plus size={18} aria-hidden="true" />}
          data-testid="new-account-btn"
          disabled={!online}
          onClick={openCreate}
          style={{ backgroundColor: 'var(--rz-accent)', color: 'var(--rz-accent-fg)' }}
        >
          {t('finance.newAccount')}
        </Button>
      </Group>

      {!online && (
        <Alert color="yellow" data-testid="accounts-offline-hint">
          {t('finance.onlineOnlyHint')}
        </Alert>
      )}

      <Card withBorder padding="lg" radius="lg">
        <Stack gap="sm">
          {accounts.length === 0 ? (
            <Text size="sm" c="dimmed" data-testid="accounts-empty">
              {t('finance.noAccounts')}
            </Text>
          ) : (
            <Stack gap="xs" data-testid="account-list">
              {accounts.map((ac) => (
                <Group
                  key={ac.id}
                  justify="space-between"
                  wrap="nowrap"
                  data-testid="account-item"
                  style={{
                    border: '1px solid var(--rz-border)',
                    borderRadius: 10,
                    padding: '10px 14px',
                    backgroundColor: 'var(--rz-topbar)',
                  }}
                >
                  <Stack gap={4}>
                    <Text fw={500}>{ac.name}</Text>
                    <Group gap={6}>
                      <Badge
                        size="sm"
                        style={
                          ac.visibility === 'shared'
                            ? { backgroundColor: 'var(--rz-chip-info-bg)', color: 'var(--rz-chip-info-fg)' }
                            : { backgroundColor: 'var(--rz-chip-purple-bg)', color: 'var(--rz-chip-purple-fg)' }
                        }
                      >
                        {ac.visibility === 'shared' ? t('finance.sharedBalance') : t('finance.privateYours')}
                      </Badge>
                      <Badge
                        size="sm"
                        style={{ backgroundColor: 'var(--rz-surface-2)', color: 'var(--rz-text-soft)' }}
                      >
                        {ac.type === 'credit' ? t('finance.credit') : ac.type}
                      </Badge>
                      {ac.type === 'credit' && (
                        <Text size="xs" c="dimmed" data-testid="credit-available-line">
                          {t('finance.availableCredit')}:{' '}
                          {formatMinor(ac.availableCreditMinor ?? 0, ac.currencyCode)}
                          {(() => {
                            const due = (statementsByAccount.get(ac.id) ?? [])
                              .filter((s) => s.status !== 'paid')
                              .sort((a, b) => a.scheduledPaymentDate.localeCompare(b.scheduledPaymentDate))[0];
                            return due
                              ? ` · ${formatMinor(due.amountDueMinor, ac.currencyCode)} · ${due.scheduledPaymentDate}`
                              : '';
                          })()}
                        </Text>
                      )}
                      {ac.archivedAt && (
                        <Badge
                          size="sm"
                          style={{ backgroundColor: 'var(--rz-surface-2)', color: 'var(--rz-text-soft)' }}
                        >
                          {t('finance.archived')}
                        </Badge>
                      )}
                    </Group>
                  </Stack>
                  <Group gap="xs" wrap="nowrap">
                    <Text fw={600}>
                      {ac.type === 'credit'
                        ? formatMinor(ac.outstandingMinor ?? 0, ac.currencyCode)
                        : formatMinor(ac.balanceMinor, ac.currencyCode)}
                    </Text>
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
                  </Group>
                </Group>
              ))}
            </Stack>
          )}
        </Stack>
      </Card>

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
    </Stack>
  );
}

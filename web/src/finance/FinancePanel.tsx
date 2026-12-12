/**
 * Finance panel (M7): accounts, transactions, transfers, taxonomy and
 * scoped summaries. Reads come from principal-scoped TanStack DB
 * collections (server-authorized projections only); writes are
 * ONLINE-ONLY direct API calls in this milestone — the UI says so and
 * only shows success after the server confirms. The server remains
 * authoritative for every authorization decision.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Alert,
  Badge,
  Button,
  Card,
  Group,
  SegmentedControl,
  Select,
  SimpleGrid,
  Stack,
  Table,
  Text,
  TextInput,
} from '@mantine/core';
import { useLiveQuery } from '@tanstack/react-db';
import type { PrincipalScope } from '../auth/scoped';
import {
  archiveAccount,
  createAccount,
  createCategory,
  createPayee,
  createTransaction,
  createTransfer,
  getSummary,
  updateAccount,
  updateCategory,
  updatePayee,
  updateTransaction,
  voidTransaction,
  FinanceApiError,
  type FinanceAccount,
  type FinanceCategory,
  type FinanceSummary,
  type FinanceTransaction,
} from './api';
import { formatMinor, parseAmountToMinor, todayLocalDate } from './money';
import { initFinance, FINANCE_TXN_WORKING_SET, type FinanceRuntime } from './store';

function randomKey(): string {
  return crypto.randomUUID();
}

function errText(e: unknown): string {
  if (e instanceof FinanceApiError) {
    if (e.code === 'record_conflict') {
      const cur = e.details?.currentRevision;
      return `This record changed since you loaded it${typeof cur === 'number' ? ` (now revision ${cur})` : ''}. Latest data has been reloaded — please review and try again.`;
    }
    return e.message;
  }
  if (e instanceof Error) return e.message;
  return 'Something went wrong.';
}

interface PanelCtx {
  runtime: FinanceRuntime;
  onSessionExpired: (reason: string) => void;
  notify: (msg: string) => void;
  fail: (msg: string) => void;
  clearMessages: () => void;
  refresh: () => Promise<void>;
}

function usePanelActions(
  runtime: FinanceRuntime | null,
  onSessionExpired: (reason: string) => void,
  setNotice: (m: string | null) => void,
  setError: (m: string | null) => void,
): PanelCtx | null {
  const refresh = useCallback(async () => {
    await runtime?.refetchAll();
  }, [runtime]);
  if (!runtime) return null;
  return {
    runtime,
    onSessionExpired,
    notify: (m) => {
      setNotice(m);
      setError(null);
    },
    fail: (m) => {
      setError(m);
      setNotice(null);
    },
    clearMessages: () => {
      setNotice(null);
      setError(null);
    },
    refresh,
  };
}

/** Run a mutation: guards 401 -> session-expired flow, surfaces errors. */
async function run(
  ctx: PanelCtx,
  fn: () => Promise<unknown>,
  success: string,
): Promise<boolean> {
  ctx.clearMessages();
  try {
    await fn();
    ctx.notify(success);
    await ctx.refresh();
    return true;
  } catch (e) {
    if (e instanceof FinanceApiError && e.status === 401) {
      ctx.onSessionExpired('Your session has expired. Please log in again.');
      return false;
    }
    ctx.fail(errText(e));
    await ctx.refresh().catch(() => undefined);
    return false;
  }
}

export default function FinancePanel(props: {
  scope: PrincipalScope;
  onSessionExpired: (reason: string) => void;
}) {
  const [runtime, setRuntime] = useState<FinanceRuntime | null>(null);
  const [initError, setInitError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [summary, setSummary] = useState<FinanceSummary | null>(null);
  const [from, setFrom] = useState(() => {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-01`;
  });
  const [to, setTo] = useState(todayLocalDate);

  useEffect(() => {
    let cancelled = false;
    let rt: FinanceRuntime | null = null;
    void initFinance(props.scope)
      .then((r) => {
        rt = r;
        if (!cancelled) setRuntime(r);
        else void r.dispose();
      })
      .catch(() => {
        if (!cancelled) setInitError('Finance storage could not be initialized on this device.');
      });
    return () => {
      cancelled = true;
      if (rt) void rt.dispose();
    };
  }, [props.scope.userId, props.scope.householdId]);

  const loadSummary = useCallback(async () => {
    try {
      setSummary(await getSummary(from || undefined, to || undefined));
    } catch (e) {
      if (e instanceof FinanceApiError && e.status === 401) {
        props.onSessionExpired('Your session has expired. Please log in again.');
      }
    }
  }, [from, to, props]);

  useEffect(() => {
    if (runtime) void loadSummary();
  }, [runtime, loadSummary]);

  const ctx = usePanelActions(runtime, props.onSessionExpired, setNotice, setError);
  const refreshAll = useCallback(async () => {
    await runtime?.refetchAll();
    await loadSummary();
  }, [runtime, loadSummary]);

  if (initError) {
    return (
      <Alert color="red" data-testid="finance-init-error">
        {initError}
      </Alert>
    );
  }
  if (!ctx) {
    return <Text c="dimmed">Loading your finance data…</Text>;
  }
  const panelCtx: PanelCtx = { ...ctx, refresh: refreshAll };

  return (
    <Stack gap="md">
      <Alert color="blue" data-testid="finance-online-note">
        Finance saves <strong>online only</strong> in this release: an entry is saved only
        after the server confirms it. Offline finance arrives in a later milestone.
      </Alert>
      {!runtime?.persisted && (
        <Alert color="yellow" data-testid="finance-storage-warning">
          Offline storage is unavailable on this device — showing live server data only.
        </Alert>
      )}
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

      <Card withBorder padding="md" data-testid="finance-summary">
        <Stack gap="xs">
          <Text fw={600}>Overview</Text>
          {summary ? (
            <SimpleGrid cols={3}>
              <Stack gap={0}>
                <Text size="xs" c="dimmed">Total (accounts you can see)</Text>
                <Text fw={600} data-testid="summary-total">
                  {formatMinor(summary.totalBalanceMinor, summary.currencyCode)}
                </Text>
              </Stack>
              <Stack gap={0}>
                <Text size="xs" c="dimmed">Shared accounts</Text>
                <Text data-testid="summary-shared">
                  {formatMinor(summary.sharedBalanceMinor, summary.currencyCode)}
                </Text>
              </Stack>
              <Stack gap={0}>
                <Text size="xs" c="dimmed">Your private accounts</Text>
                <Text data-testid="summary-private">
                  {formatMinor(summary.privateBalanceMinor, summary.currencyCode)}
                </Text>
              </Stack>
            </SimpleGrid>
          ) : (
            <Text size="sm" c="dimmed">Loading totals…</Text>
          )}
          <Group grow>
            <TextInput type="date" label="Period from" value={from} onChange={(e) => setFrom(e.currentTarget.value)} />
            <TextInput type="date" label="Period to" value={to} onChange={(e) => setTo(e.currentTarget.value)} />
          </Group>
          {summary && (
            <Group gap="lg">
              <Text size="sm">
                Income <Text span fw={600}>{formatMinor(summary.incomeMinor, summary.currencyCode)}</Text>
              </Text>
              <Text size="sm">
                Expenses <Text span fw={600}>{formatMinor(-summary.expenseMinor, summary.currencyCode)}</Text>
              </Text>
              <Text size="sm">
                Net <Text span fw={600}>{formatMinor(summary.netMinor, summary.currencyCode)}</Text>
              </Text>
            </Group>
          )}
          {summary && summary.byCategory.length > 0 && (
            <Stack gap={2}>
              <Text size="sm" fw={600}>By category (period)</Text>
              {summary.byCategory.map((ct) => (
                <Text size="sm" key={ct.categoryId || ct.categoryName}>
                  {ct.categoryName || 'Uncategorised'}:{' '}
                  {ct.incomeMinor > 0 && <>+{formatMinor(ct.incomeMinor, summary.currencyCode)} </>}
                  {ct.expenseMinor > 0 && <>{formatMinor(-ct.expenseMinor, summary.currencyCode)}</>}
                </Text>
              ))}
            </Stack>
          )}
        </Stack>
      </Card>

      <AccountsSection ctx={panelCtx} />
      <TransactionsSection ctx={panelCtx} />
      <TransferSection ctx={panelCtx} />
      <TaxonomySection ctx={panelCtx} />
    </Stack>
  );
}

// ---------------------------------------------------------------- accounts

function AccountsSection({ ctx }: { ctx: PanelCtx }) {
  const { data } = useLiveQuery((q) => q.from({ accounts: ctx.runtime.accounts }));
  const accounts = [...data].sort((a, b) => {
    if (a.visibility !== b.visibility) return a.visibility === 'shared' ? -1 : 1;
    return a.name.localeCompare(b.name);
  });
  const [name, setName] = useState('');
  const [type, setType] = useState<string>('checking');
  const [visibility, setVisibility] = useState<string>('shared');
  const [opening, setOpening] = useState('');
  const idemKey = useRef(randomKey());
  const [renaming, setRenaming] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');

  const submit = async () => {
    let openingMinor = 0;
    try {
      openingMinor = opening.trim() === '' ? 0 : parseAmountToMinor(opening);
    } catch (e) {
      ctx.fail(errText(e));
      return;
    }
    const submittedName = name.trim();
    const submittedOpening = opening;
    const ok = await run(
      ctx,
      () =>
        createAccount(
          { name: submittedName, type: type as FinanceAccount['type'], visibility: visibility as FinanceAccount['visibility'], openingBalanceMinor: openingMinor },
          idemKey.current,
        ),
      'Account created.',
    );
    if (ok) {
      // Clear only fields the user has not edited since submitting.
      setName((cur) => (cur.trim() === submittedName ? '' : cur));
      setOpening((cur) => (cur === submittedOpening ? '' : cur));
      idemKey.current = randomKey();
    }
  };

  return (
    <Card withBorder padding="md">
      <Stack gap="sm">
        <Text fw={600}>Accounts</Text>
        {accounts.length === 0 ? (
          <Text size="sm" c="dimmed" data-testid="accounts-empty">
            No accounts yet. Create your first shared account below.
          </Text>
        ) : (
          <Stack gap="xs" data-testid="account-list">
            {accounts.map((ac) => (
              <Group key={ac.id} justify="space-between" data-testid="account-item">
                <Group gap="xs">
                  <Text fw={500}>{ac.name}</Text>
                  <Badge color={ac.visibility === 'shared' ? 'blue' : 'grape'} size="sm">
                    {ac.visibility === 'shared' ? 'Shared' : 'Private · yours'}
                  </Badge>
                  <Badge variant="light" size="sm">{ac.type}</Badge>
                  {ac.archivedAt && <Badge color="gray" size="sm">Archived</Badge>}
                </Group>
                <Group gap="xs">
                  <Text fw={600}>{formatMinor(ac.balanceMinor, ac.currencyCode)}</Text>
                  {renaming === ac.id ? (
                    <>
                      <TextInput
                        size="xs"
                        value={renameValue}
                        onChange={(e) => setRenameValue(e.currentTarget.value)}
                        aria-label="New account name"
                      />
                      <Button
                        size="compact-sm"
                        onClick={() =>
                          void run(ctx, () => updateAccount(ac.id, renameValue.trim(), ac.revision), 'Account renamed.').then(
                            (ok) => ok && setRenaming(null),
                          )
                        }
                      >
                        Save
                      </Button>
                    </>
                  ) : (
                    <Button
                      size="compact-sm"
                      variant="subtle"
                      onClick={() => {
                        setRenaming(ac.id);
                        setRenameValue(ac.name);
                      }}
                    >
                      Rename
                    </Button>
                  )}
                  {!ac.archivedAt && (
                    <Button
                      size="compact-sm"
                      variant="light"
                      color="gray"
                      onClick={() => void run(ctx, () => archiveAccount(ac.id, ac.revision), 'Account archived. Its history is kept.')}
                    >
                      Archive
                    </Button>
                  )}
                </Group>
              </Group>
            ))}
          </Stack>
        )}
        <Group grow align="flex-end">
          <TextInput label="Account name" value={name} onChange={(e) => setName(e.currentTarget.value)} />
          <Select
            label="Type"
            value={type}
            onChange={(v) => setType(v ?? 'checking')}
            data={[
              { value: 'checking', label: 'Checking' },
              { value: 'savings', label: 'Savings' },
              { value: 'cash', label: 'Cash' },
            ]}
          />
          <Select
            label="Visibility"
            data-testid="account-visibility"
            value={visibility}
            onChange={(v) => setVisibility(v ?? 'shared')}
            data={[
              { value: 'shared', label: 'Shared (both members)' },
              { value: 'private', label: 'Private (only me)' },
            ]}
          />
          <TextInput label="Opening balance (€, optional)" value={opening} onChange={(e) => setOpening(e.currentTarget.value)} placeholder="0,00" />
          <Button onClick={() => void submit()} disabled={!name.trim()} data-testid="create-account-btn">
            Create account
          </Button>
        </Group>
      </Stack>
    </Card>
  );
}

// ------------------------------------------------------------ transactions

function TransactionsSection({ ctx }: { ctx: PanelCtx }) {
  const accLive = useLiveQuery((q) => q.from({ accounts: ctx.runtime.accounts }));
  const txnLive = useLiveQuery((q) => q.from({ transactions: ctx.runtime.transactions }));
  const catLive = useLiveQuery((q) => q.from({ categories: ctx.runtime.categories }));
  const payLive = useLiveQuery((q) => q.from({ payees: ctx.runtime.payees }));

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

  // Filters (presentation over the authorized working set).
  const [fAccount, setFAccount] = useState<string | null>(null);
  const [fCategory, setFCategory] = useState<string | null>(null);
  const [fType, setFType] = useState<string | null>(null);
  const [fFrom, setFFrom] = useState('');
  const [fTo, setFTo] = useState('');

  // Create form.
  const [accountId, setAccountId] = useState<string | null>(null);
  const [kind, setKind] = useState<string>('expense');
  const [amount, setAmount] = useState('');
  const [date, setDate] = useState(todayLocalDate);
  const [categoryId, setCategoryId] = useState<string | null>(null);
  const [payeeId, setPayeeId] = useState<string | null>(null);
  const [description, setDescription] = useState('');
  const idemKey = useRef(randomKey());

  // Edit form.
  const [editing, setEditing] = useState<FinanceTransaction | null>(null);
  const [editAmount, setEditAmount] = useState('');
  const [editKind, setEditKind] = useState<string>('expense');
  const [editDate, setEditDate] = useState('');
  const [editCategory, setEditCategory] = useState<string | null>(null);
  const [editPayee, setEditPayee] = useState<string | null>(null);
  const [editDesc, setEditDesc] = useState('');
  const [confirmVoid, setConfirmVoid] = useState<string | null>(null);

  const filtered = transactions.filter(
    (tx) =>
      (!fAccount || tx.accountId === fAccount) &&
      (!fCategory || tx.categoryId === fCategory) &&
      (!fType || tx.type === fType) &&
      (!fFrom || tx.transactionDate >= fFrom) &&
      (!fTo || tx.transactionDate <= fTo),
  );

  const categoryOptions = (forKind: string) =>
    categories
      .filter((c) => c.kind === 'both' || c.kind === forKind)
      .map((c) => ({ value: c.id, label: c.name }));

  const submitCreate = async () => {
    const acct = accountId ?? accounts[0]?.id;
    if (!acct) {
      ctx.fail('Create an account first.');
      return;
    }
    let magnitude: number;
    try {
      magnitude = parseAmountToMinor(amount);
    } catch (e) {
      ctx.fail(errText(e));
      return;
    }
    if (magnitude === 0) {
      ctx.fail('Amount must not be zero.');
      return;
    }
    const ok = await run(
      ctx,
      () =>
        createTransaction(
          {
            accountId: acct,
            type: kind as 'income' | 'expense',
            amountMinor: kind === 'expense' ? -Math.abs(magnitude) : Math.abs(magnitude),
            transactionDate: date,
            description: description.trim() || undefined,
            categoryId: categoryId ?? undefined,
            payeeId: payeeId ?? undefined,
          },
          idemKey.current,
        ),
      'Transaction saved.',
    );
    if (ok) {
      setAmount((cur) => (cur === amount ? '' : cur));
      setDescription((cur) => (cur === description ? '' : cur));
      idemKey.current = randomKey();
    }
  };

  const startEdit = (tx: FinanceTransaction) => {
    setEditing(tx);
    setEditAmount(String(Math.abs(tx.amountMinor) / 100));
    setEditKind(tx.amountMinor < 0 ? 'expense' : 'income');
    setEditDate(tx.transactionDate);
    setEditCategory(tx.categoryId ?? null);
    setEditPayee(tx.payeeId ?? null);
    setEditDesc(tx.description);
  };

  const submitEdit = async () => {
    if (!editing) return;
    let magnitude: number;
    try {
      magnitude = parseAmountToMinor(editAmount);
    } catch (e) {
      ctx.fail(errText(e));
      return;
    }
    const ok = await run(
      ctx,
      () =>
        updateTransaction(editing.id, {
          type: editKind,
          amountMinor: editKind === 'expense' ? -Math.abs(magnitude) : Math.abs(magnitude),
          transactionDate: editDate,
          description: editDesc.trim(),
          categoryId: editCategory,
          payeeId: editPayee,
          expectedRevision: editing.revision,
        }, randomKey()),
      'Transaction updated.',
    );
    if (ok) setEditing(null);
  };

  return (
    <Card withBorder padding="md">
      <Stack gap="sm">
        <Text fw={600}>Transactions</Text>

        <Group grow align="flex-end">
          <Select
            label="Account"
            value={accountId ?? accounts[0]?.id ?? null}
            onChange={setAccountId}
            data-testid="txn-account-select"
            data={accounts.map((a) => ({ value: a.id, label: `${a.name} (${a.visibility})` }))}
            placeholder="Choose account"
          />
          <SegmentedControl
            aria-label="Transaction kind"
            value={kind}
            onChange={setKind}
            data={[
              { value: 'expense', label: 'Expense' },
              { value: 'income', label: 'Income' },
            ]}
          />
          <TextInput label="Amount (€)" value={amount} onChange={(e) => setAmount(e.currentTarget.value)} placeholder="12,34" data-testid="txn-amount" />
          <TextInput type="date" label="Date" value={date} onChange={(e) => setDate(e.currentTarget.value)} />
          <Select
            label="Category (optional)"
            value={categoryId}
            onChange={setCategoryId}
            clearable
            data={categoryOptions(kind)}
            placeholder="None"
          />
          <Select
            label="Payee (optional)"
            value={payeeId}
            onChange={setPayeeId}
            clearable
            data={payees.map((p) => ({ value: p.id, label: p.scope === 'private' ? `${p.name} (private)` : p.name }))}
            placeholder="None"
          />
          <TextInput label="Description" value={description} onChange={(e) => setDescription(e.currentTarget.value)} />
          <Button onClick={() => void submitCreate()} data-testid="create-transaction-btn">
            Add transaction
          </Button>
        </Group>

        {editing && (
          <Card withBorder padding="sm" data-testid="txn-edit-form">
            <Stack gap="xs">
              <Text size="sm" fw={600}>
                Edit transaction · {editing.accountName} · revision {editing.revision}
              </Text>
              <Group grow>
                <SegmentedControl
                  value={editKind}
                  onChange={setEditKind}
                  data={[
                    { value: 'expense', label: 'Expense' },
                    { value: 'income', label: 'Income' },
                  ]}
                />
                <TextInput label="Amount (€)" value={editAmount} onChange={(e) => setEditAmount(e.currentTarget.value)} />
                <TextInput type="date" label="Date" value={editDate} onChange={(e) => setEditDate(e.currentTarget.value)} />
                <Select label="Category" value={editCategory} onChange={setEditCategory} clearable data={categoryOptions(editKind)} placeholder="None" />
                <Select label="Payee" value={editPayee} onChange={setEditPayee} clearable data={payees.map((p) => ({ value: p.id, label: p.name }))} placeholder="None" />
                <TextInput label="Description" value={editDesc} onChange={(e) => setEditDesc(e.currentTarget.value)} />
              </Group>
              <Group>
                <Button size="sm" onClick={() => void submitEdit()} data-testid="txn-edit-save">Save changes</Button>
                <Button size="sm" variant="subtle" onClick={() => setEditing(null)}>Cancel</Button>
              </Group>
            </Stack>
          </Card>
        )}

        <Group grow>
          <Select label="Filter account" value={fAccount} onChange={setFAccount} clearable data={accounts.map((a) => ({ value: a.id, label: a.name }))} placeholder="All accounts" />
          <Select label="Filter category" value={fCategory} onChange={setFCategory} clearable data={categories.map((c) => ({ value: c.id, label: c.name }))} placeholder="All categories" />
          <Select
            label="Filter type"
            value={fType}
            onChange={setFType}
            clearable
            data={[
              { value: 'income', label: 'Income' },
              { value: 'expense', label: 'Expense' },
              { value: 'transfer_leg', label: 'Transfers' },
            ]}
            placeholder="All types"
          />
          <TextInput type="date" label="From" value={fFrom} onChange={(e) => setFFrom(e.currentTarget.value)} />
          <TextInput type="date" label="To" value={fTo} onChange={(e) => setFTo(e.currentTarget.value)} />
        </Group>

        {filtered.length === 0 ? (
          <Text size="sm" c="dimmed" data-testid="transactions-empty">No transactions match.</Text>
        ) : (
          <Table>
            <Table.Thead>
              <Table.Tr>
                <Table.Th>Date</Table.Th>
                <Table.Th>Description</Table.Th>
                <Table.Th>Account</Table.Th>
                <Table.Th>Amount</Table.Th>
                <Table.Th />
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {filtered.map((tx) => (
                <Table.Tr key={tx.id} data-testid="txn-item">
                  <Table.Td>{tx.transactionDate}</Table.Td>
                  <Table.Td>
                    {tx.description || tx.payeeName || tx.categoryName || '—'}{' '}
                    {/* type=transfer_leg reaches this client only when
                        the caller sees both legs (ADR 0010): single-leg
                        rows arrive as plain income/expense with no
                        counterpart fields, so no badge is rendered. */}
                    {tx.type === 'transfer_leg' && (
                      <Badge size="xs" variant="light">
                        {tx.counterpartAccountName
                          ? `Transfer · ${tx.amountMinor < 0 ? 'to' : 'from'} ${tx.counterpartAccountName}`
                          : 'Transfer'}
                      </Badge>
                    )}
                    {tx.voidedAt && <Badge size="xs" color="gray">Voided</Badge>}
                  </Table.Td>
                  <Table.Td>{tx.accountName}</Table.Td>
                  <Table.Td c={tx.amountMinor < 0 ? 'red' : 'green'} fw={600}>
                    {formatMinor(tx.amountMinor, tx.currencyCode)}
                  </Table.Td>
                  <Table.Td>
                    <Group gap="xs" justify="flex-end">
                      {!tx.voidedAt && tx.type !== 'transfer_leg' && tx.type !== 'opening' && (
                        <Button size="compact-xs" variant="subtle" onClick={() => startEdit(tx)}>Edit</Button>
                      )}
                      {!tx.voidedAt && tx.type !== 'opening' && confirmVoid !== tx.id && (
                        <Button size="compact-xs" variant="subtle" color="red" onClick={() => setConfirmVoid(tx.id)}>Void</Button>
                      )}
                      {confirmVoid === tx.id && (
                        <>
                          <Button
                            size="compact-xs"
                            color="red"
                            onClick={() =>
                              void run(ctx, () => voidTransaction(tx.id, tx.revision, randomKey()), 'Transaction voided.').then(
                                (ok) => ok && setConfirmVoid(null),
                              )
                            }
                          >
                            Confirm void
                          </Button>
                          <Button size="compact-xs" variant="subtle" onClick={() => setConfirmVoid(null)}>Keep</Button>
                        </>
                      )}
                    </Group>
                  </Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        )}
        <Text size="xs" c="dimmed">Showing the latest {FINANCE_TXN_WORKING_SET} movements you can see.</Text>
      </Stack>
    </Card>
  );
}

// --------------------------------------------------------------- transfers

function TransferSection({ ctx }: { ctx: PanelCtx }) {
  const accLive = useLiveQuery((q) => q.from({ accounts: ctx.runtime.accounts }));
  const accounts = [...accLive.data]
    .filter((a) => !a.archivedAt)
    .sort((a, b) => {
      if (a.visibility !== b.visibility) return a.visibility === 'shared' ? -1 : 1;
      return a.name.localeCompare(b.name);
    });
  const [fromId, setFromId] = useState<string | null>(null);
  const [toId, setToId] = useState<string | null>(null);
  const [amount, setAmount] = useState('');
  const [date, setDate] = useState(todayLocalDate);
  const [description, setDescription] = useState('');
  const idemKey = useRef(randomKey());

  const submit = async () => {
    const from = fromId ?? accounts[0]?.id;
    const to = toId ?? accounts[1]?.id;
    if (!from || !to) {
      ctx.fail('Choose source and destination accounts.');
      return;
    }
    if (from === to) {
      ctx.fail('Source and destination must be different accounts.');
      return;
    }
    let magnitude: number;
    try {
      magnitude = parseAmountToMinor(amount);
    } catch (e) {
      ctx.fail(errText(e));
      return;
    }
    if (magnitude <= 0) {
      ctx.fail('Transfer amount must be positive.');
      return;
    }
    const ok = await run(
      ctx,
      () =>
        createTransfer(
          { fromAccountId: from, toAccountId: to, amountMinor: magnitude, transactionDate: date, description: description.trim() || undefined },
          idemKey.current,
        ),
      'Transfer recorded.',
    );
    if (ok) {
      setAmount((cur) => (cur === amount ? '' : cur));
      setDescription((cur) => (cur === description ? '' : cur));
      idemKey.current = randomKey();
    }
  };

  const options = accounts.map((a) => ({ value: a.id, label: `${a.name} (${a.visibility})` }));
  return (
    <Card withBorder padding="md">
      <Stack gap="sm">
        <Text fw={600}>Transfer between accounts</Text>
        <Alert color="yellow">
          If a shared account is involved, the other household member will see that
          shared-account movement (amount and date) but not a private destination or
          source. Avoid identifying details in the description.
        </Alert>
        <Group grow align="flex-end">
          <Select label="From" value={fromId ?? accounts[0]?.id ?? null} onChange={setFromId} data-testid="transfer-from" data={options} placeholder="Source" />
          <Select label="To" value={toId ?? accounts[1]?.id ?? null} onChange={setToId} data-testid="transfer-to" data={options} placeholder="Destination" />
          <TextInput label="Amount (€)" value={amount} onChange={(e) => setAmount(e.currentTarget.value)} data-testid="transfer-amount" />
          <TextInput type="date" label="Date" value={date} onChange={(e) => setDate(e.currentTarget.value)} />
          <TextInput label="Description (optional)" value={description} onChange={(e) => setDescription(e.currentTarget.value)} />
          <Button onClick={() => void submit()} data-testid="create-transfer-btn">Record transfer</Button>
        </Group>
      </Stack>
    </Card>
  );
}

// ---------------------------------------------------------------- taxonomy

function TaxonomySection({ ctx }: { ctx: PanelCtx }) {
  const catLive = useLiveQuery((q) => q.from({ categories: ctx.runtime.categories }));
  const payLive = useLiveQuery((q) => q.from({ payees: ctx.runtime.payees }));
  const categories = [...catLive.data];
  const payees = [...payLive.data];

  const [catName, setCatName] = useState('');
  const [catKind, setCatKind] = useState<string>('expense');
  const [payeeName, setPayeeName] = useState('');
  const [payeeScope, setPayeeScope] = useState<string>('shared');

  return (
    <SimpleGrid cols={2}>
      <Card withBorder padding="md">
        <Stack gap="xs">
          <Text fw={600}>Categories</Text>
          {categories.map((c) => (
            <Group key={c.id} justify="space-between">
              <Group gap="xs">
                <Text size="sm">{c.name}</Text>
                <Badge size="xs" variant="light">{c.kind}</Badge>
                {c.archivedAt && <Badge size="xs" color="gray">Archived</Badge>}
              </Group>
              {!c.archivedAt && (
                <Button
                  size="compact-xs"
                  variant="subtle"
                  onClick={() => void run(ctx, () => updateCategory(c.id, { archive: true, expectedRevision: c.revision }), 'Category archived.')}
                >
                  Archive
                </Button>
              )}
            </Group>
          ))}
          <TextInput label="New category" value={catName} onChange={(e) => setCatName(e.currentTarget.value)} />
          <Select
            label="Kind"
            value={catKind}
            onChange={(v) => setCatKind(v ?? 'expense')}
            data={[
              { value: 'expense', label: 'Expense' },
              { value: 'income', label: 'Income' },
              { value: 'both', label: 'Both' },
            ]}
          />
          <Button
            disabled={!catName.trim()}
            onClick={() =>
              void run(ctx, () => createCategory({ name: catName.trim(), kind: catKind as FinanceCategory['kind'] }), 'Category created.').then(
                (ok) => ok && setCatName(''),
              )
            }
          >
            Add category
          </Button>
        </Stack>
      </Card>

      <Card withBorder padding="md">
        <Stack gap="xs">
          <Text fw={600}>Payees</Text>
          {payees.map((p) => (
            <Group key={p.id} justify="space-between">
              <Group gap="xs">
                <Text size="sm">{p.name}</Text>
                <Badge size="xs" color={p.scope === 'shared' ? 'blue' : 'grape'}>{p.scope}</Badge>
                {p.archivedAt && <Badge size="xs" color="gray">Archived</Badge>}
              </Group>
              {!p.archivedAt && (
                <Button
                  size="compact-xs"
                  variant="subtle"
                  onClick={() => void run(ctx, () => updatePayee(p.id, { archive: true, expectedRevision: p.revision }), 'Payee archived.')}
                >
                  Archive
                </Button>
              )}
            </Group>
          ))}
          <TextInput label="New payee" value={payeeName} onChange={(e) => setPayeeName(e.currentTarget.value)} />
          <Select
            label="Visibility"
            value={payeeScope}
            onChange={(v) => setPayeeScope(v ?? 'shared')}
            data={[
              { value: 'shared', label: 'Shared' },
              { value: 'private', label: 'Private (only me)' },
            ]}
          />
          <Button
            disabled={!payeeName.trim()}
            onClick={() =>
              void run(
                ctx,
                () => createPayee({ name: payeeName.trim(), scope: payeeScope as 'shared' | 'private' }),
                'Payee created.',
              ).then((ok) => ok && setPayeeName(''))
            }
          >
            Add payee
          </Button>
        </Stack>
      </Card>
    </SimpleGrid>
  );
}

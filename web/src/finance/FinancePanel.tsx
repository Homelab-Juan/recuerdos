/**
 * Finance panel (M7): accounts, transactions, transfers, taxonomy and
 * scoped summaries. Reads come from principal-scoped TanStack DB
 * collections (server-authorized projections only); writes are
 * ONLINE-ONLY direct API calls in this milestone — the UI says so and
 * only shows success after the server confirms. The server remains
 * authoritative for every authorization decision.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  Badge,
  Button,
  Card,
  Group,
  Select,
  SimpleGrid,
  Stack,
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
  deleteCategory,
  updateAccount,
  updateCategory,
  updatePayee,
  type FinanceAccount,
  type FinanceCategory,
} from './api';
import { formatMinor, parseAmountToMinor } from './money';
import { useFinanceContext } from './FinanceProvider';
import {
  ConflictCard,
  errText,
  randomKey,
  run,
  usePanelActions,
  type PanelCtx,
} from './panelActions';

export default function FinancePanel(props: {
  scope: PrincipalScope;
  onSessionExpired: (reason: string) => void;
}) {
  // Runtime lifecycle lives in FinanceProvider (task 03); this panel
  // is a consumer. Summary moved to FinanceSummaryPage (task 11);
  // messages state stays panel-local until tasks 12–14.
  const { runtime, initError, diag, pendingOps, failures } = useFinanceContext();
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Summary state moved to FinanceSummaryPage (task 11).

  // Unconditional bounded-working-set refetch on reconnect/foreground
  // (ADR 0011 D9; executor delivery plus this refetch converge tabs).
  useEffect(() => {
    if (!runtime) return;
    const refetch = () => {
      void runtime.refetchAll().catch(() => undefined);
    };
    const onVisible = () => {
      if (document.visibilityState === 'visible') refetch();
    };
    window.addEventListener('online', refetch);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.removeEventListener('online', refetch);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [runtime]);

  const pendingRecordIds = useMemo(
    () => new Set(pendingOps.flatMap((o) => o.recordIds)),
    [pendingOps],
  );
  const ctx = usePanelActions(
    runtime,
    props.scope.userId,
    pendingRecordIds,
    diag,
    props.onSessionExpired,
    setNotice,
    setError,
  );
  const refreshAll = useCallback(async () => {
    await runtime?.refetchAll();
  }, [runtime]);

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

  const queueBlockReason = panelCtx.runtime.queueUnavailableReason();
  return (
    <Stack gap="md" data-testid="finance-panel">
      {queueBlockReason && (
        <Alert color="yellow" data-testid="finance-storage-warning">
          {queueBlockReason}
        </Alert>
      )}
      {failures.map((f) => (
        <ConflictCard key={f.id} ctx={panelCtx} failure={f} />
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

      <AccountsSection ctx={panelCtx} />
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

  const [submitBusy, setSubmitBusy] = useState(false);
  const submit = async () => {
    if (submitBusy) return;
    let openingMinor = 0;
    try {
      openingMinor = opening.trim() === '' ? 0 : parseAmountToMinor(opening);
    } catch (e) {
      ctx.fail(errText(e));
      return;
    }
    const submittedName = name.trim();
    const submittedOpening = opening;
    // Capture-and-rotate the idempotency key synchronously: rotating
    // only after run() returns races the success notice (a fast
    // second submit would reuse the key with a different payload).
    // The button is disabled while busy (double-click protection).
    const key = idemKey.current;
    idemKey.current = randomKey();
    setSubmitBusy(true);
    try {
      const ok = await run(
        ctx,
        () =>
          createAccount(
            { name: submittedName, type: type as FinanceAccount['type'], visibility: visibility as FinanceAccount['visibility'], openingBalanceMinor: openingMinor },
            key,
          ),
        'Account created.',
      );
      if (ok) {
        // Clear only fields the user has not edited since submitting.
        setName((cur) => (cur.trim() === submittedName ? '' : cur));
        setOpening((cur) => (cur === submittedOpening ? '' : cur));
      }
    } finally {
      setSubmitBusy(false);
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
                        style={{ flex: 1, minWidth: 140 }}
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
        <SimpleGrid cols={{ base: 1, sm: 2, lg: 4 }}>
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
        </SimpleGrid>
        <Group grow>
          <Button onClick={() => void submit()} disabled={!name.trim() || submitBusy} loading={submitBusy} data-testid="create-account-btn">
            Create account
          </Button>
        </Group>
      </Stack>
    </Card>
  );
}

// ------------------------------------------------------------ transactions

// Transactions + transfer forms moved to FinanceTransactionsPage/AddTransactionSheet (task 12).

// ---------------------------------------------------------------- taxonomy

function TaxonomySection({ ctx }: { ctx: PanelCtx }) {
  const catLive = useLiveQuery((q) => q.from({ categories: ctx.runtime.categories }));
  const payLive = useLiveQuery((q) => q.from({ payees: ctx.runtime.payees }));
  const categories = [...catLive.data];
  const payees = [...payLive.data];

  const [catName, setCatName] = useState('');
  const [catKind, setCatKind] = useState<string>('expense');
  const [editingCatId, setEditingCatId] = useState<string | null>(null);
  const [editCatName, setEditCatName] = useState('');
  const [editCatKind, setEditCatKind] = useState<string>('expense');
  const [payeeName, setPayeeName] = useState('');
  const [payeeScope, setPayeeScope] = useState<string>('shared');

  const kindOptions = [
    { value: 'expense', label: 'Expense' },
    { value: 'income', label: 'Income' },
    { value: 'both', label: 'Both' },
  ];

  return (
    <SimpleGrid cols={{ base: 1, sm: 2 }}>
      <Card withBorder padding="md">
        <Stack gap="xs">
          <Text fw={600}>Categories</Text>
          {categories.map((c) =>
            editingCatId === c.id ? (
              <Stack key={c.id} gap="xs" data-testid="category-item">
                <TextInput
                  size="xs"
                  value={editCatName}
                  onChange={(e) => setEditCatName(e.currentTarget.value)}
                  aria-label="Category name"
                  data-testid="edit-category-name"
                />
                <Select
                  size="xs"
                  value={editCatKind}
                  onChange={(v) => setEditCatKind(v ?? 'expense')}
                  data={kindOptions}
                  aria-label="Category kind"
                  data-testid="edit-category-kind"
                />
                <Group gap="xs">
                  <Button
                    size="compact-sm"
                    disabled={!editCatName.trim()}
                    onClick={() =>
                      void run(
                        ctx,
                        () =>
                          updateCategory(c.id, {
                            name: editCatName.trim(),
                            kind: editCatKind as FinanceCategory['kind'],
                            expectedRevision: c.revision,
                          }),
                        'Category updated.',
                      ).then((ok) => ok && setEditingCatId(null))
                    }
                  >
                    Save
                  </Button>
                  <Button size="compact-sm" variant="subtle" onClick={() => setEditingCatId(null)}>
                    Cancel
                  </Button>
                </Group>
              </Stack>
            ) : (
              <Group key={c.id} justify="space-between" data-testid="category-item">
                <Group gap="xs">
                  <Text size="sm">{c.name}</Text>
                  <Badge size="xs" variant="light">{c.kind}</Badge>
                  {c.archivedAt && <Badge size="xs" color="gray">Archived</Badge>}
                </Group>
                <Group gap="xs">
                  <Button
                    size="compact-xs"
                    variant="subtle"
                    onClick={() => {
                      setEditingCatId(c.id);
                      setEditCatName(c.name);
                      setEditCatKind(c.kind);
                    }}
                  >
                    Edit
                  </Button>
                  {c.archivedAt ? (
                    <>
                      <Button
                        size="compact-xs"
                        variant="subtle"
                        onClick={() => void run(ctx, () => updateCategory(c.id, { archive: false, expectedRevision: c.revision }), 'Category unarchived.')}
                      >
                        Unarchive
                      </Button>
                      <Button
                        size="compact-xs"
                        variant="subtle"
                        color="red"
                        data-testid="delete-category-btn"
                        onClick={() => void run(ctx, () => deleteCategory(c.id, c.revision), 'Category deleted.')}
                      >
                        Delete
                      </Button>
                    </>
                  ) : (
                    <Button
                      size="compact-xs"
                      variant="subtle"
                      onClick={() => void run(ctx, () => updateCategory(c.id, { archive: true, expectedRevision: c.revision }), 'Category archived.')}
                    >
                      Archive
                    </Button>
                  )}
                </Group>
              </Group>
            ),
          )}
          <TextInput label="New category" value={catName} onChange={(e) => setCatName(e.currentTarget.value)} />
          <Select
            label="Kind"
            value={catKind}
            onChange={(v) => setCatKind(v ?? 'expense')}
            data={kindOptions}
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
          <Text fw={600}>Stores</Text>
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
                  onClick={() => void run(ctx, () => updatePayee(p.id, { archive: true, expectedRevision: p.revision }), 'Store archived.')}
                >
                  Archive
                </Button>
              )}
            </Group>
          ))}
          <TextInput label="New store" value={payeeName} onChange={(e) => setPayeeName(e.currentTarget.value)} />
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
                'Store created.',
              ).then((ok) => ok && setPayeeName(''))
            }
          >
            Add store
          </Button>
        </Stack>
      </Card>
    </SimpleGrid>
  );
}

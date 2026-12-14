/**
 * Finance Settings page (redesign task 14): taxonomy moved verbatim
 * from the legacy panel — categories (create, edit name/kind,
 * archive/unarchive, delete-archived-unused) and stores (create,
 * archive), with every testid and message unchanged. Groups have
 * no UI today (API only) and none is invented here. Administration
 * is online-only (FINDINGS §11): offline, the whole section is
 * fieldset-disabled with an inline explanation; nothing queues.
 */
import { useMemo, useState } from 'react';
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
  Title,
} from '@mantine/core';
import { useLiveQuery } from '@tanstack/react-db';
import type { PrincipalScope } from '../../auth/scoped';
import { t } from '../../copy/en';
import {
  createCategory,
  createPayee,
  deleteCategory,
  updateCategory,
  updatePayee,
  type FinanceCategory,
} from '../api';
import type { FinanceRuntime } from '../store';
import { useFinanceContext } from '../FinanceProvider';
import { ConflictCard, run, usePanelActions, type PanelCtx } from '../panelActions';

export function FinanceSettingsPage({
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
    <SettingsContent runtime={runtime} scope={scope} onSessionExpired={onSessionExpired} />
  );
}

function SettingsContent({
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

  if (!ctx) return null;

  return (
    <Stack gap="md" data-testid="finance-panel">
      {runtime.queueUnavailableReason() && (
        <Alert color="yellow" data-testid="finance-storage-warning">
          {runtime.queueUnavailableReason()}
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
      <Title order={1}>{t('nav.financeSettings')}</Title>
      {!online && (
        <Alert color="yellow" data-testid="finance-settings-offline-hint">
          {t('finance.onlineOnlyHint')}
        </Alert>
      )}
      <fieldset
        disabled={!online}
        style={{ border: 'none', padding: 0, margin: 0, minWidth: 0 }}
      >
        <TaxonomySection ctx={ctx} />
      </fieldset>
    </Stack>
  );
}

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

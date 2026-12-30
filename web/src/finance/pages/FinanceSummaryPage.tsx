import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  Alert,
  Badge,
  Button,
  Card,
  Group,
  SegmentedControl,
  SimpleGrid,
  Stack,
  Text,
  TextInput,
  Title,
} from '@mantine/core';
import { Plus } from '@phosphor-icons/react';
import { useLiveQuery } from '@tanstack/react-db';
import type { PrincipalScope } from '../../auth/scoped';
import { scopedNamespace } from '../../auth/scoped';
import { t } from '../../copy/en';
import { AppLink } from '../../shell/router';
import { getForecast, getSummary, FinanceApiError, type FinanceForecast, type FinanceSummary } from '../api';
import { formatMinor, todayLocalDate } from '../money';
import { useFinanceContext } from '../FinanceProvider';
import { usePrimaryAction, type PrimaryActionDef } from '../../shell/PrimaryAction';
import { usePanelActions } from '../panelActions';
import { AddTransactionSheet } from '../AddTransactionSheet';
import { AccountSheet } from '../AccountSheet';
import type { FinanceRuntime } from '../store';

/**
 * Finance Summary page (redesign task 11; extraction of the former
 * panel Overview card). Reads the provider runtime (task 03) and
 * the server summary endpoint; period presets drive the same
 * from/to fetch as before, with the localStorage last-good cache
 * and stale labelling preserved (A6). Balance copy keeps the
 * "Shared" / "Your private accounts" semantics (A7): private means
 * private to the viewer, rendered exactly as the API returns it.
 * Add transaction opens the Add sheet (task 12); New account opens
 * the account sheet (task 13).
 */

type Preset = 'month' | '30d' | 'custom';

function isoLocal(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function monthStartIso(): string {
  const now = new Date();
  return isoLocal(new Date(now.getFullYear(), now.getMonth(), 1));
}

function daysAgoIso(days: number): string {
  const now = new Date();
  return isoLocal(new Date(now.getFullYear(), now.getMonth(), now.getDate() - days));
}

function longDate(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number);
  if (!y || !m || !d) return iso;
  return new Intl.DateTimeFormat(undefined, {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).format(new Date(y, m - 1, d));
}

function StatCard({
  label,
  children,
  subline,
}: {
  label: string;
  children: ReactNode;
  subline?: ReactNode;
}) {
  return (
    <Card withBorder padding="lg" radius="lg">
      <Stack gap={4}>
        <Text size="sm" c="dimmed">
          {label}
        </Text>
        {children}
        {subline}
      </Stack>
    </Card>
  );
}

export function FinanceSummaryPage({
  scope,
  onSessionExpired,
}: {
  scope: PrincipalScope;
  onSessionExpired: (reason: string) => void;
}) {
  const { runtime, initError, diag, pendingOps } = useFinanceContext();
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [accountSheetOpen, setAccountSheetOpen] = useState(false);
  const pendingRecordIds = useMemo(
    () => new Set(pendingOps.flatMap((o) => o.recordIds)),
    [pendingOps],
  );
  const panelCtx = usePanelActions(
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
      onPress: () => setSheetOpen(true),
    }),
    [],
  );
  usePrimaryAction(fabAction);
  const [preset, setPreset] = useState<Preset>('month');
  const [from, setFrom] = useState(monthStartIso);
  const [to, setTo] = useState(todayLocalDate);
  const [summary, setSummary] = useState<FinanceSummary | null>(null);
  const [summaryMeta, setSummaryMeta] = useState<{
    from: string;
    to: string;
    syncedAt: string;
    stale: boolean;
  } | null>(null);
  const [summaryUnavailable, setSummaryUnavailable] = useState(false);

  const summaryCacheKey = `recuerdos-summary-${scopedNamespace(scope)}`;
  const loadSummary = useCallback(async () => {
    try {
      const fresh = await getSummary(from || undefined, to || undefined);
      setSummary(fresh);
      setSummaryUnavailable(false);
      const meta = { from, to, syncedAt: new Date().toISOString(), stale: false };
      setSummaryMeta(meta);
      try {
        localStorage.setItem(summaryCacheKey, JSON.stringify({ summary: fresh, ...meta }));
      } catch {
        /* cache is best-effort */
      }
    } catch (e) {
      if (e instanceof FinanceApiError && e.status === 401) {
        onSessionExpired('Your session has expired. Please log in again.');
        return;
      }
      // Offline: fall back to the last successful server summary for
      // this exact period, labelled stale — never subset aggregates.
      try {
        const raw = localStorage.getItem(summaryCacheKey);
        if (raw) {
          const cached = JSON.parse(raw) as {
            summary: FinanceSummary;
            from: string;
            to: string;
            syncedAt: string;
          };
          if (cached.from === from && cached.to === to) {
            setSummary(cached.summary);
            setSummaryMeta({ from: cached.from, to: cached.to, syncedAt: cached.syncedAt, stale: true });
            setSummaryUnavailable(false);
            return;
          }
        }
      } catch {
        /* ignore corrupt cache */
      }
      setSummaryUnavailable(true);
    }
  }, [from, to, summaryCacheKey, onSessionExpired]);

  useEffect(() => {
    if (runtime) void loadSummary();
  }, [runtime, loadSummary]);

  // Reconnect/foreground refetch (moved with the summary; the legacy
  // panel keeps its own collection refetch for the other routes).
  useEffect(() => {
    if (!runtime) return;
    const refetch = () => {
      void runtime.refetchAll().catch(() => undefined);
      void loadSummary();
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
  }, [runtime, loadSummary]);

  const accountsCardBody = runtime ? (
    <SummaryAccounts runtime={runtime} />
  ) : (
    <Text size="sm" c="dimmed" data-testid="summary-accounts-empty">
      {t('finance.noAccounts')}
    </Text>
  );

  const applyPreset = (value: string) => {
    const next = value as Preset;
    setPreset(next);
    if (next === 'month') {
      setFrom(monthStartIso());
      setTo(todayLocalDate());
    } else if (next === '30d') {
      setFrom(daysAgoIso(29));
      setTo(todayLocalDate());
    }
  };

  if (initError) {
    return (
      <Alert color="red" data-testid="finance-init-error">
        {initError}
      </Alert>
    );
  }

  const currency = summary?.currencyCode ?? 'EUR';

  return (
    <Stack gap="lg" data-testid="finance-panel">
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
        <Stack gap={0}>
          <Title order={1}>{t('nav.summary')}</Title>
          <Text size="sm" c="dimmed">
            {t('finance.periodRange', { from: longDate(from), to: longDate(to) })}
          </Text>
        </Stack>
        <Group gap="sm" wrap="wrap">
          <SegmentedControl
            aria-label={t('finance.periodFrom')}
            data-testid="summary-period-preset"
            value={preset}
            onChange={applyPreset}
            data={[
              { value: 'month', label: t('finance.periodThisMonth') },
              { value: '30d', label: t('finance.periodLast30') },
              { value: 'custom', label: t('finance.periodCustom') },
            ]}
          />
          <Button
            visibleFrom="sm"
            leftSection={<Plus size={18} aria-hidden="true" />}
            data-testid="summary-add-transaction-btn"
            disabled={!panelCtx}
            onClick={() => setSheetOpen(true)}
            style={{ backgroundColor: 'var(--rz-accent)', color: 'var(--rz-accent-fg)' }}
          >
            {t('action.addTransaction')}
          </Button>
        </Group>
      </Group>

      {preset === 'custom' && (
        <Group grow>
          <TextInput
            type="date"
            label={t('finance.periodFrom')}
            value={from}
            onChange={(e) => setFrom(e.currentTarget.value)}
          />
          <TextInput
            type="date"
            label={t('finance.periodTo')}
            value={to}
            onChange={(e) => setTo(e.currentTarget.value)}
          />
        </Group>
      )}

      {summary ? (
        <SimpleGrid cols={{ base: 1, sm: 2, lg: 4 }} spacing="md">
          <StatCard
            label={t('finance.totalBalance')}
            subline={
              <Text size="xs" c="dimmed">
                <span data-testid="summary-shared">
                  {t('finance.sharedBalance')} {formatMinor(summary.sharedBalanceMinor, currency)}
                </span>
                {' · '}
                <span data-testid="summary-private">
                  {t('finance.privateBalance')} {formatMinor(summary.privateBalanceMinor, currency)}
                </span>
              </Text>
            }
          >
            <Text fw={700} size="xl" data-testid="summary-total">
              {formatMinor(summary.totalBalanceMinor, currency)}
            </Text>
          </StatCard>
          <StatCard label={t('finance.income')} subline={<Text size="xs" c="dimmed">{t('finance.thisPeriod')}</Text>}>
            <Text fw={700} size="xl" data-testid="summary-income">
              {formatMinor(summary.incomeMinor, currency)}
            </Text>
          </StatCard>
          <StatCard label={t('finance.expenses')} subline={<Text size="xs" c="dimmed">{t('finance.thisPeriod')}</Text>}>
            <Text fw={700} size="xl" data-testid="summary-expenses">
              {formatMinor(-summary.expenseMinor, currency)}
            </Text>
          </StatCard>
          <StatCard label={t('finance.net')} subline={<Text size="xs" c="dimmed">{t('finance.netSubline')}</Text>}>
            <Text fw={700} size="xl" data-testid="summary-net">
              {formatMinor(summary.netMinor, currency)}
            </Text>
          </StatCard>
        </SimpleGrid>
      ) : summaryUnavailable ? (
        <Text size="sm" c="dimmed" data-testid="summary-unavailable">
          {t('finance.totalsUnavailable')}
        </Text>
      ) : (
        <Text size="sm" c="dimmed">
          {t('finance.totalsLoading')}
        </Text>
      )}

      <AvailableToSpendCard />

      <SimpleGrid cols={{ base: 1, lg: 2 }} spacing="md">
        <Card withBorder padding="lg" radius="lg">
          <Stack gap="sm">
            <Group justify="space-between">
              <Title order={2}>{t('nav.accounts')}</Title>
              <AppLink to="/finance/accounts" style={{ color: 'var(--rz-accent)', fontSize: 13, fontWeight: 500 }}>
                {t('finance.manage')}
              </AppLink>
            </Group>
            {accountsCardBody}
            <Button
              variant="outline"
              data-testid="summary-new-account-btn"
              disabled={!panelCtx}
              onClick={() => setAccountSheetOpen(true)}
              style={{ borderStyle: 'dashed', color: 'var(--rz-text-soft)' }}
            >
              {t('finance.newAccount')}
            </Button>
          </Stack>
        </Card>

        <Card withBorder padding="lg" radius="lg">
          <Stack gap="sm">
            <Group justify="space-between">
              <Title order={2}>{t('finance.recentTransactions')}</Title>
              <AppLink
                to="/finance/transactions"
                style={{ color: 'var(--rz-accent)', fontSize: 13, fontWeight: 500 }}
              >
                {t('finance.viewAll')}
              </AppLink>
            </Group>
            {summary && summary.recentTransactions.length > 0 ? (
              summary.recentTransactions.slice(0, 5).map((tx) => (
                <Group key={tx.id} justify="space-between" wrap="nowrap" data-testid="summary-recent-item">
                  <Stack gap={0} style={{ minWidth: 0 }}>
                    <Text size="sm" fw={500} truncate>
                      {tx.payeeName || tx.description || '—'}
                    </Text>
                    <Text size="xs" c="dimmed">
                      {tx.transactionDate}
                      {tx.categoryName ? ` · ${tx.categoryName}` : ''}
                      {` · ${tx.accountName}`}
                    </Text>
                  </Stack>
                  <Text fw={600} style={{ whiteSpace: 'nowrap' }}>
                    {formatMinor(tx.amountMinor, tx.currencyCode)}
                  </Text>
                </Group>
              ))
            ) : (
              <Stack align="center" gap="xs" py="md">
                <Text fw={500}>{t('finance.noTransactionsPeriod')}</Text>
                <Text size="sm" c="dimmed" ta="center">
                  {t('finance.noTransactionsHint')}
                </Text>
                <Button variant="light" disabled={!panelCtx} onClick={() => setSheetOpen(true)}>
                  {t('action.addTransaction')}
                </Button>
              </Stack>
            )}
          </Stack>
        </Card>
      </SimpleGrid>

      {summary && summary.byCategory.length > 0 && (
        <Stack gap={2}>
          <Text size="sm" fw={600}>
            {t('finance.byCategory')}
          </Text>
          {summary.byCategory.map((ct) => (
            <Text size="sm" key={ct.categoryId || ct.categoryName}>
              {ct.categoryName || t('finance.uncategorised')}:{' '}
              {ct.incomeMinor > 0 && <>+{formatMinor(ct.incomeMinor, currency)} </>}
              {ct.expenseMinor > 0 && <>{formatMinor(-ct.expenseMinor, currency)}</>}
            </Text>
          ))}
        </Stack>
      )}

      {summary && summaryMeta && (
        <Group gap="xs" align="center">
          <Text size="xs" c="dimmed" data-testid="summary-meta">
            {t('finance.totalsFor', {
              from: longDate(summaryMeta.from),
              to: longDate(summaryMeta.to),
              when: new Date(summaryMeta.syncedAt).toLocaleString(),
            })}
            {summaryMeta.stale ? t('finance.totalsStale') : ''}.
            {pendingOps.length > 0 ? t('finance.totalsQueued') : ''}
          </Text>
          {summaryMeta.stale && (
            <Badge
              size="sm"
              data-testid="summary-stale-badge"
              style={{ backgroundColor: 'var(--rz-surface-2)', color: 'var(--rz-text-soft)' }}
            >
              {t('finance.totalsStale').trim()}
            </Badge>
          )}
        </Group>
      )}
      {panelCtx && (
        <AddTransactionSheet
          ctx={panelCtx}
          opened={sheetOpen}
          editing={null}
          onClose={() => setSheetOpen(false)}
        />
      )}
      {panelCtx && (
        <AccountSheet
          ctx={panelCtx}
          opened={accountSheetOpen}
          account={null}
          online={diag?.online ?? true}
          onClose={() => setAccountSheetOpen(false)}
        />
      )}
    </Stack>
  );
}

/**
 * Available-to-spend headline (M12): the server-authoritative
 * forecast for the rest of the current month — current cash minus
 * remaining commitments (recurring, installments and credit
 * statements). An incomplete projection (unknown amounts,
 * unassigned or invisible funding) is labelled, never presented
 * as a clean safe-to-spend figure.
 */
function AvailableToSpendCard() {
  const [forecast, setForecast] = useState<FinanceForecast | null>(null);
  useEffect(() => {
    let cancelled = false;
    getForecast()
      .then((f) => { if (!cancelled) setForecast(f); })
      .catch(() => { /* offline: card shows the unavailable line below */ });
    return () => { cancelled = true; };
  }, []);
  const currency = forecast?.currencyCode ?? 'EUR';
  return (
    <Card withBorder padding="lg" radius="lg" data-testid="summary-available-card">
      <Stack gap={4}>
        <Group justify="space-between">
          <Text size="sm" c="dimmed">{t('finance.availableToSpend')}</Text>
          <AppLink to="/finance/commitments" style={{ color: 'var(--rz-accent)', fontSize: 13, fontWeight: 500 }}>
            {t('finance.upcomingPayments')}
          </AppLink>
        </Group>
        {forecast ? (
          <>
            <Text fw={800} size="2xl" data-testid="summary-available">
              {formatMinor(forecast.availableMinor, currency)}
            </Text>
            <Text size="sm" c="dimmed">
              {t('finance.currentCash')} {formatMinor(forecast.cashMinor, currency)}
              {' · '}
              {t('finance.remainingCommitments')} {formatMinor(-forecast.obligationsMinor, currency)}
            </Text>
            {!forecast.complete && (
              <Text size="sm" c="orange" data-testid="summary-available-incomplete">
                {t('finance.safeToSpendIncomplete')}
              </Text>
            )}
          </>
        ) : (
          <Text size="sm" c="dimmed" data-testid="summary-available-unavailable">
            {t('finance.forecastUnavailable')}
          </Text>
        )}
      </Stack>
    </Card>
  );
}

function SummaryAccounts({ runtime }: { runtime: FinanceRuntime }) {
  const { data } = useLiveQuery((q) => q.from({ accounts: runtime.accounts }));
  const accounts = [...data].sort((a, b) => {
    if (a.visibility !== b.visibility) return a.visibility === 'shared' ? -1 : 1;
    return a.name.localeCompare(b.name);
  });
  if (accounts.length === 0) {
    return (
      <Text size="sm" c="dimmed" data-testid="summary-accounts-empty">
        {t('finance.noAccounts')}
      </Text>
    );
  }
  return (
    <>
      {accounts.map((ac) => (
        <Group
          key={ac.id}
          justify="space-between"
          wrap="nowrap"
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
                {ac.type}
              </Badge>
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
          <Text fw={600}>{formatMinor(ac.balanceMinor, ac.currencyCode)}</Text>
        </Group>
      ))}
    </>
  );
}

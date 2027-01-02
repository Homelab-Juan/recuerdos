import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Alert,
  Badge,
  Button,
  Group,
  SegmentedControl,
  TextInput,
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
    <p className="rz-panel-sub" data-testid="summary-accounts-empty">
      {t('finance.noAccounts')}
    </p>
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
  const categoryMax = summary
    ? Math.max(...summary.byCategory.map((ct) => ct.incomeMinor + ct.expenseMinor), 1)
    : 1;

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
          <h1 className="rz-page-title">{t('nav.summary')}</h1>
          <p className="rz-page-sub">
            {t('finance.periodRange', { from: longDate(from), to: longDate(to) })}
          </p>
        </div>
        <div className="rz-actions">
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
          >
            {t('action.addTransaction')}
          </Button>
        </div>
      </div>

      {preset === 'custom' && (
        <div className="rz-toolbar">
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
        </div>
      )}

      {summary ? (
        <>
          <section className="rz-hero" aria-label={t('finance.totalBalance')}>
            <span className="rz-hero-label">{t('finance.totalBalance')}</span>
            <span className="rz-hero-value" data-testid="summary-total">
              {formatMinor(summary.totalBalanceMinor, currency)}
            </span>
            <div className="rz-hero-meta">
              <span data-testid="summary-shared">
                {t('finance.sharedBalance')}{' '}
                <strong>{formatMinor(summary.sharedBalanceMinor, currency)}</strong>
              </span>
              <span data-testid="summary-private">
                {t('finance.privateBalance')}{' '}
                <strong>{formatMinor(summary.privateBalanceMinor, currency)}</strong>
              </span>
            </div>
          </section>

          <div className="rz-stats rz-stats-3">
            <div className="rz-stat">
              <span className="rz-stat-label">{t('finance.income')}</span>
              <span className="rz-stat-value" data-testid="summary-income">
                {formatMinor(summary.incomeMinor, currency)}
              </span>
              <span className="rz-stat-sub">{t('finance.thisPeriod')}</span>
            </div>
            <div className="rz-stat">
              <span className="rz-stat-label">{t('finance.expenses')}</span>
              <span className="rz-stat-value" data-testid="summary-expenses">
                {formatMinor(-summary.expenseMinor, currency)}
              </span>
              <span className="rz-stat-sub">{t('finance.thisPeriod')}</span>
            </div>
            <div className="rz-stat">
              <span className="rz-stat-label">{t('finance.net')}</span>
              <span className="rz-stat-value" data-testid="summary-net">
                {formatMinor(summary.netMinor, currency)}
              </span>
              <span className="rz-stat-sub">{t('finance.netSubline')}</span>
            </div>
          </div>
        </>
      ) : summaryUnavailable ? (
        <p className="rz-panel-sub" data-testid="summary-unavailable">
          {t('finance.totalsUnavailable')}
        </p>
      ) : (
        <p className="rz-panel-sub">{t('finance.totalsLoading')}</p>
      )}

      <AvailableToSpendCard />

      <div className="rz-split">
        <section className="rz-panel" aria-labelledby="summary-accounts-title">
          <div className="rz-panel-head">
            <h2 className="rz-section-title" id="summary-accounts-title">
              {t('nav.accounts')}
            </h2>
            <AppLink to="/finance/accounts" className="rz-link">
              {t('finance.manage')}
            </AppLink>
          </div>
          {accountsCardBody}
          <Button
            variant="default"
            fullWidth
            mt="sm"
            data-testid="summary-new-account-btn"
            disabled={!panelCtx}
            onClick={() => setAccountSheetOpen(true)}
            style={{ borderStyle: 'dashed' }}
          >
            {t('finance.newAccount')}
          </Button>
        </section>

        <section className="rz-panel" aria-labelledby="summary-recent-title">
          <div className="rz-panel-head">
            <h2 className="rz-section-title" id="summary-recent-title">
              {t('finance.recentTransactions')}
            </h2>
            <AppLink to="/finance/transactions" className="rz-link">
              {t('finance.viewAll')}
            </AppLink>
          </div>
          {summary && summary.recentTransactions.length > 0 ? (
            <div className="rz-list">
              {summary.recentTransactions.slice(0, 5).map((tx) => (
                <div className="rz-row" key={tx.id} data-testid="summary-recent-item">
                  <div className="rz-row-main">
                    <span className="rz-row-title">
                      {tx.payeeName || tx.description || tx.categoryName || t('finance.uncategorised')}
                    </span>
                    <span className="rz-row-meta">
                      {tx.transactionDate}
                      {tx.categoryName ? ` · ${tx.categoryName}` : ''}
                      {` · ${tx.accountName}`}
                    </span>
                  </div>
                  <span
                    className="rz-row-amount"
                    style={{
                      color: tx.amountMinor < 0 ? 'var(--rz-danger-fg)' : 'var(--rz-ok)',
                    }}
                  >
                    {formatMinor(tx.amountMinor, tx.currencyCode)}
                  </span>
                </div>
              ))}
            </div>
          ) : (
            <div className="rz-empty">
              <span className="rz-empty-title">{t('finance.noTransactionsPeriod')}</span>
              <span className="rz-empty-body">{t('finance.noTransactionsHint')}</span>
              <Button variant="light" size="xs" disabled={!panelCtx} onClick={() => setSheetOpen(true)}>
                {t('action.addTransaction')}
              </Button>
            </div>
          )}
        </section>
      </div>

      {summary && summary.byCategory.length > 0 && (
        <section className="rz-panel" aria-labelledby="summary-category-title">
          <div className="rz-panel-head">
            <h2 className="rz-section-title" id="summary-category-title">
              {t('finance.byCategory')}
            </h2>
          </div>
          <div className="rz-cat-list">
            {summary.byCategory.map((ct) => {
              const total = ct.incomeMinor + ct.expenseMinor;
              return (
                <div className="rz-cat-row" key={ct.categoryId || ct.categoryName}>
                  <span className="rz-cat-name">{ct.categoryName || t('finance.uncategorised')}</span>
                  <span className="rz-cat-amount">
                    {ct.incomeMinor > 0 && <>+{formatMinor(ct.incomeMinor, currency)}</>}
                    {ct.incomeMinor > 0 && ct.expenseMinor > 0 ? ' ' : ''}
                    {ct.expenseMinor > 0 && <>{formatMinor(-ct.expenseMinor, currency)}</>}
                  </span>
                  <div className="rz-cat-track" aria-hidden="true">
                    <div
                      className="rz-cat-fill"
                      style={{ width: `${Math.max(6, Math.round((total / categoryMax) * 100))}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {summary && summaryMeta && (
        <Group gap="xs" align="center">
          <span className="rz-footnote" data-testid="summary-meta">
            {t('finance.totalsFor', {
              from: longDate(summaryMeta.from),
              to: longDate(summaryMeta.to),
              when: new Date(summaryMeta.syncedAt).toLocaleString(),
            })}
            {summaryMeta.stale ? t('finance.totalsStale') : ''}.
            {pendingOps.length > 0 ? t('finance.totalsQueued') : ''}
          </span>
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
    </div>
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
    <section className="rz-panel rz-avail" data-testid="summary-available-card" aria-labelledby="summary-available-title">
      <div className="rz-panel-head">
        <h2 className="rz-section-title" id="summary-available-title">
          {t('finance.availableToSpend')}
        </h2>
        <AppLink to="/finance/commitments" className="rz-link">
          {t('finance.upcomingPayments')}
        </AppLink>
      </div>
      {forecast ? (
        <>
          <div className="rz-avail-value" data-testid="summary-available">
            {formatMinor(forecast.availableMinor, currency)}
          </div>
          <div className="rz-hero-meta">
            <span>
              {t('finance.currentCash')}{' '}
              <strong>{formatMinor(forecast.cashMinor, currency)}</strong>
            </span>
            <span>
              {t('finance.remainingCommitments')}{' '}
              <strong>{formatMinor(-forecast.obligationsMinor, currency)}</strong>
            </span>
          </div>
          {!forecast.complete && (
            <p className="rz-warn-line" data-testid="summary-available-incomplete">
              {t('finance.safeToSpendIncomplete')}
            </p>
          )}
        </>
      ) : (
        <p className="rz-panel-sub" data-testid="summary-available-unavailable">
          {t('finance.forecastUnavailable')}
        </p>
      )}
    </section>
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
      <p className="rz-panel-sub" data-testid="summary-accounts-empty">
        {t('finance.noAccounts')}
      </p>
    );
  }
  return (
    <div className="rz-list">
      {accounts.map((ac) => (
        <div className="rz-row" key={ac.id}>
          <div className="rz-row-main">
            <span className="rz-row-title">{ac.name}</span>
            <span className="rz-row-badges">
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
                {ac.type}
              </Badge>
              {ac.archivedAt && (
                <Badge
                  size="xs"
                  style={{ backgroundColor: 'var(--rz-surface-2)', color: 'var(--rz-text-soft)' }}
                >
                  {t('finance.archived')}
                </Badge>
              )}
            </span>
          </div>
          <span className="rz-row-amount">{formatMinor(ac.balanceMinor, ac.currencyCode)}</span>
        </div>
      ))}
    </div>
  );
}

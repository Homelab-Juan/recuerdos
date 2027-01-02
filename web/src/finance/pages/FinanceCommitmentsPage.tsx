import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  Badge,
  Button,
  Group,
  NumberInput,
  SegmentedControl,
  Select,
  Stack,
  Text,
  TextInput,
} from '@mantine/core';
import { Plus } from '@phosphor-icons/react';
import { useLiveQuery } from '@tanstack/react-db';
import type { PrincipalScope } from '../../auth/scoped';
import { scopedNamespace } from '../../auth/scoped';
import { t } from '../../copy/en';
import { Sheet } from '../../shell/Sheet';
import {
  createCommitment,
  FinanceApiError,
  getForecast,
  getOccurrenceMatches,
  linkOccurrenceTransaction,
  resolveOccurrence,
  unlinkOccurrenceTransaction,
  updateCommitment,
  updateOccurrence,
  type CommitmentFrequency,
  type FinanceAccount,
  type FinanceCommitment,
  type FinanceForecast,
  type FinanceForecastItem,
  type FinanceOccurrence,
  type FinanceOccurrenceSuggestion,
  type Visibility,
  type WeekendPolicy,
} from '../api';
import { formatMinor, parseAmountToMinor, todayLocalDate } from '../money';
import { useFinanceContext } from '../FinanceProvider';
import { errText, randomKey, run, usePanelActions, type PanelCtx } from '../panelActions';

function minorToInput(minor: number): string {
  const sign = minor < 0 ? '-' : '';
  const digits = String(Math.abs(minor)).padStart(3, '0');
  return `${sign}${digits.slice(0, -2)}.${digits.slice(-2)}`;
}

function isoLocal(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

type Horizon = 'month' | '30d' | '60d' | '90d';

function horizonRange(h: Horizon): { from: string; to: string } {
  const now = new Date();
  const from = todayLocalDate(now);
  if (h === 'month') {
    const to = new Date(now.getFullYear(), now.getMonth() + 1, 0);
    return { from, to: isoLocal(to) };
  }
  const days = h === '30d' ? 30 : h === '60d' ? 60 : 90;
  const to = new Date(now.getFullYear(), now.getMonth(), now.getDate() + days);
  return { from, to: isoLocal(to) };
}

const FREQUENCIES: { value: CommitmentFrequency; labelKey: Parameters<typeof t>[0] }[] = [
  { value: 'weekly', labelKey: 'finance.freqWeekly' },
  { value: 'biweekly', labelKey: 'finance.freqBiweekly' },
  { value: 'monthly', labelKey: 'finance.freqMonthly' },
  { value: 'bimonthly', labelKey: 'finance.freqBimonthly' },
  { value: 'quarterly', labelKey: 'finance.freqQuarterly' },
  { value: 'semiannual', labelKey: 'finance.freqSemiannual' },
  { value: 'annually', labelKey: 'finance.freqAnnually' },
];

const WEEKEND_POLICIES: { value: WeekendPolicy; labelKey: Parameters<typeof t>[0] }[] = [
  { value: 'keep', labelKey: 'finance.weekendKeep' },
  { value: 'next_working_day', labelKey: 'finance.weekendNextMonday' },
];

function kindLabel(item: FinanceForecastItem): string {
  if (item.kind === 'credit_statement') return t('finance.creditStatement');
  return item.kind === 'installment' ? t('finance.installmentPlan') : t('finance.recurringPayment');
}

function coverageBadge(item: FinanceForecastItem) {
  switch (item.coverage) {
    case 'covered':
      return <Badge color="green" variant="light">{t('finance.covered')}</Badge>;
    case 'partial':
      return <Badge color="yellow" variant="light">{t('finance.partialCoverage')}</Badge>;
    case 'uncovered':
      return <Badge color="red" variant="light">{t('finance.notCovered')}</Badge>;
    case 'unknown':
      return <Badge color="orange" variant="light">{t('finance.unknownAmount')}</Badge>;
    default:
      return <Badge color="gray" variant="light">{t('finance.unassignedAccount')}</Badge>;
  }
}

function occurrenceStatusLabel(o: FinanceOccurrence): string {
  switch (o.displayStatus) {
    case 'paid': return t('finance.paid');
    case 'skipped': return t('finance.skipped');
    case 'cancelled': return t('finance.cancelled');
    case 'overdue': return t('finance.overdue');
    case 'due': return t('finance.dueToday');
    default: return t('finance.upcoming');
  }
}

export function FinanceCommitmentsPage({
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
    return <Text size="sm" c="dimmed">{t('finance.totalsLoading')}</Text>;
  }
  return (
    <CommitmentsContent runtime={runtime} scope={scope} onSessionExpired={onSessionExpired} />
  );
}

function CommitmentsContent({
  runtime,
  scope,
  onSessionExpired,
}: {
  runtime: import('../store').FinanceRuntime;
  scope: PrincipalScope;
  onSessionExpired: (reason: string) => void;
}) {
  const { diag } = useFinanceContext();
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const pendingRecordIds = useMemo(() => new Set<string>(), []);
  const panelCtx = usePanelActions(
    runtime,
    scope.userId,
    pendingRecordIds,
    diag,
    onSessionExpired,
    setNotice,
    setError,
  );
  const online = diag?.online ?? true;

  const [horizon, setHorizon] = useState<Horizon>('month');
  const [forecast, setForecast] = useState<FinanceForecast | null>(null);
  const [forecastStale, setForecastStale] = useState(false);
  const [forecastUnavailable, setForecastUnavailable] = useState(false);
  const [forecastTick, setForecastTick] = useState(0);

  const range = useMemo(() => horizonRange(horizon), [horizon]);
  const cacheKey = `recuerdos-forecast-${scopedNamespace(scope)}-${horizon}`;

  const loadForecast = useCallback(async () => {
    try {
      const fresh = await getForecast(range.from, range.to);
      setForecast(fresh);
      setForecastStale(false);
      setForecastUnavailable(false);
      try {
        localStorage.setItem(cacheKey, JSON.stringify(fresh));
      } catch { /* best-effort */ }
    } catch (e) {
      if (e instanceof FinanceApiError && e.status === 401) {
        onSessionExpired('Your session has expired. Please log in again.');
        return;
      }
      try {
        const raw = localStorage.getItem(cacheKey);
        if (raw) {
          setForecast(JSON.parse(raw) as FinanceForecast);
          setForecastStale(true);
          setForecastUnavailable(false);
          return;
        }
      } catch { /* ignore corrupt cache */ }
      setForecastUnavailable(true);
    }
  }, [range.from, range.to, cacheKey, onSessionExpired]);

  useEffect(() => {
    if (runtime) void loadForecast();
  }, [runtime, loadForecast, forecastTick]);

  const refreshForecast = useCallback(() => setForecastTick((n) => n + 1), []);

  // Live collections (read-mirrored working set).
  const commitmentsQ = useLiveQuery((q) => q.from({ commitments: runtime.commitments }));
  const occurrencesQ = useLiveQuery((q) => q.from({ occurrences: runtime.occurrences }));
  const accountsQ = useLiveQuery((q) => q.from({ accounts: runtime.accounts }));
  const categoriesQ = useLiveQuery((q) => q.from({ categories: runtime.categories }));

  const commitments = useMemo(
    () => [...(commitmentsQ.data ?? [])].sort((a, b) => a.name.localeCompare(b.name)),
    [commitmentsQ.data],
  );
  const occurrences = useMemo(
    () => [...(occurrencesQ.data ?? [])],
    [occurrencesQ.data],
  );
  const accounts = useMemo(() => [...(accountsQ.data ?? [])], [accountsQ.data]);
  const assetAccounts = useMemo(
    () => accounts.filter((a) => a.type !== 'credit' && !a.archivedAt),
    [accounts],
  );

  const [sheetKind, setSheetKind] = useState<'recurring' | 'installment' | null>(null);
  const [editingCommitment, setEditingCommitment] = useState<FinanceCommitment | null>(null);
  const [selectedOccurrenceId, setSelectedOccurrenceId] = useState<string | null>(null);
  const selectedOccurrence = useMemo(
    () => occurrences.find((o) => o.id === selectedOccurrenceId) ?? null,
    [occurrences, selectedOccurrenceId],
  );

  const openOccurrence = (item: FinanceForecastItem) => {
    if (item.occurrenceId) setSelectedOccurrenceId(item.occurrenceId);
  };

  const currency = forecast?.currencyCode ?? accounts[0]?.currencyCode ?? 'EUR';

  return (
    <div className="rz-stack" data-testid="commitments-page">
      {notice && (
        <Alert color="green" data-testid="finance-notice">{notice}</Alert>
      )}
      {error && (
        <Alert color="red" data-testid="finance-error">{error}</Alert>
      )}
      {!online && (
        <Alert color="yellow" data-testid="commitments-offline-hint">
          {t('finance.offlineCommitmentsHint')}
        </Alert>
      )}

      <div className="rz-page-head">
        <div>
          <h1 className="rz-page-title">{t('nav.commitments')}</h1>
          <p className="rz-page-sub">
            {range.from} – {range.to}
          </p>
        </div>
        <div className="rz-actions">
          <SegmentedControl
            aria-label={t('finance.horizonMonthEnd')}
            data-testid="forecast-horizon"
            value={horizon}
            onChange={(v) => setHorizon(v as Horizon)}
            data={[
              { value: 'month', label: t('finance.horizonMonthEnd') },
              { value: '30d', label: t('finance.horizon30') },
              { value: '60d', label: t('finance.horizon60') },
              { value: '90d', label: t('finance.horizon90') },
            ]}
          />
        </div>
      </div>

      {forecastStale && (
        <Alert color="yellow" data-testid="forecast-stale">
          {t('finance.forecastStale')}
        </Alert>
      )}

      {forecast ? (
        <>
          <section className="rz-hero" data-testid="available-to-spend" aria-labelledby="commitments-available-title">
            <span className="rz-hero-label" id="commitments-available-title">
              {t('finance.availableToSpend')}
            </span>
            <span className="rz-hero-value" data-testid="available-amount">
              {formatMinor(forecast.availableMinor, currency)}
            </span>
            <div className="rz-hero-meta">
              <span data-testid="forecast-cash">
                {t('finance.currentCash')}{' '}
                <strong>{formatMinor(forecast.cashMinor, currency)}</strong>
              </span>
              <span data-testid="forecast-obligations">
                {t('finance.remainingCommitments')}{' '}
                <strong>{formatMinor(-forecast.obligationsMinor, currency)}</strong>
              </span>
            </div>
            {!forecast.complete && (
              <p className="rz-warn-line" data-testid="forecast-incomplete">
                {t('finance.safeToSpendIncomplete')}
                {forecast.unknownCount > 0 ? ` · ${t('finance.unknownAmount')} ×${forecast.unknownCount}` : ''}
                {forecast.unassignedCount > 0 ? ` · ${t('finance.unassignedAccount')} ×${forecast.unassignedCount}` : ''}
                {forecast.invisibleCount > 0 ? ` · ${t('finance.invisibleAccount')}` : ''}
              </p>
            )}
          </section>

          <div className="rz-split">
            <div className="rz-stack">
              <section className="rz-panel" data-testid="upcoming-list" aria-labelledby="commitments-upcoming-title">
                <div className="rz-panel-head">
                  <h2 className="rz-section-title" id="commitments-upcoming-title">
                    {t('finance.upcomingPayments')}
                  </h2>
                </div>
                {forecast.items.length === 0 ? (
                  <p className="rz-panel-sub" data-testid="upcoming-empty">
                    {t('finance.upcomingEmpty')}
                  </p>
                ) : (
                  <div className="rz-ledger-list">
                    {forecast.items.map((it, idx) => (
                      <ForecastRow key={`a-${it.occurrenceId ?? it.statementId ?? idx}`} item={it} onOpen={openOccurrence} />
                    ))}
                  </div>
                )}
              </section>

              <section className="rz-panel" aria-labelledby="commitments-list-title">
                <div className="rz-panel-head">
                  <h2 className="rz-section-title" id="commitments-list-title">
                    {t('finance.commitments')}
                  </h2>
                  <div className="rz-actions">
                    <Button
                      variant="default"
                      size="xs"
                      data-testid="new-recurring-btn"
                      disabled={!panelCtx || !online}
                      onClick={() => { setEditingCommitment(null); setSheetKind('recurring'); }}
                    >
                      <Plus size={16} aria-hidden /> {t('finance.newRecurring')}
                    </Button>
                    <Button
                      variant="default"
                      size="xs"
                      data-testid="new-installment-btn"
                      disabled={!panelCtx || !online}
                      onClick={() => { setEditingCommitment(null); setSheetKind('installment'); }}
                    >
                      <Plus size={16} aria-hidden /> {t('finance.newInstallment')}
                    </Button>
                  </div>
                </div>
                {commitments.length === 0 ? (
                  <p className="rz-panel-sub" data-testid="commitments-empty">
                    {t('finance.commitmentsEmpty')}
                  </p>
                ) : (
                  <div className="rz-ledger-list">
                    {commitments.map((c) => {
                      const next = occurrences
                        .filter((o) => o.commitmentId === c.id && o.status === 'upcoming')
                        .sort((a, b) => a.effectiveDueDate.localeCompare(b.effectiveDueDate))[0];
                      return (
                        <div className="rz-commit-row" key={c.id} data-testid="commitment-row">
                          <div className="rz-row-main">
                            <div className="rz-txn-titleline">
                              <span className="rz-txn-title">{c.name}</span>
                              <Badge variant="light" color="blue">
                                {c.kind === 'installment' ? t('finance.installmentPlan') : t('finance.recurringPayment')}
                              </Badge>
                              <Badge variant="light" color={c.status === 'active' ? 'green' : 'gray'}>
                                {c.status}
                              </Badge>
                              {c.visibility === 'private' && (
                                <Badge variant="light" color="grape">{t('finance.privateYours')}</Badge>
                              )}
                            </div>
                            <span className="rz-row-meta">
                              {c.defaultAmountMinor != null
                                ? formatMinor(c.defaultAmountMinor, c.currencyCode)
                                : t('finance.unknownAmount')}
                              {' · '}
                              {c.defaultPaymentAccountVisible
                                ? (c.defaultPaymentAccountName ?? t('finance.unassignedAccount'))
                                : c.defaultPaymentAccountId
                                  ? t('finance.invisibleAccount')
                                  : t('finance.unassignedAccount')}
                              {next ? ` · ${next.effectiveDueDate}` : ''}
                            </span>
                          </div>
                          <Button
                            variant="light"
                            size="xs"
                            data-testid="edit-commitment-btn"
                            disabled={!panelCtx || !online}
                            onClick={() => { setEditingCommitment(c); setSheetKind(c.kind); }}
                          >
                            {t('finance.editCommitment')}
                          </Button>
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>
            </div>

            <div className="rz-stack">
              <section className="rz-panel" data-testid="forecast-accounts" aria-labelledby="commitments-accounts-title">
                <div className="rz-panel-head">
                  <h2 className="rz-section-title" id="commitments-accounts-title">
                    {t('nav.accounts')}
                  </h2>
                </div>
                <div className="rz-stack" style={{ gap: 14 }}>
                  {forecast.accounts.map((fa) => (
                    <div className="rz-forecast-account" key={fa.accountId} data-testid="forecast-account">
                      <div className="rz-forecast-account-head">
                        <span className="rz-row-title">{fa.accountName}</span>
                        <span className="rz-forecast-account-figures">
                          <span className="rz-row-meta">
                            {formatMinor(fa.balanceMinor, fa.currencyCode)} − {formatMinor(-fa.obligationsMinor, fa.currencyCode)}
                          </span>
                          <strong>{formatMinor(fa.availableMinor, fa.currencyCode)}</strong>
                        </span>
                      </div>
                      {fa.shortfallMinor > 0 && (
                        <p className="rz-warn-line" data-testid="account-shortfall">
                          {t('finance.shortfall', { amount: formatMinor(fa.shortfallMinor, fa.currencyCode) })}
                        </p>
                      )}
                      {!fa.complete && (
                        <p className="rz-panel-sub" style={{ color: 'var(--rz-warn-fg)' }}>
                          {t('finance.safeToSpendIncomplete')}
                        </p>
                      )}
                      {fa.items.length > 0 && (
                        <div className="rz-ledger-list">
                          {fa.items.map((it, idx) => (
                            <ForecastRow key={`${it.kind}-${it.occurrenceId ?? it.statementId ?? idx}`} item={it} onOpen={openOccurrence} />
                          ))}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </section>

              {forecast.unassigned.length > 0 && (
                <section className="rz-panel" data-testid="forecast-unassigned" aria-labelledby="commitments-unassigned-title">
                  <div className="rz-panel-head">
                    <h2 className="rz-section-title" id="commitments-unassigned-title">
                      {t('finance.unassignedObligations')}
                    </h2>
                  </div>
                  <div className="rz-ledger-list">
                    {forecast.unassigned.map((it, idx) => (
                      <ForecastRow key={`u-${idx}`} item={it} onOpen={openOccurrence} />
                    ))}
                  </div>
                </section>
              )}
            </div>
          </div>
        </>
      ) : forecastUnavailable ? (
        <Alert color="gray" data-testid="forecast-unavailable">
          {t('finance.forecastUnavailable')}
        </Alert>
      ) : (
        <p className="rz-panel-sub">{t('finance.totalsLoading')}</p>
      )}

      {panelCtx && sheetKind && (
        <CommitmentSheet
          ctx={panelCtx}
          kind={sheetKind}
          editing={editingCommitment}
          online={online}
          accounts={assetAccounts}
          categories={(categoriesQ.data ?? []).filter((c) => c.kind === 'expense' || c.kind === 'both')}
          onClose={() => { setSheetKind(null); setEditingCommitment(null); }}
          onSaved={refreshForecast}
        />
      )}
      {panelCtx && selectedOccurrence && (
        <OccurrenceSheet
          ctx={panelCtx}
          occurrence={selectedOccurrence}
          accounts={assetAccounts}
          online={online}
          onClose={() => setSelectedOccurrenceId(null)}
          onSaved={refreshForecast}
        />
      )}
    </div>
  );
}

function ForecastRow({
  item,
  onOpen,
}: {
  item: FinanceForecastItem;
  onOpen: (item: FinanceForecastItem) => void;
}) {
  const clickable = Boolean(item.occurrenceId);
  const content = (
    <>
      <span className="rz-forecast-main">
        <span className="rz-row-title">{item.name}</span>
        <span className="rz-row-meta">
          {item.effectiveDate} · {kindLabel(item)}
          {item.paymentAccountVisible && item.paymentAccountName ? ` · ${item.paymentAccountName}` : ''}
          {item.potentialMatch ? ` · ${t('finance.potentialMatch')}` : ''}
        </span>
      </span>
      <span className="rz-forecast-side">
        {coverageBadge(item)}
        <span className="rz-row-amount">
          {item.amountMinor != null ? formatMinor(-item.amountMinor, item.currencyCode) : t('finance.unknownAmount')}
        </span>
      </span>
    </>
  );
  if (clickable) {
    return (
      <button
        type="button"
        className="rz-forecast-row rz-forecast-row-button"
        data-testid="forecast-item"
        onClick={() => onOpen(item)}
      >
        {content}
      </button>
    );
  }
  return (
    <div className="rz-forecast-row" data-testid="forecast-item">
      {content}
    </div>
  );
}

function CommitmentSheet({
  ctx,
  kind,
  editing,
  online,
  accounts,
  categories,
  onClose,
  onSaved,
}: {
  ctx: PanelCtx;
  kind: 'recurring' | 'installment';
  editing: FinanceCommitment | null;
  online: boolean;
  accounts: FinanceAccount[];
  categories: { id: string; name: string }[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const isEdit = editing !== null;
  const [name, setName] = useState(editing?.name ?? '');
  const [description, setDescription] = useState(editing?.description ?? '');
  const [categoryId, setCategoryId] = useState<string>(editing?.categoryId ?? '');
  const [visibility, setVisibility] = useState<string>(editing?.visibility ?? 'shared');
  const [accountId, setAccountId] = useState<string>(
    editing?.defaultPaymentAccountVisible ? (editing.defaultPaymentAccountId ?? '') : '',
  );
  const [amountMode, setAmountMode] = useState<string>(editing?.amountMode ?? 'fixed');
  const [amount, setAmount] = useState(
    editing?.defaultAmountMinor != null ? minorToInput(editing.defaultAmountMinor) : '',
  );
  const [frequency, setFrequency] = useState<string>(editing?.frequency ?? 'monthly');
  const [firstDue, setFirstDue] = useState(editing?.firstDueDate ?? todayLocalDate());
  const [endDate, setEndDate] = useState(editing?.endDate ?? '');
  const [total, setTotal] = useState(editing?.totalInstallments != null ? String(editing.totalInstallments) : '3');
  const [weekendPolicy, setWeekendPolicy] = useState<string>(editing?.weekendPolicy ?? 'keep');
  const [status, setStatus] = useState<string>(editing?.status ?? 'active');
  const [busy, setBusy] = useState(false);
  const createKey = useRef(randomKey());

  const save = async () => {
    if (busy) return;
    setBusy(true);
    try {
      let amountMinor: number | undefined;
      if (amount.trim() !== '') {
        amountMinor = Math.abs(parseAmountToMinor(amount));
        if (amountMinor <= 0) throw new Error('Amount must be positive.');
      }
      const base = {
        name: name.trim(),
        description: description.trim(),
        categoryId,
        defaultPaymentAccountId: accountId,
        amountMode: (kind === 'installment' ? 'fixed' : amountMode) as 'fixed' | 'variable',
        frequency: frequency as CommitmentFrequency,
        firstDueDate: firstDue,
        weekendPolicy: weekendPolicy as WeekendPolicy,
        ...(amountMinor !== undefined ? { defaultAmountMinor: amountMinor } : {}),
      };
      if (isEdit) {
        const ok = await run(
          ctx,
          () =>
            updateCommitment(editing.id, {
              ...base,
              amountMode: base.amountMode,
              ...(amountMinor === undefined ? { clearDefaultAmount: true } : {}),
              ...(kind === 'recurring' ? (endDate ? { endDate } : { clearEndDate: true }) : {}),
              ...(kind === 'installment' ? { totalInstallments: Number(total) } : {}),
              ...(status === 'active' || status === 'inactive' || status === 'cancelled'
                ? { status: status as 'active' | 'inactive' | 'cancelled' }
                : {}),
              expectedRevision: editing.revision,
            }),
          t('finance.commitmentSaved'),
        );
        if (ok) { onSaved(); onClose(); }
      } else {
        const ok = await run(
          ctx,
          () =>
            createCommitment(
              {
                kind,
                ...base,
                visibility: visibility as Visibility,
                ...(kind === 'recurring' && endDate ? { endDate } : {}),
                ...(kind === 'installment' ? { totalInstallments: Number(total) } : {}),
              },
              createKey.current,
            ),
          t('finance.commitmentSaved'),
        );
        if (ok) { onSaved(); onClose(); }
      }
    } catch (e) {
      ctx.fail(errText(e));
    } finally {
      setBusy(false);
    }
  };

  const accountOptions = [
    { value: '', label: t('finance.noPaymentAccount') },
    ...accounts.map((a) => ({ value: a.id, label: a.name })),
  ];

  return (
    <Sheet
      opened
      onClose={onClose}
      title={isEdit ? t('finance.editCommitment') : kind === 'installment' ? t('finance.newInstallment') : t('finance.newRecurring')}
      testId="commitment-sheet"
      footer={
        <Group justify="flex-end">
          <Button variant="subtle" onClick={onClose}>{t('common.cancel')}</Button>
          <Button
            data-testid="commitment-save-btn"
            disabled={busy || !online || name.trim() === ''}
            loading={busy}
            onClick={() => void save()}
          >
            {t('common.save')}
          </Button>
        </Group>
      }
    >
      <Stack gap="md">
        <TextInput
          label={t('finance.commitmentName')}
          data-testid="commitment-name-input"
          value={name}
          onChange={(e) => setName(e.currentTarget.value)}
        />
        <TextInput
          label={t('finance.descriptionOptional')}
          value={description}
          onChange={(e) => setDescription(e.currentTarget.value)}
        />
        {!isEdit && (
          <Select
            label={t('finance.type')}
            data={['shared', 'private'].map((v) => ({
              value: v,
              label: v === 'shared' ? t('finance.visibilityShared') : t('finance.visibilityPrivate'),
            }))}
            value={visibility}
            onChange={(v) => setVisibility(v ?? 'shared')}
          />
        )}
        <Select
          label={t('finance.categoryOptional')}
          data-testid="commitment-category-select"
          data={[
            { value: '', label: t('finance.none') },
            ...categories.map((c) => ({ value: c.id, label: c.name })),
          ]}
          value={categoryId}
          onChange={(v) => setCategoryId(v ?? '')}
        />
        <Select
          label={t('finance.paymentAccountOptional')}
          data-testid="commitment-account-select"
          data={accountOptions}
          value={accountId}
          onChange={(v) => setAccountId(v ?? '')}
        />
        {kind === 'recurring' && (
          <Select
            label={t('finance.amountMode')}
            data-testid="commitment-amount-mode"
            data={[
              { value: 'fixed', label: t('finance.amountFixed') },
              { value: 'variable', label: t('finance.amountVariable') },
            ]}
            value={amountMode}
            onChange={(v) => setAmountMode(v ?? 'fixed')}
          />
        )}
        <TextInput
          label={
            kind === 'recurring' && amountMode === 'variable'
              ? t('finance.defaultAmountOptional')
              : t('finance.defaultAmount')
          }
          data-testid="commitment-amount-input"
          inputMode="decimal"
          value={amount}
          onChange={(e) => setAmount(e.currentTarget.value)}
        />
        <Select
          label={t('finance.frequency')}
          data-testid="commitment-frequency-select"
          data={FREQUENCIES.map((f) => ({ value: f.value, label: t(f.labelKey) }))}
          value={frequency}
          onChange={(v) => setFrequency(v ?? 'monthly')}
        />
        <TextInput
          type="date"
          label={t('finance.firstDueDate')}
          data-testid="commitment-first-due"
          value={firstDue}
          onChange={(e) => setFirstDue(e.currentTarget.value)}
        />
        {kind === 'recurring' && (
          <TextInput
            type="date"
            label={t('finance.endDateOptional')}
            value={endDate}
            onChange={(e) => setEndDate(e.currentTarget.value)}
          />
        )}
        {kind === 'installment' && (
          <NumberInput
            label={t('finance.totalInstallments')}
            data-testid="commitment-total-input"
            min={1}
            max={600}
            value={total === '' ? '' : Number(total)}
            onChange={(v) => setTotal(v === '' ? '' : String(v))}
          />
        )}
        <Select
          label={t('finance.weekendPolicy')}
          data-testid="commitment-weekend-select"
          data={WEEKEND_POLICIES.map((p) => ({ value: p.value, label: t(p.labelKey) }))}
          value={weekendPolicy}
          onChange={(v) => setWeekendPolicy(v ?? 'keep')}
        />
        {isEdit && editing.status !== 'completed' && (
          <Select
            label={t('finance.status')}
            data-testid="commitment-status-select"
            data={[
              { value: 'active', label: t('finance.activate') },
              { value: 'inactive', label: t('finance.deactivate') },
              { value: 'cancelled', label: t('finance.cancelPlan') },
            ]}
            value={status}
            onChange={(v) => setStatus(v ?? 'active')}
          />
        )}
        {!online && (
          <Text size="sm" c="dimmed">{t('finance.offlineCommitmentsHint')}</Text>
        )}
      </Stack>
    </Sheet>
  );
}

function OccurrenceSheet({
  ctx,
  occurrence,
  accounts,
  online,
  onClose,
  onSaved,
}: {
  ctx: PanelCtx;
  occurrence: FinanceOccurrence;
  accounts: FinanceAccount[];
  online: boolean;
  onClose: () => void;
  onSaved: () => void;
}) {
  const o = occurrence;
  const [dateOverride, setDateOverride] = useState(o.dateOverride ?? '');
  const [amountOverride, setAmountOverride] = useState(
    o.hasAmountOverride && o.expectedAmountMinor != null ? minorToInput(o.expectedAmountMinor) : '',
  );
  const [accountId, setAccountId] = useState(o.paymentAccountVisible ? (o.paymentAccountId ?? '') : '');
  const [busy, setBusy] = useState(false);
  const [suggestions, setSuggestions] = useState<FinanceOccurrenceSuggestion[]>([]);
  const [pendingLink, setPendingLink] = useState<FinanceOccurrenceSuggestion | null>(null);
  const linkKey = useRef(randomKey());

  useEffect(() => {
    let cancelled = false;
    if (o.status === 'upcoming') {
      getOccurrenceMatches(o.id)
        .then((s) => { if (!cancelled) setSuggestions(s); })
        .catch(() => { if (!cancelled) setSuggestions([]); });
    }
    return () => { cancelled = true; };
  }, [o.id, o.status]);

  const editable = o.status === 'upcoming';
  const variance =
    o.expectedAmountMinor != null && o.actualAmountMinor != null
      ? o.actualAmountMinor - o.expectedAmountMinor
      : null;

  const wrap = async (fn: () => Promise<unknown>, success: string) => {
    if (busy) return;
    setBusy(true);
    try {
      const ok = await run(ctx, fn, success);
      if (ok) { onSaved(); onClose(); }
    } finally {
      setBusy(false);
    }
  };

  const save = () =>
    wrap(async () => {
      const input: Parameters<typeof updateOccurrence>[1] = { expectedRevision: o.revision };
      if (dateOverride.trim() === '') input.clearDateOverride = true;
      else input.expectedDateOverride = dateOverride.trim();
      if (amountOverride.trim() === '') input.clearExpectedAmount = true;
      else {
        const amt = Math.abs(parseAmountToMinor(amountOverride));
        if (amt <= 0) throw new Error('Amount must be positive.');
        input.expectedAmountMinor = amt;
      }
      input.paymentAccountId = accountId;
      await updateOccurrence(o.id, input);
    }, t('finance.occurrenceSaved'));

  const doLink = (s: FinanceOccurrenceSuggestion) =>
    wrap(
      () => linkOccurrenceTransaction(o.id, { transactionId: s.transactionId, expectedRevision: o.revision }, linkKey.current),
      t('finance.linked'),
    );

  return (
    <Sheet
      opened
      onClose={onClose}
      title={`${o.commitmentName} · #${o.sequenceNo}`}
      testId="occurrence-sheet"
      footer={
        <Group justify="space-between" wrap="wrap">
          <Group gap="xs">
            {editable && (
              <>
                <Button
                  variant="light"
                  color="yellow"
                  size="xs"
                  data-testid="occurrence-skip-btn"
                  disabled={busy || !online}
                  onClick={() => void wrap(() => resolveOccurrence(o.id, { action: 'skip', expectedRevision: o.revision }), t('finance.resolved', { status: t('finance.skipped') }))}
                >
                  {t('finance.skipOccurrence')}
                </Button>
                <Button
                  variant="light"
                  color="red"
                  size="xs"
                  data-testid="occurrence-cancel-btn"
                  disabled={busy || !online}
                  onClick={() => void wrap(() => resolveOccurrence(o.id, { action: 'cancel', expectedRevision: o.revision }), t('finance.resolved', { status: t('finance.cancelled') }))}
                >
                  {t('finance.cancelOccurrence')}
                </Button>
              </>
            )}
          </Group>
          <Group gap="xs">
            <Button variant="subtle" onClick={onClose}>{t('common.close')}</Button>
            {editable && (
              <Button data-testid="occurrence-save-btn" disabled={busy || !online} loading={busy} onClick={() => void save()}>
                {t('common.save')}
              </Button>
            )}
          </Group>
        </Group>
      }
    >
      <Stack gap="md">
        <Group gap="xs">
          <Badge variant="light">{occurrenceStatusLabel(o)}</Badge>
          {o.needsAttention && (
            <Badge color="orange" variant="light">{t('finance.needsAttention')}</Badge>
          )}
          <Badge variant="light" color="blue">
            {o.commitmentKind === 'installment' ? t('finance.installmentPlan') : t('finance.recurringPayment')}
          </Badge>
        </Group>
        <Stack gap={2}>
          <Text size="sm">
            {t('finance.nominalDate')}: <strong data-testid="occ-nominal">{o.nominalDueDate}</strong>
          </Text>
          <Text size="sm">
            {t('finance.adjustedDate')}: <strong data-testid="occ-adjusted">{o.policyAdjustedDate}</strong>
          </Text>
          <Text size="sm">
            {t('finance.expectedAmount')}:{' '}
            <strong data-testid="occ-expected">
              {o.expectedAmountMinor != null ? formatMinor(o.expectedAmountMinor, o.currencyCode) : t('finance.unknownAmount')}
            </strong>
          </Text>
          {o.actualAmountMinor != null && (
            <>
              <Text size="sm">
                {t('finance.actualAmount')}:{' '}
                <strong data-testid="occ-actual">{formatMinor(o.actualAmountMinor, o.currencyCode)}</strong>
                {o.actualTransactionDate ? ` (${o.actualTransactionDate})` : ''}
              </Text>
              {variance != null && (
                <Text size="sm" data-testid="occ-variance">
                  {t('finance.variance')}: {formatMinor(variance, o.currencyCode)}
                </Text>
              )}
            </>
          )}
        </Stack>
        {o.needsAttention && (
          <Alert color="orange" data-testid="occ-attention">
            {o.attentionReasons.includes('unknown_amount') ? t('finance.unknownAmount') : ''}
            {o.attentionReasons.includes('unassigned_account') ? t('finance.unassignedAccount') : ''}
            {o.attentionReasons.includes('invisible_account') ? t('finance.invisibleAccount') : ''}
          </Alert>
        )}

        {editable ? (
          <>
            <TextInput
              type="date"
              label={t('finance.overrideDate')}
              data-testid="occ-date-input"
              value={dateOverride}
              onChange={(e) => setDateOverride(e.currentTarget.value)}
            />
            <TextInput
              label={t('finance.overrideAmount')}
              data-testid="occ-amount-input"
              inputMode="decimal"
              placeholder={
                o.expectedAmountMinor != null ? minorToInput(o.expectedAmountMinor) : t('finance.unknownAmount')
              }
              value={amountOverride}
              onChange={(e) => setAmountOverride(e.currentTarget.value)}
            />
            <Select
              label={t('finance.overrideAccount')}
              data-testid="occ-account-select"
              data={[
                { value: '', label: t('finance.useDefault') },
                ...accounts.map((a) => ({ value: a.id, label: a.name })),
              ]}
              value={accountId}
              onChange={(v) => setAccountId(v ?? '')}
            />
            <Stack gap="xs">
              <Text size="sm" fw={600}>{t('finance.suggestedMatches')}</Text>
              {suggestions.length === 0 ? (
                <Text size="sm" c="dimmed" data-testid="occ-no-suggestions">
                  {t('finance.noSuggestions')}
                </Text>
              ) : (
                suggestions.map((s) => (
                  <Group key={s.transactionId} justify="space-between" wrap="nowrap" data-testid="occ-suggestion">
                    <Stack gap={0} style={{ minWidth: 0 }}>
                      <Text size="sm" fw={500} truncate>{s.description || t('finance.noDescription')}</Text>
                      <Text size="xs" c="dimmed">
                        {s.transactionDate} · {formatMinor(s.amountMinor, o.currencyCode)}
                      </Text>
                    </Stack>
                    {pendingLink?.transactionId === s.transactionId ? (
                      <Group gap="xs" style={{ flexShrink: 0 }}>
                        <Button size="xs" color="green" data-testid="occ-link-confirm" disabled={busy || !online} onClick={() => void doLink(s)}>
                          {t('finance.linkTransaction')}
                        </Button>
                        <Button size="xs" variant="subtle" onClick={() => setPendingLink(null)}>{t('common.cancel')}</Button>
                      </Group>
                    ) : (
                      <Button size="xs" variant="light" disabled={busy || !online} onClick={() => setPendingLink(s)}>
                        {t('finance.linkTransaction')}
                      </Button>
                    )}
                  </Group>
                ))
              )}
            </Stack>
          </>
        ) : o.status === 'paid' ? (
          <Button
            variant="outline"
            color="red"
            data-testid="occurrence-unlink-btn"
            disabled={busy || !online}
            onClick={() => void wrap(() => unlinkOccurrenceTransaction(o.id, { expectedRevision: o.revision }), t('finance.unlinked'))}
          >
            {t('finance.unlinkTransaction')}
          </Button>
        ) : null}
        {!online && (
          <Text size="sm" c="dimmed">{t('finance.offlineCommitmentsHint')}</Text>
        )}
      </Stack>
    </Sheet>
  );
}

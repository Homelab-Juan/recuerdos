import { useCallback, useEffect, useState } from 'react';
import { Alert, Badge, Button, Progress } from '@mantine/core';
import { t } from '../copy/en';
import {
  getCreditOverview,
  listAccountStatements,
  reconcileCredit,
  type FinanceAccount,
  type FinanceCreditOverview,
  type FinanceCreditStatement,
} from './api';
import { formatMinor, todayLocalDate } from './money';
import { nextEffectiveCloseOnOrAfter, scheduledPaymentDate } from './creditDates';
import { errText, run, type PanelCtx } from './panelActions';

/**
 * Credit account overview (M11): limit utilization, outstanding /
 * available figures, latest statement with payment coverage,
 * current-cycle unbilled activity, next cycle dates, billing
 * settings, and statement history. All figures come from the
 * server overview endpoint — this panel never recomputes money.
 */
export function CreditAccountPanel({
  ctx,
  account,
  online,
  onEditSettings,
  onOpenStatement,
}: {
  ctx: PanelCtx;
  account: FinanceAccount;
  online: boolean;
  onEditSettings: (account: FinanceAccount) => void;
  onOpenStatement: (statementId: string) => void;
}) {
  const [overview, setOverview] = useState<FinanceCreditOverview | null>(null);
  const [statements, setStatements] = useState<FinanceCreditStatement[]>([]);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const [ov, sts] = await Promise.all([
        getCreditOverview(account.id),
        listAccountStatements(account.id),
      ]);
      setOverview(ov);
      setStatements(sts);
    } catch (e) {
      ctx.fail(errText(e));
    }
  }, [account.id]);

  useEffect(() => {
    void load();
  }, [load, account.revision]);

  const reconcileNow = async () => {
    setBusy(true);
    const ok = await run(
      ctx,
      async () => {
        await reconcileCredit(account.id);
        await load();
      },
      'Statements reconciled.',
    );
    setBusy(false);
    if (!ok) void load();
  };

  const ov = overview;
  // Offline/loading fallback preview from the pure calendar mirror;
  // the server overview replaces it as soon as it loads.
  const fallbackNextClose =
    account.closingDay != null
      ? nextEffectiveCloseOnOrAfter(todayLocalDate(), account.closingDay)
      : null;
  const fallbackNextPay =
    fallbackNextClose && account.paymentDelayDays != null
      ? scheduledPaymentDate(fallbackNextClose, account.paymentDelayDays)
      : null;
  const limit = account.creditLimitMinor ?? ov?.account.creditLimitMinor ?? 0;
  const outstanding = ov?.outstandingMinor ?? account.outstandingMinor ?? 0;
  const available = ov?.availableCreditMinor ?? account.availableCreditMinor ?? Math.max(0, limit - outstanding);
  const used = ov?.usedCreditMinor ?? account.usedCreditMinor ?? Math.min(outstanding, limit);
  const overLimit = ov?.overLimitMinor ?? account.overLimitMinor ?? Math.max(0, outstanding - limit);
  const utilization = limit > 0 ? Math.min(100, Math.round((used / limit) * 1000) / 10) : 0;
  const latest = ov?.latestStatement;
  const coverage = ov?.latestCoverage;

  return (
    <section className="rz-panel rz-credit-panel" data-testid="credit-panel">
      <div className="rz-panel-head">
        <h2 className="rz-section-title">{t('finance.creditDetails')}</h2>
        <div className="rz-actions">
          <Button
            size="compact-sm"
            variant="light"
            onClick={() => onEditSettings(account)}
            disabled={!online}
            data-testid="credit-edit-settings"
          >
            {t('finance.editCreditSettings')}
          </Button>
          <Button
            size="compact-sm"
            variant="subtle"
            onClick={() => void reconcileNow()}
            disabled={!online || busy}
            loading={busy}
            data-testid="credit-reconcile-btn"
          >
            {t('finance.reconcileNow')}
          </Button>
        </div>
      </div>

      {overLimit > 0 && (
        <Alert color="red" data-testid="credit-over-limit" mb="sm">
          {t('finance.overLimit', { amount: formatMinor(overLimit) })}
        </Alert>
      )}

      <div className="rz-stats rz-stats-3">
        <div className="rz-stat">
          <span className="rz-stat-label">{t('finance.creditLimit')}</span>
          <span className="rz-stat-value">{formatMinor(limit)}</span>
        </div>
        <div className="rz-stat">
          <span className="rz-stat-label">{t('finance.outstanding')}</span>
          <span className="rz-stat-value" data-testid="credit-outstanding">
            {formatMinor(outstanding)}
          </span>
        </div>
        <div className="rz-stat">
          <span className="rz-stat-label">{t('finance.availableCredit')}</span>
          <span className="rz-stat-value" data-testid="credit-available">
            {formatMinor(available)}
          </span>
        </div>
      </div>

      <div className="rz-credit-util">
        <span className="rz-stat-label">
          {t('finance.usedCredit')} ({utilization}%)
        </span>
        <Progress
          value={utilization}
          size="sm"
          color={overLimit > 0 ? 'red' : undefined}
          aria-label={`${t('finance.usedCredit')} ${utilization}%`}
        />
      </div>

      <div className="rz-list rz-credit-list">
        <div className="rz-row">
          <span className="rz-row-title">{t('finance.unbilledActivity')}</span>
          <span className="rz-row-amount" data-testid="credit-unbilled">
            {ov ? (
              <>
                {formatMinor(ov.unbilledChargesMinor)}
                {ov.unbilledCreditsMinor > 0 && (
                  <span className="rz-row-meta"> (−{formatMinor(ov.unbilledCreditsMinor)})</span>
                )}
              </>
            ) : (
              '—'
            )}
          </span>
        </div>
        <div className="rz-row">
          <span className="rz-row-title">{t('finance.nextClose')}</span>
          <span className="rz-row-value">{ov?.nextCloseDate ?? fallbackNextClose ?? '—'}</span>
        </div>
        <div className="rz-row">
          <span className="rz-row-title">{t('finance.nextPayment')}</span>
          {latest && latest.status !== 'paid' ? (
            <span className="rz-credit-value">
              <span>{formatMinor(latest.amountDueMinor)}</span>
              <span className="rz-row-meta">{latest.scheduledPaymentDate}</span>
            </span>
          ) : (
            <span className="rz-row-value">
              {ov?.nextScheduledPaymentDate ?? fallbackNextPay ?? '—'}
            </span>
          )}
        </div>
        <div className="rz-row">
          <span className="rz-row-title">{t('finance.paymentAccount')}</span>
          <span className="rz-row-value">
            {account.paymentAccountVisible
              ? (coverage?.paymentAccountName ?? '—')
              : t('finance.paymentNotVisible')}
          </span>
        </div>
        <div className="rz-row">
          <span className="rz-row-title">{t('finance.closingDay')}</span>
          <span className="rz-row-value">{account.closingDay ?? '—'}</span>
        </div>
        <div className="rz-row">
          <span className="rz-row-title">{t('finance.paymentDelay')}</span>
          <span className="rz-row-value">
            {account.paymentDelayDays != null ? `${account.paymentDelayDays}d` : '—'}
          </span>
        </div>
      </div>

      {latest && (
        <div className="rz-credit-latest" data-testid="credit-latest-statement">
          <div className="rz-credit-latest-head">
            <h3 className="rz-sub-title">{t('finance.statement')}</h3>
            <Badge size="sm">
              {latest.displayStatus === 'paid'
                ? t('finance.alreadyPaid')
                : latest.displayStatus === 'attention'
                  ? t('finance.needsAttention')
                  : latest.displayStatus === 'payment_overdue'
                    ? t('finance.paymentOverdue')
                    : latest.displayStatus === 'payment_due'
                      ? t('finance.paymentDue')
                      : t('finance.awaitingPayment')}
            </Badge>
            <span className="rz-credit-due">{formatMinor(latest.amountDueMinor)}</span>
            <span className="rz-row-meta">
              {t('finance.scheduledOn', { date: latest.scheduledPaymentDate })}
            </span>
          </div>
          {latest.status !== 'paid' && coverage?.paymentAccountVisible && (
            <p
              className="rz-credit-coverage"
              data-testid="credit-coverage-line"
              data-warn={(coverage.shortfallMinor ?? 0) > 0 ? 'true' : undefined}
            >
              {t('finance.paymentCoverage')}: {formatMinor(coverage.paymentAccountBalanceMinor ?? 0)} −{' '}
              {formatMinor(coverage.amountDueMinor)}
              {coverage.earlierObligationsMinor > 0 &&
                ` − ${formatMinor(coverage.earlierObligationsMinor)} (${t('finance.earlierObligations')})`}{' '}
              ={' '}
              {(coverage.shortfallMinor ?? 0) > 0
                ? t('finance.shortBy', { amount: formatMinor(coverage.shortfallMinor ?? 0) })
                : `${formatMinor(coverage.projectedRemainingMinor ?? 0)} · ${t('finance.fullyCovered')}`}
            </p>
          )}
          {latest.status !== 'paid' && !coverage?.paymentAccountVisible && (
            <p className="rz-panel-sub">{t('finance.paymentNotVisible')}</p>
          )}
        </div>
      )}

      <div className="rz-credit-statements">
        <h3 className="rz-sub-title">{t('finance.statements')}</h3>
        {statements.length === 0 ? (
          <p className="rz-panel-sub">—</p>
        ) : (
          <div className="rz-list">
            {[...statements].reverse().map((s) => (
              <div
                className="rz-row rz-credit-statement-row"
                key={s.id}
                data-testid="credit-statement-row"
              >
                <div className="rz-row-main">
                  <span className="rz-row-title">{s.effectiveCloseDate}</span>
                  <span className="rz-row-meta">
                    {formatMinor(s.amountDueMinor)}
                    {s.hasInconsistency && (
                      <Badge color="yellow" size="xs" ml={6}>
                        !
                      </Badge>
                    )}
                  </span>
                </div>
                <div className="rz-credit-statement-side">
                  <Badge size="sm">{s.displayStatus}</Badge>
                  <Button
                    size="compact-xs"
                    variant="subtle"
                    onClick={() => onOpenStatement(s.id)}
                    data-testid="credit-statement-view"
                  >
                    {t('finance.viewStatement')}
                  </Button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}

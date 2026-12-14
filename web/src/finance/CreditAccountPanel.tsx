import { useCallback, useEffect, useState } from 'react';
import { Alert, Badge, Button, Card, Group, Progress, Stack, Table, Text } from '@mantine/core';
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
    <Card withBorder padding="lg" radius="lg" data-testid="credit-panel" mt="sm">
      <Stack gap="sm">
        <Group justify="space-between">
          <Text fw={600}>{t('finance.creditDetails')}</Text>
          <Group>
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
          </Group>
        </Group>

        {overLimit > 0 && (
          <Alert color="red" data-testid="credit-over-limit">
            {t('finance.overLimit', { amount: formatMinor(overLimit) })}
          </Alert>
        )}

        <Table>
          <Table.Tbody>
            <Table.Tr>
              <Table.Td>{t('finance.creditLimit')}</Table.Td>
              <Table.Td ta="right">{formatMinor(limit)}</Table.Td>
            </Table.Tr>
            <Table.Tr>
              <Table.Td>{t('finance.outstanding')}</Table.Td>
              <Table.Td ta="right" data-testid="credit-outstanding">
                {formatMinor(outstanding)}
              </Table.Td>
            </Table.Tr>
            <Table.Tr>
              <Table.Td>{t('finance.availableCredit')}</Table.Td>
              <Table.Td ta="right" data-testid="credit-available">
                {formatMinor(available)}
              </Table.Td>
            </Table.Tr>
            <Table.Tr>
              <Table.Td>
                {t('finance.usedCredit')} ({utilization}%)
              </Table.Td>
              <Table.Td ta="right">
                <Progress value={utilization} size="sm" color={overLimit > 0 ? 'red' : undefined} />
              </Table.Td>
            </Table.Tr>
            <Table.Tr>
              <Table.Td>{t('finance.unbilledActivity')}</Table.Td>
              <Table.Td ta="right" data-testid="credit-unbilled">
                {ov ? (
                  <>
                    {formatMinor(ov.unbilledChargesMinor)}
                    {ov.unbilledCreditsMinor > 0 && (
                      <Text span c="dimmed" size="sm">
                        {' '}
                        (−{formatMinor(ov.unbilledCreditsMinor)})
                      </Text>
                    )}
                  </>
                ) : (
                  '—'
                )}
              </Table.Td>
            </Table.Tr>
            <Table.Tr>
              <Table.Td>{t('finance.nextClose')}</Table.Td>
              <Table.Td ta="right">{ov?.nextCloseDate ?? fallbackNextClose ?? '—'}</Table.Td>
            </Table.Tr>
            <Table.Tr>
              <Table.Td>{t('finance.nextPayment')}</Table.Td>
              <Table.Td ta="right">
                {latest && latest.status !== 'paid'
                  ? `${formatMinor(latest.amountDueMinor)} · ${latest.scheduledPaymentDate}`
                  : (ov?.nextScheduledPaymentDate ?? fallbackNextPay ?? '—')}
              </Table.Td>
            </Table.Tr>
            <Table.Tr>
              <Table.Td>{t('finance.paymentAccount')}</Table.Td>
              <Table.Td ta="right">
                {account.paymentAccountVisible
                  ? (coverage?.paymentAccountName ?? '—')
                  : t('finance.paymentNotVisible')}
              </Table.Td>
            </Table.Tr>
            <Table.Tr>
              <Table.Td>
                {t('finance.closingDay')} · {t('finance.paymentDelay')}
              </Table.Td>
              <Table.Td ta="right">
                {account.closingDay ?? '—'} · {account.paymentDelayDays ?? '—'}d
              </Table.Td>
            </Table.Tr>
          </Table.Tbody>
        </Table>

        {latest && (
          <Stack gap={4} data-testid="credit-latest-statement">
            <Group gap="xs">
              <Text fw={600} size="sm">
                {t('finance.statement')}
              </Text>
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
              <Text size="sm">{formatMinor(latest.amountDueMinor)}</Text>
              <Text size="sm" c="dimmed">
                {t('finance.scheduledOn', { date: latest.scheduledPaymentDate })}
              </Text>
            </Group>
            {latest.status !== 'paid' && coverage?.paymentAccountVisible && (
              <Text size="sm" c={(coverage.shortfallMinor ?? 0) > 0 ? 'red' : 'dimmed'} data-testid="credit-coverage-line">
                {t('finance.paymentCoverage')}: {formatMinor(coverage.paymentAccountBalanceMinor ?? 0)} −{' '}
                {formatMinor(coverage.amountDueMinor)}
                {coverage.earlierObligationsMinor > 0 &&
                  ` − ${formatMinor(coverage.earlierObligationsMinor)} (${t('finance.earlierObligations')})`}{' '}
                ={' '}
                {(coverage.shortfallMinor ?? 0) > 0
                  ? t('finance.shortBy', { amount: formatMinor(coverage.shortfallMinor ?? 0) })
                  : `${formatMinor(coverage.projectedRemainingMinor ?? 0)} · ${t('finance.fullyCovered')}`}
              </Text>
            )}
            {latest.status !== 'paid' && !coverage?.paymentAccountVisible && (
              <Text size="sm" c="dimmed">
                {t('finance.paymentNotVisible')}
              </Text>
            )}
          </Stack>
        )}

        <Stack gap={4}>
          <Text fw={600} size="sm">
            {t('finance.statements')}
          </Text>
          {statements.length === 0 ? (
            <Text size="sm" c="dimmed">
              —
            </Text>
          ) : (
            [...statements].reverse().map((s) => (
              <Group key={s.id} justify="space-between" data-testid="credit-statement-row">
                <Text size="sm">
                  {s.effectiveCloseDate} · {formatMinor(s.amountDueMinor)}
                  {s.hasInconsistency && (
                    <Badge color="yellow" size="xs" ml={6}>
                      !
                    </Badge>
                  )}
                </Text>
                <Group gap="xs">
                  <Badge size="sm">{s.displayStatus}</Badge>
                  <Button
                    size="compact-xs"
                    variant="subtle"
                    onClick={() => onOpenStatement(s.id)}
                    data-testid="credit-statement-view"
                  >
                    {t('finance.viewStatement')}
                  </Button>
                </Group>
              </Group>
            ))
          )}
        </Stack>
      </Stack>
    </Card>
  );
}

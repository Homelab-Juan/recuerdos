import { useEffect, useMemo, useState } from 'react';
import { Alert, Badge, Button, Group, Select, Stack, Table, Text } from '@mantine/core';
import { t } from '../copy/en';
import { Sheet } from '../shell/Sheet';
import {
  FinanceApiError,
  adjustStatementCutoff,
  getCreditStatementDetail,
  settleCreditStatement,
  type FinanceStatementDetail,
} from './api';
import { formatMinor } from './money';
import { errText, randomKey, run, type PanelCtx } from './panelActions';

/**
 * Statement detail & cutoff editor (M11). Reads the server's
 * snapshot membership (items never move retroactively), shows the
 * proposed cutoff with a before/after preview computed from the
 * candidate pool, and only then confirms the change. Paid
 * statements render locked. Settlement is the explicit pay-now /
 * retry action; insufficient funds surfaces the exact shortfall.
 */
function totalsOf(amounts: number[]): { charges: number; credits: number; due: number } {
  let charges = 0;
  let credits = 0;
  for (const a of amounts) {
    if (a < 0) charges += -a;
    else credits += a;
  }
  return { charges, credits, due: Math.max(0, charges - credits) };
}

export function StatementSheet({
  ctx,
  opened,
  onClose,
  statementId,
  online,
}: {
  ctx: PanelCtx;
  opened: boolean;
  onClose: () => void;
  statementId: string | null;
  online: boolean;
}) {
  const [detail, setDetail] = useState<FinanceStatementDetail | null>(null);
  const [selected, setSelected] = useState<string>('');
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);

  const load = async (id: string) => {
    try {
      const d = await getCreditStatementDetail(id);
      setDetail(d);
      setSelected(d.statement.cutoffTransactionId ?? '');
      setConfirming(false);
    } catch (e) {
      ctx.fail(errText(e));
    }
  };

  useEffect(() => {
    if (opened && statementId) void load(statementId);
  }, [opened, statementId]);

  const st = detail?.statement;
  const preview = useMemo(() => {
    if (!detail) return null;
    if (selected === '') return totalsOf([]);
    const idx = detail.cutoffCandidates.findIndex((c) => c.id === selected);
    if (idx < 0) return null;
    return totalsOf(detail.cutoffCandidates.slice(0, idx + 1).map((c) => c.amountMinor));
  }, [detail, selected]);

  const cutoffChanged = !!st && selected !== (st.cutoffTransactionId ?? '');

  const applyCutoff = async () => {
    if (!st || busy) return;
    setBusy(true);
    const ok = await run(
      ctx,
      async () => {
        const d = await adjustStatementCutoff(
          st.id,
          { lastIncludedTransactionId: selected, expectedRevision: st.revision },
          randomKey(),
        );
        setDetail(d);
        setSelected(d.statement.cutoffTransactionId ?? '');
        setConfirming(false);
      },
      t('finance.cutoffDone'),
    );
    setBusy(false);
    if (!ok && statementId) void load(statementId);
  };

  const settle = async () => {
    if (!st || busy) return;
    setBusy(true);
    try {
      await settleCreditStatement(st.id, randomKey());
      ctx.notify(t('finance.settleDone'));
      await ctx.refresh();
      if (statementId) void load(statementId);
    } catch (e) {
      if (e instanceof FinanceApiError && e.code === 'insufficient_funds') {
        const short = typeof e.details?.shortfallMinor === 'number' ? e.details.shortfallMinor : 0;
        ctx.fail(t('finance.settleShortfall', { amount: formatMinor(short) }));
      } else {
        ctx.fail(errText(e));
      }
      if (statementId) void load(statementId);
    } finally {
      setBusy(false);
    }
  };

  const paid = st?.status === 'paid';
  const coverage = detail?.coverage;

  const footer = (
    <Group justify="flex-end">
      <Button variant="subtle" onClick={onClose}>
        {t('common.cancel')}
      </Button>
      {st && !paid && (
        <Button
          onClick={() => void settle()}
          disabled={busy || !online}
          loading={busy}
          data-testid="statement-settle-btn"
          style={{ backgroundColor: 'var(--rz-accent)', color: 'var(--rz-accent-fg)' }}
        >
          {st.status === 'attention' ? t('finance.retryPayment') : t('finance.payNow')}
        </Button>
      )}
    </Group>
  );

  return (
    <Sheet opened={opened} onClose={onClose} title={t('finance.statement')} testId="statement-sheet" footer={footer}>
      <Stack gap="sm">
        {!online && (
          <Text size="sm" c="dimmed" data-testid="statement-offline-hint">
            {t('finance.onlineOnlyHint')}
          </Text>
        )}
        {!st || !detail ? (
          <Text c="dimmed" size="sm">
            Loading…
          </Text>
        ) : (
          <>
            <Group gap="xs">
              <Badge data-testid="statement-status">
                {st.displayStatus === 'paid'
                  ? t('finance.alreadyPaid')
                  : st.displayStatus === 'attention'
                    ? t('finance.needsAttention')
                    : st.displayStatus === 'payment_overdue'
                      ? t('finance.paymentOverdue')
                      : st.displayStatus === 'payment_due'
                        ? t('finance.paymentDue')
                        : t('finance.awaitingPayment')}
              </Badge>
              <Text size="sm" c="dimmed">
                {t('finance.scheduledOn', { date: st.scheduledPaymentDate })}
              </Text>
              {st.settledAt && (
                <Text size="sm" c="dimmed" data-testid="statement-settled-at">
                  {t('finance.settledOn', { date: st.settledAt.slice(0, 10) })}
                </Text>
              )}
            </Group>

            {st.hasInconsistency && (
              <Alert color="yellow" data-testid="statement-inconsistency">
                {t('finance.inconsistencyWarning')}
              </Alert>
            )}
            {paid && (
              <Alert color="blue" data-testid="statement-immutable">
                {t('finance.statementImmutable')}
              </Alert>
            )}

            <Table>
              <Table.Tbody>
                <Table.Tr>
                  <Table.Td>{t('finance.openingCarried')}</Table.Td>
                  <Table.Td ta="right">{formatMinor(st.openingBalanceMinor)}</Table.Td>
                </Table.Tr>
                <Table.Tr>
                  <Table.Td>{t('finance.charges')}</Table.Td>
                  <Table.Td ta="right">{formatMinor(st.chargesMinor)}</Table.Td>
                </Table.Tr>
                <Table.Tr>
                  <Table.Td>{t('finance.credits')}</Table.Td>
                  <Table.Td ta="right">−{formatMinor(st.creditsMinor)}</Table.Td>
                </Table.Tr>
                <Table.Tr>
                  <Table.Td fw={600}>{t('finance.amountDue')}</Table.Td>
                  <Table.Td ta="right" fw={600} data-testid="statement-due">
                    {formatMinor(st.amountDueMinor)}
                  </Table.Td>
                </Table.Tr>
                <Table.Tr>
                  <Table.Td>{t('finance.paymentAccount')}</Table.Td>
                  <Table.Td ta="right">
                    {st.paymentAccountVisible
                      ? (st.paymentAccountName ?? '')
                      : t('finance.paymentNotVisible')}
                  </Table.Td>
                </Table.Tr>
              </Table.Tbody>
            </Table>

            {coverage?.paymentAccountVisible && !paid && (
              <Stack gap={4} data-testid="statement-coverage">
                <Text fw={600} size="sm">
                  {t('finance.paymentCoverage')}
                </Text>
                <Table>
                  <Table.Tbody>
                    <Table.Tr>
                      <Table.Td>{t('finance.linkedBalance', { account: coverage.paymentAccountName ?? '' })}</Table.Td>
                      <Table.Td ta="right">{formatMinor(coverage.paymentAccountBalanceMinor)}</Table.Td>
                    </Table.Tr>
                    {coverage.earlierObligationsMinor > 0 && (
                      <Table.Tr>
                        <Table.Td>{t('finance.earlierObligations')}</Table.Td>
                        <Table.Td ta="right">−{formatMinor(coverage.earlierObligationsMinor)}</Table.Td>
                      </Table.Tr>
                    )}
                    <Table.Tr>
                      <Table.Td>{t('finance.amountDue')}</Table.Td>
                      <Table.Td ta="right">−{formatMinor(coverage.amountDueMinor)}</Table.Td>
                    </Table.Tr>
                    <Table.Tr>
                      <Table.Td fw={600}>
                        {coverage.shortfallMinor > 0
                          ? t('finance.shortBy', { amount: formatMinor(coverage.shortfallMinor) })
                          : t('finance.remainingAfterPayment')}
                      </Table.Td>
                      <Table.Td ta="right" fw={600}>
                        {coverage.shortfallMinor > 0
                          ? formatMinor(coverage.shortfallMinor)
                          : formatMinor(coverage.projectedRemainingMinor)}
                      </Table.Td>
                    </Table.Tr>
                  </Table.Tbody>
                </Table>
                <Text size="sm" c={coverage.shortfallMinor > 0 ? 'red' : 'dimmed'}>
                  {coverage.shortfallMinor > 0
                    ? t('finance.shortBy', { amount: formatMinor(coverage.shortfallMinor) })
                    : t('finance.fullyCovered')}
                </Text>
              </Stack>
            )}

            <Stack gap={4}>
              <Text fw={600} size="sm">
                {t('finance.includedTransactions')}
              </Text>
              {detail.items.length === 0 ? (
                <Text size="sm" c="dimmed">
                  —
                </Text>
              ) : (
                detail.items.map((it) => (
                  <Group key={it.transactionId} justify="space-between" data-testid="statement-item">
                    <Text size="sm">
                      {it.transactionDate} · {it.description || '—'}
                      {it.liveMismatch && (
                        <Badge color="yellow" size="xs" ml={6}>
                          {it.liveVoided ? 'voided' : 'changed'}
                        </Badge>
                      )}
                    </Text>
                    <Text size="sm">{formatMinor(it.amountMinor)}</Text>
                  </Group>
                ))
              )}
            </Stack>

            {!paid && detail.carriedForward.length > 0 && (
              <Stack gap={4}>
                <Text fw={600} size="sm">
                  {t('finance.carriedForward')}
                </Text>
                {detail.carriedForward.map((tx) => (
                  <Group key={tx.id} justify="space-between">
                    <Text size="sm" c="dimmed">
                      {tx.transactionDate} · {tx.description || '—'}
                    </Text>
                    <Text size="sm" c="dimmed">
                      {formatMinor(tx.amountMinor)}
                    </Text>
                  </Group>
                ))}
              </Stack>
            )}

            {!paid && (
              <Stack gap="xs" data-testid="cutoff-editor">
                <Select
                  label={t('finance.lastIncluded')}
                  value={selected}
                  onChange={(v) => {
                    setSelected(v ?? '');
                    setConfirming(false);
                  }}
                  data-testid="cutoff-select"
                  data={[
                    { value: '', label: t('finance.noTransactionsIncluded') },
                    ...detail.cutoffCandidates.map((c) => ({
                      value: c.id,
                      label: `${c.transactionDate} · ${c.description || '—'} · ${formatMinor(c.amountMinor)}`,
                    })),
                  ]}
                />
                {cutoffChanged && preview && (
                  <>
                    <Alert color="yellow" data-testid="cutoff-preview">
                      {t('finance.cutoffConfirm', {
                        before: formatMinor(st.amountDueMinor),
                        after: formatMinor(preview.due),
                      })}
                    </Alert>
                    {confirming ? (
                      <Group justify="flex-end">
                        <Button variant="subtle" onClick={() => setConfirming(false)}>
                          {t('common.cancel')}
                        </Button>
                        <Button
                          color="yellow"
                          onClick={() => void applyCutoff()}
                          disabled={busy || !online}
                          loading={busy}
                          data-testid="cutoff-confirm-btn"
                        >
                          {t('finance.changeCutoff')}
                        </Button>
                      </Group>
                    ) : (
                      <Group justify="flex-end">
                        <Button
                          variant="light"
                          color="yellow"
                          onClick={() => setConfirming(true)}
                          data-testid="cutoff-change-btn"
                        >
                          {t('finance.changeCutoff')}
                        </Button>
                      </Group>
                    )}
                  </>
                )}
              </Stack>
            )}
          </>
        )}
      </Stack>
    </Sheet>
  );
}

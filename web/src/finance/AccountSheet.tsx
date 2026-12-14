import { useEffect, useRef, useState } from 'react';
import { Button, Group, NumberInput, Select, Stack, Switch, Text, TextInput } from '@mantine/core';
import { t } from '../copy/en';
import { Sheet } from '../shell/Sheet';
import {
  createAccount,
  updateAccount,
  type CreateAccountInput,
  type FinanceAccount,
  type UpdateAccountInput,
} from './api';
import { parseAmountToMinor } from './money';
import { errText, randomKey, run, type PanelCtx } from './panelActions';

/**
 * Account sheet (redesign task 13; M11 credit extension): create
 * mode (name, type, visibility, opening balance, and — for credit
 * accounts — limit, linked payment account, closing day, payment
 * delay, auto-settle) and edit mode (name only for asset accounts;
 * name + billing settings for credit accounts). Administration is
 * online-only (FINDINGS §11 Step 0 determination): when offline the
 * Save action is disabled with an inline explanation and nothing is
 * queued. Create keeps the capture-and-rotate idempotency-key
 * discipline. The server re-validates the credit configuration
 * (eligible payment account, ranges) — this form only mirrors it.
 */
function minorToInput(minor: number): string {
  const sign = minor < 0 ? '-' : '';
  const digits = String(Math.abs(minor)).padStart(3, '0');
  return `${sign}${digits.slice(0, -2)}.${digits.slice(-2)}`;
}

const CLOSING_DAYS = Array.from({ length: 31 }, (_, i) => ({
  value: String(i + 1),
  label: String(i + 1),
}));

export function AccountSheet({
  ctx,
  opened,
  onClose,
  account,
  online,
  accounts = [],
}: {
  ctx: PanelCtx;
  opened: boolean;
  onClose: () => void;
  /** null = create mode; otherwise edit this account. */
  account: FinanceAccount | null;
  online: boolean;
  /** All visible accounts, for the payment-account selector. */
  accounts?: FinanceAccount[];
}) {
  const [name, setName] = useState('');
  const [type, setType] = useState<string>('checking');
  const [visibility, setVisibility] = useState<string>('shared');
  const [opening, setOpening] = useState('');
  const [creditLimit, setCreditLimit] = useState('');
  const [paymentAccountId, setPaymentAccountId] = useState<string>('');
  const [closingDay, setClosingDay] = useState<string>('26');
  const [paymentDelay, setPaymentDelay] = useState<number | string>(5);
  const [autoSettle, setAutoSettle] = useState(true);
  const [submitBusy, setSubmitBusy] = useState(false);
  const idemKey = useRef(randomKey());

  const isCredit = account ? account.type === 'credit' : type === 'credit';
  const editingCredit = account?.type === 'credit';

  useEffect(() => {
    if (!opened) return;
    setName(account?.name ?? '');
    setType(account?.type ?? 'checking');
    setVisibility(account?.visibility ?? 'shared');
    setOpening('');
    setCreditLimit(
      account?.creditLimitMinor != null ? minorToInput(account.creditLimitMinor) : '',
    );
    setPaymentAccountId(account?.paymentAccountVisible ? (account.paymentAccountId ?? '') : '');
    setClosingDay(String(account?.closingDay ?? 26));
    setPaymentDelay(account?.paymentDelayDays ?? 5);
    setAutoSettle(account?.autoSettle ?? true);
    setSubmitBusy(false);
  }, [opened, account]);

  const paymentOptions = accounts
    .filter((a) => a.type !== 'credit' && !a.archivedAt && a.id !== account?.id)
    .map((a) => ({ value: a.id, label: a.name }));

  const parseCreditFields = (): Pick<CreateAccountInput, 'creditLimitMinor' | 'paymentAccountId' | 'closingDay' | 'paymentDelayDays' | 'autoSettle'> | null => {
    let limitMinor: number;
    try {
      limitMinor = parseAmountToMinor(creditLimit);
    } catch (e) {
      ctx.fail(errText(e));
      return null;
    }
    if (limitMinor <= 0) {
      ctx.fail('Credit limit must be more than zero.');
      return null;
    }
    const day = Number(closingDay);
    if (!Number.isInteger(day) || day < 1 || day > 31) {
      ctx.fail('Closing day must be between 1 and 31.');
      return null;
    }
    const delay = typeof paymentDelay === 'string' ? Number(paymentDelay) : paymentDelay;
    if (!Number.isInteger(delay) || delay < 0 || delay > 60) {
      ctx.fail('Payment delay must be between 0 and 60 calendar days.');
      return null;
    }
    return {
      creditLimitMinor: limitMinor,
      paymentAccountId: paymentAccountId || undefined,
      closingDay: day,
      paymentDelayDays: delay,
      autoSettle,
    };
  };

  const submit = async () => {
    if (submitBusy || !online) return;
    if (account) {
      const input: UpdateAccountInput = {
        name: name.trim(),
        expectedRevision: account.revision,
      };
      if (editingCredit) {
        const fields = parseCreditFields();
        if (!fields) return;
        input.creditLimitMinor = fields.creditLimitMinor;
        input.closingDay = fields.closingDay;
        input.paymentDelayDays = fields.paymentDelayDays;
        input.autoSettle = fields.autoSettle;
        // A payment account the viewer cannot see stays as-is
        // server-side; it is never echoed back into the form.
        if (account.paymentAccountVisible) {
          if (!fields.paymentAccountId) {
            ctx.fail('Choose a payment account.');
            return;
          }
          input.paymentAccountId = fields.paymentAccountId;
        }
      }
      const ok = await run(ctx, () => updateAccount(account.id, input), 'Account saved.');
      if (ok) onClose();
      return;
    }
    let openingMinor: number;
    try {
      openingMinor = opening.trim() === '' ? 0 : parseAmountToMinor(opening);
    } catch (e) {
      ctx.fail(errText(e));
      return;
    }
    const input: CreateAccountInput = {
      name: name.trim(),
      type: type as FinanceAccount['type'],
      visibility: visibility as FinanceAccount['visibility'],
      openingBalanceMinor: openingMinor,
    };
    if (type === 'credit') {
      const fields = parseCreditFields();
      if (!fields) return;
      if (!fields.paymentAccountId) {
        ctx.fail('Choose a payment account.');
        return;
      }
      Object.assign(input, fields);
    }
    const key = idemKey.current;
    idemKey.current = randomKey();
    setSubmitBusy(true);
    try {
      const ok = await run(ctx, () => createAccount(input, key), 'Account created.');
      if (ok) onClose();
    } finally {
      setSubmitBusy(false);
    }
  };

  const creditFields = (
    <>
      <TextInput
        label={t('finance.creditLimit')}
        value={creditLimit}
        onChange={(e) => setCreditLimit(e.currentTarget.value)}
        placeholder="1.000,00"
        data-testid="credit-limit"
      />
      {account && editingCredit && !account.paymentAccountVisible ? (
        <Text size="sm" c="dimmed" data-testid="credit-payment-not-visible">
          {t('finance.paymentNotVisible')}
        </Text>
      ) : (
        <Select
          label={t('finance.paymentAccount')}
          description={t('finance.paymentAccountHint')}
          value={paymentAccountId || null}
          onChange={(v) => setPaymentAccountId(v ?? '')}
          data={paymentOptions}
          data-testid="credit-payment-account"
          placeholder={t('finance.chooseAccount')}
        />
      )}
      <Select
        label={t('finance.closingDay')}
        description={t('finance.weekendRule')}
        value={closingDay}
        onChange={(v) => setClosingDay(v ?? '26')}
        data={CLOSING_DAYS}
        data-testid="credit-closing-day"
      />
      <NumberInput
        label={t('finance.paymentDelay')}
        value={paymentDelay}
        onChange={setPaymentDelay}
        min={0}
        max={60}
        step={1}
        data-testid="credit-payment-delay"
      />
      <Switch
        label={t('finance.autoSettle')}
        checked={autoSettle}
        onChange={(e) => setAutoSettle(e.currentTarget.checked)}
        data-testid="credit-auto-settle"
      />
    </>
  );

  const footer = (
    <Group justify="flex-end">
      <Button variant="subtle" onClick={onClose}>
        {t('common.cancel')}
      </Button>
      <Button
        onClick={() => void submit()}
        disabled={!name.trim() || submitBusy || !online}
        loading={submitBusy}
        data-testid={account ? 'rename-account-btn' : 'create-account-btn'}
        style={{ backgroundColor: 'var(--rz-accent)', color: 'var(--rz-accent-fg)' }}
      >
        {account ? t('common.save') : t('finance.createAccount')}
      </Button>
    </Group>
  );

  return (
    <Sheet
      opened={opened}
      onClose={onClose}
      title={account ? (editingCredit ? t('finance.creditDetails') : t('finance.rename')) : t('finance.newAccount')}
      testId="account-sheet"
      footer={footer}
    >
      <Stack gap="sm">
        {!online && (
          <Text size="sm" c="dimmed" data-testid="account-sheet-offline-hint">
            {t('finance.onlineOnlyHint')}
          </Text>
        )}
        <TextInput
          label={t('finance.accountName')}
          value={name}
          onChange={(e) => setName(e.currentTarget.value)}
        />
        {!account && (
          <>
            <Select
              label={t('finance.type')}
              value={type}
              onChange={(v) => setType(v ?? 'checking')}
              data-testid="account-type"
              data={[
                { value: 'checking', label: t('finance.checking') },
                { value: 'savings', label: t('finance.savings') },
                { value: 'cash', label: t('finance.cash') },
                { value: 'credit', label: t('finance.credit') },
              ]}
            />
            <Select
              label={t('finance.visibility')}
              data-testid="account-visibility"
              value={visibility}
              onChange={(v) => setVisibility(v ?? 'shared')}
              data={[
                { value: 'shared', label: t('finance.sharedBoth') },
                { value: 'private', label: t('finance.privateOnly') },
              ]}
            />
            <TextInput
              label={t('finance.openingBalance')}
              value={opening}
              onChange={(e) => setOpening(e.currentTarget.value)}
              placeholder="0,00"
              description={type === 'credit' ? t('finance.openingCreditHint') : undefined}
            />
          </>
        )}
        {isCredit && creditFields}
      </Stack>
    </Sheet>
  );
}

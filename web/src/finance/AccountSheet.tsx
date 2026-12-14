import { useEffect, useRef, useState } from 'react';
import { Button, Group, Select, Stack, Text, TextInput } from '@mantine/core';
import { t } from '../copy/en';
import { Sheet } from '../shell/Sheet';
import {
  createAccount,
  updateAccount,
  type FinanceAccount,
} from './api';
import { parseAmountToMinor } from './money';
import { errText, randomKey, run, type PanelCtx } from './panelActions';

/**
 * Account sheet (redesign task 13): create mode (name, type,
 * visibility, opening balance) and rename mode (name only — the
 * existing API path edits nothing else). Administration is
 * online-only (FINDINGS §11 Step 0 determination): when offline the
 * Save action is disabled with an inline explanation and nothing is
 * queued. Create keeps the former inline form's capture-and-rotate
 * idempotency-key discipline.
 */
export function AccountSheet({
  ctx,
  opened,
  onClose,
  account,
  online,
}: {
  ctx: PanelCtx;
  opened: boolean;
  onClose: () => void;
  /** null = create mode; otherwise rename this account. */
  account: FinanceAccount | null;
  online: boolean;
}) {
  const [name, setName] = useState('');
  const [type, setType] = useState<string>('checking');
  const [visibility, setVisibility] = useState<string>('shared');
  const [opening, setOpening] = useState('');
  const [submitBusy, setSubmitBusy] = useState(false);
  const idemKey = useRef(randomKey());

  useEffect(() => {
    if (!opened) return;
    setName(account?.name ?? '');
    setType(account?.type ?? 'checking');
    setVisibility(account?.visibility ?? 'shared');
    setOpening('');
    setSubmitBusy(false);
  }, [opened, account]);

  const submit = async () => {
    if (submitBusy || !online) return;
    if (account) {
      const ok = await run(
        ctx,
        () => updateAccount(account.id, name.trim(), account.revision),
        'Account renamed.',
      );
      if (ok) onClose();
      return;
    }
    let openingMinor = 0;
    try {
      openingMinor = opening.trim() === '' ? 0 : parseAmountToMinor(opening);
    } catch (e) {
      ctx.fail(errText(e));
      return;
    }
    const key = idemKey.current;
    idemKey.current = randomKey();
    setSubmitBusy(true);
    try {
      const ok = await run(
        ctx,
        () =>
          createAccount(
            {
              name: name.trim(),
              type: type as FinanceAccount['type'],
              visibility: visibility as FinanceAccount['visibility'],
              openingBalanceMinor: openingMinor,
            },
            key,
          ),
        'Account created.',
      );
      if (ok) onClose();
    } finally {
      setSubmitBusy(false);
    }
  };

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
      title={account ? t('finance.rename') : t('finance.newAccount')}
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
              data={[
                { value: 'checking', label: t('finance.checking') },
                { value: 'savings', label: t('finance.savings') },
                { value: 'cash', label: t('finance.cash') },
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
            />
          </>
        )}
      </Stack>
    </Sheet>
  );
}

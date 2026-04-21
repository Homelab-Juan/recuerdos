import { useMemo, useState } from 'react';
import { ScrollView, View } from 'react-native';

import { useCachedQuery } from '@/hooks/useCachedQuery';
import { t } from '@/i18n';
import { api, type Id } from '@/lib/convex/queries';
import { Body, Button, Caption, Input, ThemedCard, ThemedFrame, TitleL, TitleM } from '@/ui/components';
import { Screen, Stack } from '@/ui/layout';
import { useTheme } from '@/ui/theme';

import { useAccounts, useFinanceDashboard, useFinanceScope, useTransactions } from './hooks';
import type { FinanceScope, FinanceTransactionKind } from './types/finance.types';

const KINDS: readonly FinanceTransactionKind[] = ['income', 'expense', 'transfer', 'loan_payment', 'saving'];
const SCOPES: readonly FinanceScope[] = ['personal', 'group', 'all'];

function toDayKey(date: Date): string {
  const yyyy = date.getFullYear();
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  const dd = String(date.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

function formatEUR(value: number): string {
  return new Intl.NumberFormat('es-ES', {
    style: 'currency',
    currency: 'EUR',
    maximumFractionDigits: 2,
  }).format(value);
}

export function FinanceScreen() {
  const { colors } = useTheme();
  const { scope, groupId, setScope, setGroupId, groups, hasGroups, getScopeQueryParams } = useFinanceScope();
  const scopeQueryParams = useMemo(() => getScopeQueryParams(), [getScopeQueryParams]);
  const availableScopes = useMemo(
    () => (hasGroups ? SCOPES : SCOPES.filter((item) => item !== 'group')),
    [hasGroups],
  );

  const { monthKey, dashboard, breakdown, plannedVsActual } = useFinanceDashboard();
  const accounts = useAccounts();
  const categories = useCachedQuery(api.finance.listCategories, scopeQueryParams);
  const { transactions, createTransaction, updateTransaction, softDeleteTransaction } = useTransactions({ monthKey });

  const [editingId, setEditingId] = useState<Id<'trackerEvents'> | null>(null);
  const [dayKey, setDayKey] = useState(toDayKey(new Date()));
  const [kind, setKind] = useState<FinanceTransactionKind>('expense');
  const [accountId, setAccountId] = useState<Id<'trackerItems'> | undefined>(undefined);
  const [categoryId, setCategoryId] = useState<Id<'trackerItems'> | undefined>(undefined);
  const [amountText, setAmountText] = useState('');
  const [toAccountId, setToAccountId] = useState<Id<'trackerItems'> | undefined>(undefined);
  const [loanId, setLoanId] = useState<Id<'trackerItems'> | undefined>(undefined);
  const [savingId, setSavingId] = useState<Id<'trackerItems'> | undefined>(undefined);
  const [splitGroupId, setSplitGroupId] = useState('');
  const [receiptPath, setReceiptPath] = useState('');

  const categoryMap = useMemo(() => {
    const map = new Map<string, string>();
    (categories ?? []).forEach((category) => {
      map.set(category.id, category.name);
    });
    return map;
  }, [categories]);

  const accountMap = useMemo(() => {
    const map = new Map<string, string>();
    (accounts ?? []).forEach((account) => {
      map.set(account.id, account.name);
    });
    return map;
  }, [accounts]);

  const leafCategories = useMemo(() => (categories ?? []).filter((item) => item.isLeaf), [categories]);

  const onSubmit = async () => {
    const amount = Number.parseFloat(amountText.replace(',', '.'));
    if (!accountId || !categoryId || !Number.isFinite(amount) || amount <= 0) {
      return;
    }

    const payload = {
      groupId: scopeQueryParams.scope === 'group' ? scopeQueryParams.groupId : undefined,
      dayKey,
      accountId,
      amount,
      categoryId,
      kind,
      ...(kind === 'transfer' && toAccountId ? { toAccountId } : {}),
      ...(kind === 'loan_payment' && loanId ? { loanId } : {}),
      ...(kind === 'saving' && savingId ? { savingId } : {}),
      ...(splitGroupId.trim() ? { splitGroupId: splitGroupId.trim() } : {}),
      ...(receiptPath.trim() ? { receiptPath: receiptPath.trim() } : {}),
    };

    if (editingId) {
      await updateTransaction({ transactionId: editingId, ...payload });
    } else {
      await createTransaction(payload);
    }

    setEditingId(null);
    setAmountText('');
    setSplitGroupId('');
    setReceiptPath('');
  };

  const summary = dashboard?.summary;
  const balances = dashboard?.accounts;
  const loans = dashboard?.loans;
  const savings = dashboard?.savings;

  return (
    <Screen scrollable>
      <Stack space={16}>
        <View>
          <TitleL>{t('finance.title')}</TitleL>
          <Body color="subtext">{t('finance.subtitle').replace('{month}', monthKey)}</Body>
        </View>

        <ThemedCard>
          <Stack space={12}>
            <TitleM>{t('finance.scope_title')}</TitleM>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
              {availableScopes.map((item) => (
                <Button
                  key={item}
                  label={t(`finance.scope_${item}`)}
                  variant={scope === item ? 'primary' : 'secondary'}
                  fullWidth={false}
                  onPress={() => setScope(item)}
                />
              ))}
            </View>

            {scope === 'group' && hasGroups ? (
              <>
                <Caption color="subtext">{t('finance.group_selector')}</Caption>
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                  {(groups ?? []).map((group) => (
                    <Button
                      key={group.id}
                      label={group.name}
                      variant={groupId === group.id ? 'primary' : 'secondary'}
                      fullWidth={false}
                      onPress={() => setGroupId(group.id)}
                    />
                  ))}
                </View>
              </>
            ) : null}
          </Stack>
        </ThemedCard>

        <ThemedFrame>
          <Stack space={8}>
            <TitleM>{t('finance.dashboard')}</TitleM>
            <Body>{t('finance.current_balance')}: {formatEUR(balances?.netWorth ?? 0)}</Body>
            <Body>{t('finance.monthly_net')}: {formatEUR(summary?.netBalance ?? 0)}</Body>
            <Body>{t('finance.income')}: {formatEUR(summary?.income ?? 0)}</Body>
            <Body>{t('finance.expense')}: {formatEUR(summary?.expense ?? 0)}</Body>
            <Body>{t('finance.savings')}: {formatEUR(summary?.savings ?? 0)}</Body>
            <Body>{t('finance.loan_payments')}: {formatEUR(summary?.loanPayments ?? 0)}</Body>
          </Stack>
        </ThemedFrame>

        <ThemedCard>
          <Stack space={12}>
            <TitleM>{editingId ? t('finance.edit_transaction') : t('finance.add_transaction')}</TitleM>
            <Input value={dayKey} onChangeText={setDayKey} label={t('finance.day_key')} placeholder="YYYY-MM-DD" />
            <Input
              value={amountText}
              onChangeText={setAmountText}
              label={t('finance.amount')}
              keyboardType="decimal-pad"
              placeholder="0.00"
            />

            <Caption color="subtext">{t('finance.kind')}</Caption>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
              {KINDS.map((item) => (
                <Button
                  key={item}
                  label={t(`finance.kind_${item}`)}
                  variant={kind === item ? 'primary' : 'secondary'}
                  fullWidth={false}
                  onPress={() => setKind(item)}
                />
              ))}
            </View>

            <Caption color="subtext">{t('finance.account')}</Caption>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
              {(accounts ?? []).map((account) => (
                <Button
                  key={account.id}
                  label={`${account.name}${account.groupId ? ` • ${t('finance.shared_badge')}` : ''}`}
                  variant={accountId === account.id ? 'primary' : 'secondary'}
                  fullWidth={false}
                  onPress={() => setAccountId(account.id)}
                />
              ))}
            </View>

            <Caption color="subtext">{t('finance.category')}</Caption>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
              {leafCategories.map((category) => (
                <Button
                  key={category.id}
                  label={category.name}
                  variant={categoryId === category.id ? 'primary' : 'secondary'}
                  fullWidth={false}
                  onPress={() => setCategoryId(category.id)}
                />
              ))}
            </View>

            {kind === 'transfer' ? (
              <>
                <Caption color="subtext">{t('finance.to_account')}</Caption>
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                  {(accounts ?? []).map((account) => (
                    <Button
                      key={`to-${account.id}`}
                      label={account.name}
                      variant={toAccountId === account.id ? 'primary' : 'secondary'}
                      fullWidth={false}
                      onPress={() => setToAccountId(account.id)}
                    />
                  ))}
                </View>
              </>
            ) : null}

            {kind === 'loan_payment' ? (
              <Input
                value={loanId ?? ''}
                onChangeText={(value) => setLoanId(value as Id<'trackerItems'>)}
                label={t('finance.loan_id')}
                placeholder={t('finance.loan_id_placeholder')}
              />
            ) : null}

            {kind === 'saving' ? (
              <Input
                value={savingId ?? ''}
                onChangeText={(value) => setSavingId(value as Id<'trackerItems'>)}
                label={t('finance.saving_id')}
                placeholder={t('finance.saving_id_placeholder')}
              />
            ) : null}

            <Input
              value={splitGroupId}
              onChangeText={setSplitGroupId}
              label={t('finance.split_group')}
              placeholder={t('finance.split_group_placeholder')}
            />

            <Input
              value={receiptPath}
              onChangeText={setReceiptPath}
              label={t('finance.receipt_path')}
              placeholder={t('finance.receipt_path_placeholder')}
            />

            <View style={{ flexDirection: 'row', gap: 10 }}>
              <Button
                label={editingId ? t('common.save') : t('common.add')}
                variant="primary"
                fullWidth={false}
                onPress={onSubmit}
              />
              {editingId ? (
                <Button
                  label={t('common.cancel')}
                  variant="secondary"
                  fullWidth={false}
                  onPress={() => setEditingId(null)}
                />
              ) : null}
            </View>
          </Stack>
        </ThemedCard>

        <ThemedCard>
          <Stack space={12}>
            <TitleM>{t('finance.transactions')}</TitleM>
            {(transactions ?? []).length === 0 ? <Caption color="subtext">{t('finance.no_transactions')}</Caption> : null}
            {(transactions ?? []).slice(0, 60).map((tx) => (
              <View
                key={tx.id}
                style={{
                  borderTopWidth: 1,
                  borderTopColor: colors.outlineVariant ?? colors.border,
                  paddingTop: 8,
                }}
              >
                <Body>
                  {tx.dayKey} • {t(`finance.kind_${tx.kind}`)} • {formatEUR(tx.amount)}
                </Body>
                <Caption color="subtext">
                  {accountMap.get(tx.accountId) ?? tx.accountId} → {categoryMap.get(tx.categoryId) ?? tx.categoryId}
                  {tx.groupId ? ` • ${t('finance.shared_badge')}` : ''}
                </Caption>
                <View style={{ flexDirection: 'row', gap: 8, marginTop: 8 }}>
                  <Button
                    label={t('common.edit')}
                    variant="secondary"
                    fullWidth={false}
                    onPress={() => {
                      setEditingId(tx.id);
                      setDayKey(tx.dayKey);
                      setKind(tx.kind);
                      setAccountId(tx.accountId);
                      setCategoryId(tx.categoryId);
                      setAmountText(String(tx.amount));
                      setToAccountId(tx.toAccountId);
                      setLoanId(tx.loanId);
                      setSavingId(tx.savingId);
                      setSplitGroupId(tx.splitGroupId ?? '');
                      setReceiptPath(tx.receiptPath ?? '');
                    }}
                  />
                  <Button
                    label={t('common.delete')}
                    variant="danger"
                    fullWidth={false}
                    onPress={() => softDeleteTransaction(tx.id)}
                  />
                </View>
              </View>
            ))}
          </Stack>
        </ThemedCard>

        <ThemedCard>
          <Stack space={8}>
            <TitleM>{t('finance.accounts')}</TitleM>
            {(balances?.accounts ?? []).map((account) => (
              <Body key={account.accountId}>
                {account.name}: {formatEUR(account.balance)}
              </Body>
            ))}
          </Stack>
        </ThemedCard>

        <ThemedCard>
          <Stack space={8}>
            <TitleM>{t('finance.categories')}</TitleM>
            {(breakdown ?? []).map((row) => (
              <Body key={row.categoryId}>
                {row.name}: {formatEUR(row.total)}
              </Body>
            ))}
          </Stack>
        </ThemedCard>

        <ThemedCard>
          <Stack space={8}>
            <TitleM>{t('finance.loans')}</TitleM>
            {(loans?.loans ?? []).map((loan) => (
              <Body key={loan.loanId}>
                {loan.name}: {formatEUR(loan.totalPaid)} / {formatEUR(loan.principal)}
              </Body>
            ))}
          </Stack>
        </ThemedCard>

        <ThemedCard>
          <Stack space={8}>
            <TitleM>{t('finance.savings_goals')}</TitleM>
            {(savings ?? []).map((saving) => (
              <Body key={saving.savingId}>
                {saving.name}: {formatEUR(saving.totalSaved)} / {formatEUR(saving.targetAmount)}
              </Body>
            ))}
          </Stack>
        </ThemedCard>

        <ThemedCard>
          <Stack space={8}>
            <TitleM>{t('finance.planning')}</TitleM>
            <ScrollView horizontal showsHorizontalScrollIndicator={false}>
              <View style={{ minWidth: 720 }}>
                <View style={{ flexDirection: 'row', paddingBottom: 8 }}>
                  <Caption style={{ width: 220 }}>{t('finance.category')}</Caption>
                  <Caption style={{ width: 160 }}>{t('finance.planned')}</Caption>
                  <Caption style={{ width: 160 }}>{t('finance.actual')}</Caption>
                  <Caption style={{ width: 160 }}>{t('finance.delta')}</Caption>
                </View>
                {(plannedVsActual?.rows ?? []).map((row) => (
                  <View key={`${row.monthKey}-${row.categoryId}`} style={{ flexDirection: 'row', paddingVertical: 6 }}>
                    <Body style={{ width: 220 }}>{row.categoryName}</Body>
                    <Body style={{ width: 160 }}>{formatEUR(row.planned)}</Body>
                    <Body style={{ width: 160 }}>{formatEUR(row.actual)}</Body>
                    <Body style={{ width: 160 }}>{formatEUR(row.delta)}</Body>
                  </View>
                ))}
              </View>
            </ScrollView>
          </Stack>
        </ThemedCard>
      </Stack>
    </Screen>
  );
}

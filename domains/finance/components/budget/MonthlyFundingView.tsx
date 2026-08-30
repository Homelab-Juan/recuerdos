import { t } from '@/i18n';
import { Badge, Body, Caption } from '@/shared/ui/components';
import { useTheme } from '@/shared/ui/theme';
import {
  ArrowRight,
  ArrowRightLeft,
  CornerDownRight,
  CreditCard,
  Landmark,
  PiggyBank,
  SlidersHorizontal,
  TrendingUp,
  Wallet,
} from 'lucide-react-native';
import { useMemo, useState } from 'react';
import { StyleSheet, TouchableOpacity, View } from 'react-native';
import { useFundingSourcePreferences } from '../../hooks';
import { formatFinanceAmount } from '../../utils';
import {
  calculateSuggestedTransfers,
  type AccountFundingRow,
  type MonthlyPlanningModel,
} from '../../utils/monthlyPlanning';
import { FundingSourcePreferencesModal } from './FundingSourcePreferencesModal';

function getAccountTypeLabel(type?: string): string | null {
  if (!type) return null;
  if (type === 'checking') return t('finance.account_type_checking');
  if (type === 'savings') return t('finance.account_type_savings');
  if (type === 'investment') return t('finance.account_type_investment');
  if (type === 'credit') return t('finance.account_type_credit');
  return type;
}

function getAccountIcon(type?: string) {
  switch (type) {
    case 'checking':
      return Landmark;
    case 'credit':
      return CreditCard;
    case 'savings':
      return PiggyBank;
    case 'investment':
      return TrendingUp;
    default:
      return Wallet;
  }
}

export function MonthlyFundingView({ model }: { model: MonthlyPlanningModel }) {
  const { colors } = useTheme();
  const [showPreferencesModal, setShowPreferencesModal] = useState(false);
  const { preferences } = useFundingSourcePreferences();

  const suggestedTransfers = useMemo(() => {
    return calculateSuggestedTransfers(model, preferences);
  }, [model, preferences]);

  const allPlanningAccounts = useMemo(() => {
    return Object.entries(model.byAccount).map(([id, row]) => ({
      id,
      name: row.name,
      type: row.type,
      currentBalance: row.currentBalance,
    }));
  }, [model.byAccount]);

  // Group accounts: parent accounts (e.g. checking) with their linked credit cards immediately following
  const groupedAccounts = useMemo(() => {
    const entries = Object.entries(model.byAccount);
    const creditChildrenByParent = new Map<string, [string, AccountFundingRow][]>();
    const topLevel: [string, AccountFundingRow][] = [];

    // Separate child credit accounts from top-level accounts
    for (const entry of entries) {
      const [, row] = entry;
      if (row.isCredit && row.parentAccountId && model.byAccount[row.parentAccountId]) {
        const list = creditChildrenByParent.get(row.parentAccountId) ?? [];
        list.push(entry);
        creditChildrenByParent.set(row.parentAccountId, list);
      } else {
        topLevel.push(entry);
      }
    }

    // Sort top-level by monthlyRequired desc, transferNeeded desc, name asc
    topLevel.sort(([, a], [, b]) => {
      if (b.monthlyRequired !== a.monthlyRequired) {
        return b.monthlyRequired - a.monthlyRequired;
      }
      if (b.transferNeeded !== a.transferNeeded) {
        return b.transferNeeded - a.transferNeeded;
      }
      return a.name.localeCompare(b.name);
    });

    return topLevel.map((parentEntry) => ({
      parent: parentEntry,
      children: creditChildrenByParent.get(parentEntry[0]) ?? [],
    }));
  }, [model.byAccount]);

  const allFunded = model.totals.transferNeeded <= 0;

  return (
    <View accessibilityRole="summary" style={styles.container}>
      {/* Top Summary Card */}
      <View
        style={[
          styles.summaryCard,
          {
            borderColor: colors.border,
            backgroundColor: colors.card,
            shadowColor: colors.shadow ?? '#000',
          },
        ]}
      >
        <View style={styles.summaryCol}>
          <Caption color="subtext" style={styles.summaryLabel}>
            {t('finance.monthly_required')}
          </Caption>
          <Body style={[styles.summaryTotalAmount, { color: colors.text }]}>
            {formatFinanceAmount(model.totals.monthlyRequired)}
          </Body>
        </View>

        <View style={[styles.summaryDivider, { backgroundColor: colors.border }]} />

        <View style={styles.summaryCol}>
          <Caption color="subtext" style={styles.summaryLabel}>
            {t('finance.monthly_transfer_needed')}
          </Caption>
          <View style={styles.transferRow}>
            <Body
              style={[
                styles.summaryTotalAmount,
                { color: allFunded ? colors.success : colors.primary },
              ]}
            >
              {formatFinanceAmount(model.totals.transferNeeded)}
            </Body>
            {allFunded ? (
              <Badge tone="success" label={t('finance.all_funded')} />
            ) : null}
          </View>
        </View>

        <TouchableOpacity
          onPress={() => setShowPreferencesModal(true)}
          style={[styles.configTriggerButton, { borderColor: colors.border, backgroundColor: colors.surface ?? colors.inputBg }]}
          accessibilityRole="button"
          accessibilityLabel={t('finance.customize_funding_sources')}
        >
          <SlidersHorizontal size={16} color={colors.text} />
        </TouchableOpacity>
      </View>

      {/* Suggested Transfers Card (when transfers are needed) */}
      {suggestedTransfers.length > 0 ? (
        <View
          style={[
            styles.suggestedCard,
            {
              borderColor: colors.border,
              backgroundColor: colors.card,
              shadowColor: colors.shadow ?? '#000',
            },
          ]}
        >
          <View style={styles.suggestedHeader}>
            <View style={styles.suggestedTitleGroup}>
              <ArrowRightLeft size={16} color={colors.primary} />
              <Body style={styles.suggestedTitle}>{t('finance.suggested_transfers')}</Body>
            </View>
            <TouchableOpacity onPress={() => setShowPreferencesModal(true)} hitSlop={8}>
              <Caption color="primary" style={{ fontWeight: '600' }}>
                {t('finance.customize_funding_sources')}
              </Caption>
            </TouchableOpacity>
          </View>

          <View style={styles.suggestedList}>
            {suggestedTransfers.map((tx, idx) => (
              <View
                key={`${tx.fromAccountId}-${tx.toAccountId}-${idx}`}
                style={[
                  styles.suggestedRow,
                  idx > 0 ? { borderTopWidth: 1, borderTopColor: colors.border } : null,
                ]}
              >
                <View style={styles.suggestedRoute}>
                  <Body style={{ fontWeight: '600' }}>{tx.fromAccountName}</Body>
                  <Caption color="subtext">({getAccountTypeLabel(tx.fromAccountType)})</Caption>
                  <ArrowRight size={14} color={colors.subtext} />
                  <Body style={{ fontWeight: '600' }}>{tx.toAccountName}</Body>
                </View>
                <Body style={[styles.suggestedAmount, { color: colors.primary }]}>
                  {formatFinanceAmount(tx.amount)}
                </Body>
              </View>
            ))}
          </View>
        </View>
      ) : null}

      {/* Account Groups List */}
      <View style={styles.list}>
        {groupedAccounts.map(({ parent: [parentId, parentRow], children }) => {
          const ParentIcon = getAccountIcon(parentRow.type);
          const parentTypeLabel = getAccountTypeLabel(parentRow.type);
          const parentNeedsTransfer = parentRow.transferNeeded > 0;
          const incomingTransfers = suggestedTransfers.filter((t) => t.toAccountId === parentId);

          return (
            <View key={parentId} style={styles.groupContainer}>
              {/* Parent Account Card */}
              <View
                style={[
                  styles.accountCard,
                  {
                    borderColor: colors.border,
                    backgroundColor: colors.card,
                    shadowColor: colors.shadow ?? '#000',
                  },
                  children.length > 0 ? styles.parentCardWithChildren : null,
                ]}
                accessibilityRole="summary"
                accessibilityLabel={t('finance.monthly_account_summary', {
                  account: parentRow.name,
                  balance: formatFinanceAmount(parentRow.currentBalance),
                  required: formatFinanceAmount(parentRow.monthlyRequired),
                  transfer: formatFinanceAmount(parentRow.transferNeeded),
                })}
              >
                {/* Card Header */}
                <View style={styles.cardHeader}>
                  <View style={styles.headerLeft}>
                    <View
                      style={[
                        styles.iconBadge,
                        { backgroundColor: colors.surface ?? colors.inputBg },
                      ]}
                    >
                      <ParentIcon size={16} color={colors.text} />
                    </View>
                    <Body style={styles.accountName}>{parentRow.name}</Body>
                    {parentTypeLabel ? (
                      <Badge
                        tone={parentRow.isCredit ? 'primary' : 'neutral'}
                        label={parentTypeLabel}
                      />
                    ) : null}
                  </View>

                  {parentRow.isCredit && parentRow.parentAccountName ? (
                    <View style={[styles.autoDebitPill, { backgroundColor: colors.surface ?? colors.inputBg }]}>
                      <Caption color="subtext" style={styles.autoDebitText}>
                        {t('finance.credit_auto_debit', { account: parentRow.parentAccountName })}
                      </Caption>
                    </View>
                  ) : parentNeedsTransfer ? (
                    <Badge tone="primary" label={t('finance.monthly_transfer_needed')} />
                  ) : (
                    <Badge tone="success" label={t('finance.account_funded')} />
                  )}
                </View>

                {/* Parent Metrics Grid */}
                <View style={styles.metricsGrid}>
                  {/* 1. Saldo actual / Gastado */}
                  <View style={styles.metricCell}>
                    <Caption color="subtext">
                      {parentRow.isCredit ? t('finance.credit_spent_this_month') : t('finance.current_balance')}
                    </Caption>
                    <Body
                      style={[
                        styles.metricValue,
                        parentRow.currentBalance < 0 && { color: colors.danger },
                      ]}
                    >
                      {formatFinanceAmount(parentRow.isCredit ? Math.abs(parentRow.currentBalance) : parentRow.currentBalance)}
                    </Body>
                  </View>

                  {/* 2. Necesario este mes */}
                  <View
                    style={styles.metricCell}
                    accessible
                    accessibilityLabel={t('finance.monthly_required_value', {
                      amount: formatFinanceAmount(parentRow.monthlyRequired),
                    })}
                  >
                    <Caption color="subtext">{t('finance.monthly_required')}</Caption>
                    <Body
                      style={[
                        styles.metricValue,
                        parentRow.monthlyRequired > 0 && { fontWeight: '700' },
                      ]}
                    >
                      {formatFinanceAmount(parentRow.monthlyRequired)}
                    </Body>
                  </View>

                  {/* 3. Enviar a esta cuenta */}
                  <View
                    style={styles.metricCell}
                    accessible
                    accessibilityLabel={t('finance.send_to_account_value', {
                      amount: formatFinanceAmount(parentRow.transferNeeded),
                    })}
                  >
                    <Caption color="subtext">{t('finance.send_to_account')}</Caption>
                    <Body
                      style={[
                        styles.metricValue,
                        {
                          color: parentNeedsTransfer
                            ? colors.primary
                            : parentRow.isCredit
                              ? colors.subtext
                              : colors.success,
                          fontWeight: parentNeedsTransfer ? '700' : '500',
                        },
                      ]}
                    >
                      {formatFinanceAmount(parentRow.transferNeeded)}
                    </Body>
                  </View>
                </View>

                {/* Incoming suggested transfer hint on deficit parent account */}
                {incomingTransfers.length > 0 ? (
                  <View style={[styles.incomingTransferNotice, { backgroundColor: colors.surface ?? colors.inputBg }]}>
                    <Caption color="primary" style={{ fontWeight: '600' }}>
                      {incomingTransfers
                        .map((tx) =>
                          t('finance.receive_transfer_from', {
                            amount: formatFinanceAmount(tx.amount),
                            from: tx.fromAccountName,
                          }),
                        )
                        .join(' · ')}
                    </Caption>
                  </View>
                ) : null}
              </View>

              {/* Linked Credit Cards */}
              {children.map(([childId, childRow]) => {
                const ChildIcon = getAccountIcon(childRow.type);
                const childSpent = Math.abs(childRow.currentBalance);

                return (
                  <View
                    key={childId}
                    style={[
                      styles.childCreditCard,
                      {
                        borderColor: colors.border,
                        backgroundColor: colors.surface ?? colors.card,
                        shadowColor: colors.shadow ?? '#000',
                      },
                    ]}
                  >
                    {/* Child Card Header */}
                    <View style={styles.cardHeader}>
                      <View style={styles.headerLeft}>
                        <CornerDownRight size={14} color={colors.subtext} style={{ marginRight: 2 }} />
                        <View
                          style={[
                            styles.iconBadge,
                            { backgroundColor: colors.card },
                          ]}
                        >
                          <ChildIcon size={14} color={colors.primary} />
                        </View>
                        <Body style={[styles.accountName, { fontSize: 15 }]}>{childRow.name}</Body>
                        <Badge tone="primary" label={t('finance.account_type_credit')} />
                      </View>

                      <View style={[styles.autoDebitPill, { backgroundColor: colors.card }]}>
                        <Caption color="subtext" style={styles.autoDebitText}>
                          {t('finance.credit_auto_debit', { account: parentRow.name })}
                        </Caption>
                      </View>
                    </View>

                    {/* Child Metrics Grid */}
                    <View style={styles.metricsGrid}>
                      {/* 1. Gastado este mes */}
                      <View style={styles.metricCell}>
                        <Caption color="subtext">{t('finance.credit_spent_this_month')}</Caption>
                        <Body style={[styles.metricValue, { fontWeight: '600' }]}>
                          {formatFinanceAmount(childSpent)}
                        </Body>
                      </View>

                      {/* 2. Planificado */}
                      <View style={styles.metricCell}>
                        <Caption color="subtext">{t('finance.monthly_planned_total')}</Caption>
                        <Body style={styles.metricValue}>
                          {formatFinanceAmount(childRow.monthlyRequired)}
                        </Body>
                      </View>

                      {/* 3. Cargo automático */}
                      <View style={styles.metricCell}>
                        <Caption color="subtext">
                          {t('finance.credit_auto_charged', { account: parentRow.name })}
                        </Caption>
                        <Body style={[styles.metricValue, { color: colors.subtext }]}>
                          {formatFinanceAmount(childSpent + childRow.monthlyRequired)}
                        </Body>
                      </View>
                    </View>
                  </View>
                );
              })}
            </View>
          );
        })}
      </View>

      {/* Unallocated Expenses Callout */}
      {model.unallocated.monthlyRequired > 0 ? (
        <View
          style={[
            styles.unallocatedCard,
            { borderColor: colors.border, backgroundColor: colors.card },
          ]}
        >
          <View style={styles.unallocatedHeader}>
            <Badge tone="danger" label="!" />
            <Body style={styles.accountName}>{t('finance.unallocated_planned')}</Body>
          </View>
          <Body style={[styles.metricValue, { fontWeight: '700' }]}>
            {formatFinanceAmount(model.unallocated.monthlyRequired)}
          </Body>
        </View>
      ) : null}

      <FundingSourcePreferencesModal
        visible={showPreferencesModal}
        onClose={() => setShowPreferencesModal(false)}
        accounts={allPlanningAccounts}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    gap: 14,
  },
  summaryCard: {
    borderWidth: 1,
    borderRadius: 16,
    padding: 16,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.05,
    shadowRadius: 6,
    elevation: 2,
  },
  summaryCol: {
    flex: 1,
    gap: 4,
  },
  summaryLabel: {
    fontSize: 12,
    fontWeight: '600',
    textTransform: 'uppercase',
    letterSpacing: 0.4,
  },
  summaryDivider: {
    width: 1,
    height: 40,
    marginHorizontal: 16,
  },
  summaryTotalAmount: {
    fontSize: 22,
    fontWeight: '800',
  },
  transferRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flexWrap: 'wrap',
  },
  configTriggerButton: {
    width: 36,
    height: 36,
    borderRadius: 10,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    marginLeft: 8,
  },
  suggestedCard: {
    borderWidth: 1,
    borderRadius: 14,
    padding: 14,
    gap: 10,
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.04,
    shadowRadius: 4,
    elevation: 1,
  },
  suggestedHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: 8,
  },
  suggestedTitleGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  suggestedTitle: {
    fontSize: 15,
    fontWeight: '700',
  },
  suggestedList: {
    gap: 0,
  },
  suggestedRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 8,
    gap: 8,
    flexWrap: 'wrap',
  },
  suggestedRoute: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexWrap: 'wrap',
  },
  suggestedAmount: {
    fontSize: 15,
    fontWeight: '700',
  },
  incomingTransferNotice: {
    marginTop: 8,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 8,
    alignSelf: 'flex-start',
  },
  list: {
    gap: 12,
  },
  groupContainer: {
    gap: 6,
  },
  accountCard: {
    borderWidth: 1,
    borderRadius: 14,
    padding: 16,
    gap: 12,
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.04,
    shadowRadius: 4,
    elevation: 1,
  },
  parentCardWithChildren: {
    borderBottomLeftRadius: 6,
    borderBottomRightRadius: 6,
  },
  childCreditCard: {
    marginLeft: 16,
    borderWidth: 1,
    borderRadius: 12,
    padding: 12,
    gap: 10,
    borderLeftWidth: 3,
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.03,
    shadowRadius: 3,
    elevation: 1,
  },
  cardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: 8,
  },
  headerLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flexWrap: 'wrap',
  },
  iconBadge: {
    width: 28,
    height: 28,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  accountName: {
    fontSize: 16,
    fontWeight: '700',
  },
  autoDebitPill: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
  },
  autoDebitText: {
    fontSize: 11,
    fontWeight: '500',
  },
  metricsGrid: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    gap: 12,
  },
  metricCell: {
    flex: 1,
    gap: 3,
  },
  metricValue: {
    fontSize: 15,
    fontWeight: '600',
    marginTop: 1,
  },
  unallocatedCard: {
    borderWidth: 1,
    borderRadius: 14,
    padding: 14,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 4,
  },
  unallocatedHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
});

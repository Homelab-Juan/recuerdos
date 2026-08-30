import {
  SwipeableTabs,
  FloatingActionButton,
  EmptyState,
  DataCard,
  DataCardSection,
  Body,
} from '@/shared/ui/components';
import { Screen } from '@/shared/ui/layout';
import { t } from '@/i18n';
import { useEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { OverviewScreen } from '@/domains/finance/screens/OverviewScreen';
import { TransactionsScreen, type TransactionsScreenHandle } from '@/domains/finance/screens/TransactionsScreen';
import { useFinanceSetupStatus } from '@/domains/finance/hooks/useFinanceSetupStatus';
import { useAccountForm } from '@/domains/finance/hooks/useAccountForm';
import { AccountFormModal } from '@/domains/finance/components/forms';
import { useActivityOverview } from '@/domains/activity';
import { useCurrentUserId } from '@/lib/auth';
import { useTheme } from '@/shared/ui/theme';
import { useResponsiveLayout } from '@/shared/hooks';
import { getTodayKey } from '@/shared/utils/dateUtils';
import { useRouter } from 'expo-router';

export function ResumenMovimientosScreen() {
  const transactionsRef = useRef<TransactionsScreenHandle>(null);
  const { hasAccounts, isResolved } = useFinanceSetupStatus();
  const [showAccountModal, setShowAccountModal] = useState(false);
  const accountForm = useAccountForm();

  const setupContent = (
    <Screen scrollable keyboardAware bottomOffset={79} safeAreaEdges={['left', 'right']}>
      <EmptyState
        title={t('finance.no_accounts')}
        actionLabel={t('finance.add_account')}
        onAction={() => {
          accountForm.resetForm();
          setShowAccountModal(true);
        }}
      />
    </Screen>
  );

  return (
    <View style={{ flex: 1 }}>
      <SwipeableTabs initialIndex={0}>
        <SwipeableTabs.Screen title={t('finance.dashboard')}>
          {hasAccounts === false && isResolved ? setupContent : <FinanceOverviewBody transactionsRef={transactionsRef} />}
        </SwipeableTabs.Screen>
        <SwipeableTabs.Screen title={t('finance.transactions')}>
          <TransactionsScreen ref={transactionsRef} />
        </SwipeableTabs.Screen>
      </SwipeableTabs>

      <FloatingActionButton onPress={() => transactionsRef.current?.openNewTransaction()} />
      <AccountFormModal
        visible={showAccountModal}
        onClose={() => setShowAccountModal(false)}
        form={accountForm}
        availableAccounts={[]}
      />
    </View>
  );
}

/**
 * Wraps <OverviewScreen /> plus the new bottom sections (the activity
 * section and the quick-actions section) inside a single
 * <Screen scrollable> surface so the user gets one cohesive scroll
 * instead of stacked nested scroll views.
 *
 * The transactionsRef is owned by ResumenMovimientosScreen (which mounts
 * the <TransactionsScreen> in the second tab) and is forwarded here so
 * the add-transaction shortcut can reuse the same handle the FAB
 * already triggers.
 *
 * The open-finance shortcut was intentionally dropped for this screen
 * (the user is already on /finance; see Orchestrator premium-direction
 * call). The corresponding i18n keys are still added for future use on
 * other screens.
 */
function FinanceOverviewBody({
  transactionsRef,
}: {
  transactionsRef: React.RefObject<TransactionsScreenHandle>;
}) {
  const router = useRouter();
  const { colors } = useTheme();
  const { singleColumn } = useResponsiveLayout();
  const userId = useCurrentUserId();
  const [activeScopeUserId, setActiveScopeUserId] = useState(userId);

  useEffect(() => {
    // Mirror the home-tab scope-isolation pattern: invalidate the activity
    // tiles while a logout / identity switch is being reconciled.
    setActiveScopeUserId(userId);
  }, [userId]);

  const scopeIsCurrent = userId !== null && activeScopeUserId === userId;
  const todayKey = getTodayKey();
  const activityCards = useActivityOverview(todayKey);

  return (
    <Screen scrollable keyboardAware bottomOffset={79} safeAreaEdges={['left', 'right']}>
      <OverviewScreen />

      {/* ACTIVIDAD — cross-domain activity tiles (workouts, health) */}
      <DataCardSection style={styles.activitySection} density="compact">
        <View style={styles.sectionHeader}>
          <Body style={[styles.sectionTitle, { color: colors.subtext }]}>
            {t('finance.activity_title').toUpperCase()}
          </Body>
        </View>
        <View style={styles.activityGrid}>
          {activityCards.map((card) => (
            <View
              key={card.id}
              style={[styles.activityTile, singleColumn ? styles.tileSingle : styles.tilePair]}
            >
              <DataCard
                title={card.title}
                subtitle={card.subtitle}
                meta={card.metrics.map((m) => ({
                  label: m.label,
                  value: scopeIsCurrent ? m.value : '—',
                }))}
                onPress={() => router.push(card.href as any)}
                accessibilityLabel={card.title}
                density="compact"
              />
            </View>
          ))}
        </View>
      </DataCardSection>

      {/* Quick-actions section — finance shortcuts. The open-finance tile
          was dropped for this screen per the premium-direction call (the
          user is already on /finance); the i18n keys remain for future
          use. */}
      <DataCardSection style={styles.activitySection} density="compact">
        <View style={styles.sectionHeader}>
          <Body style={[styles.sectionTitle, { color: colors.subtext }]}>
            {t('finance.quick_actions_title').toUpperCase()}
          </Body>
        </View>
        <View style={styles.quickActionsGrid}>
          <View
            style={[
              styles.activityTile,
              singleColumn ? styles.tileSingle : styles.tilePair,
            ]}
          >
            <DataCard
              title={t('finance.quick_actions.add_transaction')}
              subtitle={t('finance.quick_actions.add_transaction_help')}
              onPress={() => {
                if (transactionsRef.current?.openNewTransaction) {
                  transactionsRef.current.openNewTransaction();
                } else {
                  router.push('/finance/transactions');
                }
              }}
              accessibilityLabel={t('finance.quick_actions.add_transaction')}
              density="compact"
            />
          </View>
        </View>
      </DataCardSection>
    </Screen>
  );
}

const styles = StyleSheet.create({
  activitySection: { marginHorizontal: 12, marginBottom: 12, borderRadius: 16 },
  sectionHeader: { paddingHorizontal: 8, paddingTop: 0, paddingBottom: 6 },
  sectionTitle: { letterSpacing: 1 },
  activityGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    paddingHorizontal: 4,
    paddingBottom: 4,
    gap: 8,
  },
  quickActionsGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    paddingHorizontal: 4,
    paddingBottom: 4,
    gap: 8,
  },
  activityTile: { flexGrow: 1 },
  tilePair: { width: '48%' },
  tileSingle: { width: '100%' },
});
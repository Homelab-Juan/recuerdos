import { SwipeableTabs, FloatingActionButton } from '@/shared/ui/components';
import { t } from '@/i18n';
import { useRef } from 'react';
import { View } from 'react-native';
import { OverviewScreen } from '@/domains/finance/screens/OverviewScreen';
import { TransactionsScreen, type TransactionsScreenHandle } from '@/domains/finance/screens/TransactionsScreen';

export function ResumenMovimientosScreen() {
  const transactionsRef = useRef<TransactionsScreenHandle>(null);

  return (
    <View style={{ flex: 1 }}>
      <SwipeableTabs initialIndex={0}>
        <SwipeableTabs.Screen title={t('finance.dashboard')}>
          <OverviewScreen />
        </SwipeableTabs.Screen>
        <SwipeableTabs.Screen title={t('finance.transactions')}>
          <TransactionsScreen ref={transactionsRef} />
        </SwipeableTabs.Screen>
      </SwipeableTabs>

      <FloatingActionButton onPress={() => transactionsRef.current?.openNewTransaction()} />
    </View>
  );
}

import { SwipeableTabs } from '@/shared/ui/components';
import { t } from '@/i18n';
import { OverviewScreen } from '@/domains/finance/screens/OverviewScreen';
import { TransactionsScreen } from '@/domains/finance/screens/TransactionsScreen';
import { View } from 'react-native';
import { TransactionFab } from '../components';

export function ResumenMovimientosScreen() {
  return (
    <View style={{ flex: 1 }}>
      <SwipeableTabs initialIndex={0}>
        <SwipeableTabs.Screen title={t('finance.dashboard')}>
          <OverviewScreen />
        </SwipeableTabs.Screen>
        <SwipeableTabs.Screen title={t('finance.transactions')}>
          <TransactionsScreen />
        </SwipeableTabs.Screen>
      </SwipeableTabs>

      <TransactionFab />
    </View>
  );
}

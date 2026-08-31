import { t } from '@/i18n';
import { EmptyState } from '@/shared/ui/components/EmptyState';
import { Screen } from '@/shared/ui/layout';
import { View } from 'react-native';

export function HogarScreen() {
  return (
    <Screen scrollable safeAreaEdges={['left', 'right']}>
      <View style={{ marginTop: 24 }}>
        <EmptyState title={t('hogar.empty_title')} description={t('hogar.empty_description')} />
      </View>
    </Screen>
  );
}

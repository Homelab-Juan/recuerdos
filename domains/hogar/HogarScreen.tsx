import { t } from '@/i18n';
import { EmptyState, ScreenHeader } from '@/shared/ui/components';
import { Screen, Stack } from '@/shared/ui/layout';

export function HogarScreen() {
  return (
    <Screen scrollable safeAreaEdges={['left', 'right']}>
      <Stack space={16}>
        <ScreenHeader title={t('hogar.title')} />
        <EmptyState title={t('hogar.empty_title')} description={t('hogar.empty_description')} />
      </Stack>
    </Screen>
  );
}

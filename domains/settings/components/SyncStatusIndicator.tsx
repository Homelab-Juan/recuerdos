import { useSyncStatus } from '../hooks/useSyncStatus'
import { Body } from '@/shared/ui/components'
import { View } from 'react-native'
import { t } from '@/i18n'

export function SyncStatusIndicator() {
  const { pendingCount, conflictCount } = useSyncStatus()

  if (pendingCount === 0 && conflictCount === 0) return null

  return (
    <View style={{ paddingHorizontal: 16, paddingVertical: 8 }}>
      {pendingCount > 0 && (
        <Body>{pendingCount} {t('sync.pendingWrites')}</Body>
      )}
      {conflictCount > 0 && (
        <Body color="danger">{conflictCount} {t('sync.conflicts')}</Body>
      )}
    </View>
  )
}

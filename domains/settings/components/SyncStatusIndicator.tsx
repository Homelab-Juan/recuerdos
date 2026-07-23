import { useSyncStatus } from '../hooks/useSyncStatus'
import { getSyncEngine } from '@/lib/sync/SyncEngine'
import { Body, Caption } from '@/shared/ui/components'
import { View } from 'react-native'
import { t } from '@/i18n'

const STUCK_THRESHOLD_MS = 60_000

function formatLastPulled(at: number): string {
  return new Date(at).toLocaleString()
}

export function SyncStatusIndicator() {
  const { pendingCount, conflictCount, queueAge, lastPulledAt } = useSyncStatus()
  const isSyncing = getSyncEngine()?.isSyncing ?? false

  // Nothing to show.
  if (
    !isSyncing &&
    pendingCount === 0 &&
    conflictCount === 0 &&
    queueAge === null &&
    lastPulledAt !== null
  ) {
    return null
  }

  return (
    <View style={{ paddingHorizontal: 16, paddingVertical: 8, gap: 4 }}>
      {isSyncing && <Body>{t('sync.syncingNow')}</Body>}

      {pendingCount > 0 && (
        <Body>
          {pendingCount} {t('sync.pendingWrites')}
        </Body>
      )}

      {/* TODO: add warning color to Body/Typography component + theme colors.warning */}
      {queueAge !== null && queueAge > STUCK_THRESHOLD_MS && (
        <Body color="subtext">{t('sync.stuckQueue')}</Body>
      )}

      {conflictCount > 0 && (
        <Body color="danger">
          {conflictCount} {t('sync.conflicts')}
        </Body>
      )}

      {lastPulledAt === null ? (
        <Caption color="subtext">{t('sync.neverPulled')}</Caption>
      ) : (
        <Caption color="subtext">
          {t('sync.lastPulled', { date: formatLastPulled(lastPulledAt) })}
        </Caption>
      )}
    </View>
  )
}

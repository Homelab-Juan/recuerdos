import { useCallback, useEffect, useState } from 'react'
import { Pressable, ScrollView, View } from 'react-native'
import { t } from '@/i18n'
import { listRecentSyncCycles, type RecentCycle } from '@/lib/sync/exportLogs'
import { Body, Button, Caption, Chip, Input } from '@/shared/ui/components'
import { Stack } from '@/shared/ui/layout'
import { useResponsiveLayout, useWideLayout } from '@/shared/hooks'
import { useTheme } from '@/shared/ui/theme'
import { useSyncLogsExport } from '../hooks/useSyncLogsExport'

type RangeFilter = '24h' | '7d' | 'all'

const RANGE_OPTIONS: RangeFilter[] = ['24h', '7d', 'all']

const RANGE_HOURS: Record<RangeFilter, number | undefined> = {
  '24h': 24,
  '7d': 168,
  all: undefined,
}

const RANGE_LABEL_KEY: Record<RangeFilter, string> = {
  '24h': 'settings.sync_logs_last_24h',
  '7d': 'settings.sync_logs_last_7d',
  all: 'settings.sync_logs_all',
}

const HOUR_MS = 3600_000

function formatDurationMs(ms: number): string {
  if (ms < 1000) return `${ms} ms`
  return `${(ms / 1000).toFixed(1)} s`
}

function formatCycleTime(ts: number): string {
  return new Date(ts).toLocaleString()
}

function shortCycleId(id: string): string {
  const prefix = id.slice(0, 8)
  return id.length > 8 ? `${prefix}…` : id
}

export function SyncLogsCard() {
  const { colors, tokens } = useTheme()
  const { status, error, exportLogs } = useSyncLogsExport()
  const [cycles, setCycles] = useState<RecentCycle[]>([])
  const [errorsOnly, setErrorsOnly] = useState(false)
  const [range, setRange] = useState<RangeFilter>('24h')
  const [cycleId, setCycleId] = useState('')
  // §6.20: desktop caps the cycle list in a max-height scroll region with
  // zebra rows (card / cardAlt tokens); narrow viewports show the 3 latest
  // cycles + a Ver todo toggle. Large-font mode keeps the full stacked list.
  const { singleColumn } = useResponsiveLayout()
  const wide = useWideLayout()
  const isDesktop = wide && !singleColumn
  const isSummary = !wide && !singleColumn
  const [showAllCycles, setShowAllCycles] = useState(false)
  const visibleCycles = isSummary && !showAllCycles ? cycles.slice(0, 3) : cycles

  const loadCycles = useCallback(async () => {
    const data = await listRecentSyncCycles(undefined, {
      since: RANGE_HOURS[range] ? Date.now() - RANGE_HOURS[range]! * HOUR_MS : undefined,
      errorsOnly,
      cycleId: cycleId.trim() || undefined,
    })
    setCycles(data)
  }, [range, errorsOnly, cycleId])

  useEffect(() => {
    void loadCycles()
  }, [loadCycles])

  const isExporting = status === 'exporting'
  const label = isExporting
    ? t('settings.sync_logs_exporting')
    : t('settings.sync_logs_export_button')

  let statusMessage: string | null = null
  if (status === 'shared') statusMessage = t('settings.sync_logs_shared')
  if (status === 'copied') statusMessage = t('settings.sync_logs_copied')
  if (status === 'downloaded') statusMessage = t('settings.sync_logs_downloaded')
  if (status === 'error') statusMessage = error ?? t('settings.sync_logs_error')

  return (
    <Stack space={12}>
      <Caption color="subtext">{t('settings.sync_logs_description')}</Caption>

      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        <Chip selected={errorsOnly} onPress={() => setErrorsOnly((v) => !v)}>
          {t('settings.sync_logs_filter_errors_only')}
        </Chip>
        {RANGE_OPTIONS.map((option) => (
          <Chip key={option} selected={range === option} onPress={() => setRange(option)}>
            {t(RANGE_LABEL_KEY[option])}
          </Chip>
        ))}
      </View>

      <Input
        label={t('settings.sync_logs_filter_cycle_id_label')}
        placeholder={t('settings.sync_logs_filter_cycle_id_placeholder')}
        hint={t('settings.sync_logs_filter_cycle_id_hint')}
        value={cycleId}
        onChangeText={setCycleId}
        autoCapitalize="none"
        autoCorrect={false}
      />

      <Body>{t('settings.sync_logs_recent_title')}</Body>
      {cycles.length === 0 ? (
        <Caption color="subtext">{t('settings.sync_logs_empty')}</Caption>
      ) : (
        <ScrollView
          style={isDesktop ? { maxHeight: 360 } : undefined}
          contentContainerStyle={{ gap: 12 }}
        >
          {visibleCycles.map((cycle, index) => {
            const selected = cycleId.trim() === cycle.cycleId
            // §6.20 zebra rows: alternate the card / cardAlt tokens; the
            // selected row keeps the edit-tint highlight.
            const zebraBackground = index % 2 === 0
              ? (colors.cardAlt ?? colors.card)
              : (colors.card ?? colors.cardAlt)
            return (
            <Pressable
              key={cycle.cycleId}
              onPress={() =>
                setCycleId((prev) => (prev.trim() === cycle.cycleId ? '' : cycle.cycleId))
              }
              accessibilityRole="button"
              style={{
                borderWidth: 1,
                borderColor: selected ? colors.primary : colors.border,
                borderRadius: tokens.radius.sm,
                backgroundColor: selected
                  ? (colors.actionEdit ?? colors.cardAlt ?? colors.card)
                  : zebraBackground,
                paddingHorizontal: 12,
                paddingVertical: 8,
                gap: 2,
              }}
            >
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 8 }}>
                <Caption style={{ color: colors.text, fontWeight: '600' }}>
                  {cycle.trigger} · {shortCycleId(cycle.cycleId)}
                </Caption>
                <Caption color={cycle.outcome === 'error' ? 'danger' : 'success'}>
                  {cycle.outcome}
                </Caption>
              </View>
              <Caption color="subtext">
                {formatCycleTime(cycle.startedAt)}
                {cycle.durationMs != null ? ` · ${formatDurationMs(cycle.durationMs)}` : ''}
                {cycle.errorCount > 0
                  ? ` · ${t('settings.sync_logs_error_count', { count: cycle.errorCount })}`
                  : ''}
              </Caption>
            </Pressable>
            )
          })}
        </ScrollView>
      )}

      {isSummary && cycles.length > 3 ? (
        <Button
          label={showAllCycles ? t('settings.sync_logs_view_less') : t('settings.sync_logs_view_all')}
          variant="secondary"
          onPress={() => setShowAllCycles((current) => !current)}
          accessibilityLabel={showAllCycles ? t('settings.sync_logs_view_less') : t('settings.sync_logs_view_all')}
        />
      ) : null}

      <Button
        label={label}
        variant="edit"
        disabled={isExporting}
        onPress={() =>
          void exportLogs({
            sinceHours: RANGE_HOURS[range],
            errorsOnly,
            cycleId: cycleId.trim() || undefined,
          })
        }
      />
      {statusMessage && (
        <Caption
          color={status === 'error' ? 'danger' : 'success'}
          style={{ textAlign: 'center' }}
        >
          {statusMessage}
        </Caption>
      )}
    </Stack>
  )
}
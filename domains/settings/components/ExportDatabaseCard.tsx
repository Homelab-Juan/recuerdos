import { t } from '@/i18n'
import { Body, Button, Caption } from '@/shared/ui/components'
import { Stack } from '@/shared/ui/layout'
import { useTheme } from '@/shared/ui/theme'
import { View } from 'react-native'
import { useDatabaseExport } from '../hooks/useDatabaseExport'

export function ExportDatabaseCard() {
  const { colors, tokens } = useTheme()
  const { status, error, exportDatabase } = useDatabaseExport()

  const isExporting = status === 'exporting'
  const label = isExporting
    ? t('settings.export_db_exporting')
    : t('settings.export_db_button')

  let statusMessage: string | null = null
  if (status === 'copied') statusMessage = t('settings.export_db_copied')
  if (status === 'downloaded') statusMessage = t('settings.export_db_downloaded')
  if (status === 'error') statusMessage = error ?? t('settings.export_db_error')

  return (
    <Stack space={12}>
      <Caption color="subtext">{t('settings.export_db_description')}</Caption>
      <View
        style={{
          borderWidth: 1.5,
          borderColor: colors.border,
          borderRadius: tokens.radius.md,
          backgroundColor: colors.accentSoft,
          paddingHorizontal: 12,
          paddingVertical: 10,
        }}
      >
        <Body>{t('settings.export_db_info')}</Body>
      </View>
      <Button
        label={label}
        variant="edit"
        onPress={() => void exportDatabase()}
        disabled={isExporting}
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

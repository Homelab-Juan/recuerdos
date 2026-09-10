import React from 'react'
import { ActivityIndicator, Alert, Platform, Pressable, StyleSheet, View } from 'react-native'
import { Camera } from 'lucide-react-native'
import { useRouter } from 'expo-router'
import * as Clipboard from 'expo-clipboard'
import { useTheme } from '@/shared/ui/theme'
import { USER_SETTINGS_ROUTE } from '@/components/layout/navigationDestinations'
import { Body, Button } from '@/shared/ui/components'
import { t } from '@/i18n'
import { getReceiptImageProcessor } from '@/lib/ai'
import { useReceiptExtraction } from '../../hooks/useReceiptExtraction'
import type { ReceiptExtraction } from '../../types/receiptExtraction'
import { resolveReceiptExtraction } from '../../utils/receiptResolver'
import type { StoreCandidate, CategoryCandidate } from '../../utils/receiptResolver'

interface Props {
  stores: StoreCandidate[]
  categories: CategoryCandidate[]
  onResolved: (result: {
    extraction: ReceiptExtraction
    receiptPath: string
    resolution: ReturnType<typeof resolveReceiptExtraction>
  }) => void
}

export function ReceiptCaptureButton({ stores, categories, onResolved }: Props) {
  const { colors } = useTheme()
  const router = useRouter()
  const { state, run, cancel, reset } = useReceiptExtraction()
  const [copiedToast, setCopiedToast] = React.useState(false)

  if (Platform.OS === 'web') return null

  React.useEffect(() => {
    if (state.kind === 'done') {
      const resolution = resolveReceiptExtraction(state.extraction, stores, categories)
      onResolved({ extraction: state.extraction, receiptPath: state.receiptPath, resolution })
      reset()
    }
  }, [state, stores, categories, onResolved, reset])

  const pickFrom = React.useCallback(async (source: 'camera' | 'library') => {
    const { launchCameraAsync, launchImageLibraryAsync } = await import('expo-image-picker')
    const launcher = source === 'camera' ? launchCameraAsync : launchImageLibraryAsync
    const result = await launcher({
      mediaTypes: ['images'],
      quality: 1,
    })
    if (result.canceled) return
    const pickedUri = result.assets[0].uri
    const processor = await getReceiptImageProcessor()
    const processed = await processor.process(pickedUri)
    await run(processed.processedUri)
  }, [run])

  const handlePress = React.useCallback(() => {
    Alert.alert(t('finance.receipt_scan'), undefined, [
      { text: t('finance.receipt_camera'), onPress: () => pickFrom('camera') },
      { text: t('finance.receipt_library'), onPress: () => pickFrom('library') },
      { text: t('common.cancel'), style: 'cancel' },
    ])
  }, [pickFrom])

  const needsModel = state.kind === 'needs_model'

  return (
    <View style={styles.container}>
      {state.kind === 'idle' && (
        <Pressable
          onPress={handlePress}
          style={({ pressed }) => [
            styles.button,
            { backgroundColor: colors.card, borderColor: colors.border, opacity: pressed ? 0.7 : 1 },
          ]}
          accessibilityLabel={t('finance.receipt_scan')}
        >
          <Camera size={20} color={colors.primary ?? colors.text} />
          <Body style={[styles.label, { color: colors.primary ?? colors.text }]}>
            {t('finance.receipt_scan')}
          </Body>
        </Pressable>
      )}
      {state.kind === 'extracting' && (
        <View style={[styles.row, { backgroundColor: colors.card, borderColor: colors.border }]}>
          <ActivityIndicator size="small" color={colors.text} />
          <Body style={[styles.label, { color: colors.text }]}>{t('finance.receipt_extracting')}</Body>
          <Pressable onPress={cancel} style={styles.cancelButton}>
            <Body style={{ color: colors.danger ?? colors.text }}>{t('common.cancel')}</Body>
          </Pressable>
        </View>
      )}
      {needsModel && (
        <View style={[styles.row, { backgroundColor: colors.card, borderColor: colors.border }]}>
          <Body style={[styles.label, { color: colors.text }]}>{t('finance.receipt_model_missing')}</Body>
          <Button
            label={t('settings.ai_model_go_to_settings')}
            variant="primary"
            onPress={() => router.push(USER_SETTINGS_ROUTE)}
          />
        </View>
      )}
      {state.kind === 'error' && (
        <View style={[styles.row, { backgroundColor: colors.card, borderColor: colors.danger }]}>
          <View style={styles.errorContent}>
            <Body style={[styles.label, { color: colors.danger }]}>{state.message}</Body>
            {copiedToast && (
              <Body style={[styles.copiedToast, { color: colors.success ?? colors.text }]}>
                {t('finance.receipt_trace_copied')}
              </Body>
            )}
          </View>
          <View style={styles.errorActions}>
            {state.rawOutput && (
              <Pressable
                onPress={async () => {
                  await Clipboard.setStringAsync(state.rawOutput!)
                  setCopiedToast(true)
                  setTimeout(() => setCopiedToast(false), 2500)
                }}
                style={styles.traceButton}
              >
                <Body style={{ color: colors.primary ?? colors.text, fontSize: 12 }}>
                  {t('finance.receipt_copy_trace')}
                </Body>
              </Pressable>
            )}
            <Pressable onPress={reset} style={styles.cancelButton}>
              <Body style={{ color: colors.primary ?? colors.text }}>{t('common.retry')}</Body>
            </Pressable>
          </View>
        </View>
      )}
    </View>
  )
}

const styles = StyleSheet.create({
  container: {
    marginTop: 8,
    marginBottom: 4,
  },
  button: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 12,
    paddingHorizontal: 16,
    borderRadius: 12,
    borderWidth: 1,
    gap: 8,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 12,
    paddingHorizontal: 16,
    borderRadius: 12,
    borderWidth: 1,
    gap: 8,
  },
  label: {
    flex: 1,
    fontSize: 14,
  },
  cancelButton: {
    paddingLeft: 8,
  },
  errorContent: {
    flex: 1,
  },
  errorActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  traceButton: {
    paddingVertical: 4,
    paddingHorizontal: 8,
  },
  copiedToast: {
    fontSize: 11,
    marginTop: 2,
  },
})

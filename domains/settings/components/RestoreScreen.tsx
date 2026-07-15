import { Body, Button, TitleL } from '@/shared/ui/components'
import { Screen } from '@/shared/ui/layout'
import { ActivityIndicator, View } from 'react-native'
import { t } from '@/i18n'

export type RestoreStage = 'connecting' | 'downloading' | 'finalizing' | 'failed'

export interface RestoreScreenProps {
  /** Current stage shown to the user. */
  stage: RestoreStage
  /** Optional: total bytes pulled so far (for a percent indicator in a future iteration). */
  pulledCount?: number
  /** Called when user presses Retry. Only relevant when `stage === 'failed'`. */
  onRetry?: () => void
}

export function RestoreScreen({ stage, onRetry }: RestoreScreenProps) {
  return (
    <Screen padded={false}>
      <View
        style={{
          flex: 1,
          alignItems: 'center',
          justifyContent: 'center',
          paddingHorizontal: 24,
          gap: 16,
        }}
      >
        <TitleL align="center">{t('sync.restore.title')}</TitleL>

        {stage !== 'failed' && <ActivityIndicator />}

        {stage === 'connecting' && (
          <Body color="subtext">{t('sync.restore.connecting')}</Body>
        )}
        {stage === 'downloading' && (
          <Body color="subtext">{t('sync.restore.downloading')}</Body>
        )}
        {stage === 'finalizing' && (
          <Body color="subtext">{t('sync.restore.finalizing')}</Body>
        )}
        {stage === 'failed' && (
          <>
            <Body color="danger" align="center">
              {t('sync.restore.failed')}
            </Body>
            {onRetry && (
              <Button
                label={t('sync.restore.retry')}
                variant="primary"
                onPress={onRetry}
              />
            )}
          </>
        )}
      </View>
    </Screen>
  )
}

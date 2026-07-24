import { t } from '@/i18n';
import { Body, Button, Caption } from '@/shared/ui/components';
import { Stack } from '@/shared/ui/layout';
import { useTheme } from '@/shared/ui/theme';
import { useConfirm } from '@/shared/ui/components/sheets/ConfirmDialogProvider';
import { View } from 'react-native';

interface IngestionSecretCardProps {
  secret: string | null | undefined;
  isGenerating: boolean;
  isRegenerating: boolean;
  onCopy: () => void;
  onRegenerate: () => void;
}

export function IngestionSecretCard({
  secret,
  isGenerating,
  isRegenerating,
  onCopy,
  onRegenerate,
}: IngestionSecretCardProps) {
  const { showConfirm } = useConfirm();
  const { colors, tokens } = useTheme();

  return (
    <Stack space={12}>
      <Caption color="subtext">{t('settings.external_secret_description')}</Caption>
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
        <Body style={{ fontFamily: 'monospace' }}>
          {secret ?? t('settings.external_secret_loading')}
        </Body>
      </View>
      <Caption color="danger">{t('settings.external_secret_private_warning')}</Caption>
      <View style={{ flexDirection: 'row', alignItems: 'stretch', gap: 10 }}>
        <View style={{ flex: 1 }}>
          <Button
            label={t('settings.external_secret_copy')}
            variant="edit"
            onPress={onCopy}
            disabled={!secret || isGenerating || isRegenerating}
          />
        </View>
        <View style={{ flex: 1 }}>
          <Button
            label={t('settings.external_secret_regenerate_action')}
            variant="danger"
            onPress={() => {
              showConfirm({
                title: t('settings.external_secret_regenerate_title'),
                message: t('settings.external_secret_regenerate_message'),
                confirmLabel: t('settings.external_secret_regenerate_action'),
                destructive: true,
                onConfirm: onRegenerate,
              });
            }}
            disabled={isGenerating || isRegenerating}
          />
        </View>
      </View>
    </Stack>
  );
}

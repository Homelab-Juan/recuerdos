import { t } from '@/i18n';
import { Body, Button, Input, ThemedCard, TitleM } from '@/shared/ui/components';
import { Stack } from '@/shared/ui/layout';
import { useTheme } from '@/shared/ui/theme';

type AddFriendCardProps = {
  myUserId: string | null;
  copyUserIdMessage: string | null;
  targetUserId: string;
  setTargetUserId: (value: string) => void;
  isSending: boolean;
  sendError: string | null;
  sendSuccess: string | null;
  onCopyMyUserId: () => void;
  onSubmit: () => void;
};

export function AddFriendCard({
  myUserId,
  copyUserIdMessage,
  targetUserId,
  setTargetUserId,
  isSending,
  sendError,
  sendSuccess,
  onCopyMyUserId,
  onSubmit,
}: AddFriendCardProps) {
  const { colors } = useTheme();

  return (
    <ThemedCard>
      <Stack space={12}>
        <TitleM>{t('social.add_friend_title')}</TitleM>
        <Stack space={8}>
          <Body color="subtext">{t('social.my_id_label')}</Body>
          <Body>{myUserId ?? t('social.my_id_loading')}</Body>
          <Button
            label={t('social.copy_my_id')}
            variant="secondary"
            fullWidth={false}
            onPress={onCopyMyUserId}
            disabled={!myUserId}
          />
          {copyUserIdMessage ? <Body style={{ color: colors.success }}>{copyUserIdMessage}</Body> : null}
        </Stack>

        <Input
          label={t('social.friend_id_label')}
          placeholder={t('social.friend_id_placeholder')}
          value={targetUserId}
          onChangeText={setTargetUserId}
          autoCapitalize="none"
          autoCorrect={false}
          editable={!isSending}
          returnKeyType="send"
          onSubmitEditing={onSubmit}
        />

        {sendError ? (
          <Body color="danger" role="alert" accessibilityLiveRegion="assertive">
            {sendError}
          </Body>
        ) : null}
        {sendSuccess ? <Body style={{ color: colors.success }}>{sendSuccess}</Body> : null}

        <Button
          label={isSending ? t('social.sending_request') : t('social.send_request')}
          onPress={onSubmit}
          disabled={isSending}
        />
      </Stack>
    </ThemedCard>
  );
}

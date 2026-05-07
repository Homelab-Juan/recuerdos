import { t } from '@/i18n';
import type { Id } from '@/lib/convex/queries';
import { Body, Button, Caption, EmptyState, ThemedCard, TitleM } from '@/ui/components';
import { Stack } from '@/ui/layout';
import { useTheme } from '@/ui/theme';
import { View } from 'react-native';

type PendingRow = {
  requestId: Id<'social_friend_requests'>;
  userId: Id<'users'>;
  createdAtLabel: string;
  expiresAtLabel: string;
};

type PendingRequestsCardProps = {
  incomingRows: PendingRow[];
  outgoingRows: PendingRow[];
  isLoading: boolean;
  requestActionError: string | null;
  activeRequestActionId: string | null;
  onAccept: (requestId: Id<'social_friend_requests'>) => void;
  onReject: (requestId: Id<'social_friend_requests'>) => void;
};

export function PendingRequestsCard({
  incomingRows,
  outgoingRows,
  isLoading,
  requestActionError,
  activeRequestActionId,
  onAccept,
  onReject,
}: PendingRequestsCardProps) {
  const { colors, tokens } = useTheme();

  return (
    <ThemedCard>
      <Stack space={16}>
        <TitleM>{t('social.pending_requests_title')}</TitleM>

        {requestActionError ? <Body color="danger">{requestActionError}</Body> : null}

        <Stack space={12}>
          <Body>{t('social.pending_incoming_title')}</Body>

          {isLoading ? <Body color="subtext">{t('common.loading')}</Body> : null}

          {!isLoading && incomingRows.length === 0 ? (
            <EmptyState
              title={t('social.pending_incoming_empty_title')}
              description={t('social.pending_incoming_empty_description')}
            />
          ) : null}

          {incomingRows.map((request) => {
            const isActing = activeRequestActionId === request.requestId;
            return (
              <View
                key={request.requestId}
                style={{
                  borderWidth: 1,
                  borderColor: colors.border,
                  borderRadius: tokens.radius.md,
                  paddingHorizontal: 12,
                  paddingVertical: 12,
                  backgroundColor: colors.card,
                  gap: 8,
                }}
              >
                <Body>{t('social.request_from').replace('{userId}', request.userId)}</Body>
                <Caption color="subtext">{t('social.request_created_on').replace('{date}', request.createdAtLabel)}</Caption>
                <Caption color="subtext">{t('social.request_expires_on').replace('{date}', request.expiresAtLabel)}</Caption>
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                  <Button
                    label={isActing ? t('social.processing_request') : t('social.accept_request')}
                    variant="standard"
                    fullWidth={false}
                    onPress={() => onAccept(request.requestId)}
                    disabled={isActing}
                  />
                  <Button
                    label={t('social.reject_request')}
                    variant="danger"
                    fullWidth={false}
                    onPress={() => onReject(request.requestId)}
                    disabled={isActing}
                  />
                </View>
              </View>
            );
          })}
        </Stack>

        <Stack space={12}>
          <Body>{t('social.pending_outgoing_title')}</Body>

          {isLoading ? <Body color="subtext">{t('common.loading')}</Body> : null}

          {!isLoading && outgoingRows.length === 0 ? (
            <EmptyState
              title={t('social.pending_outgoing_empty_title')}
              description={t('social.pending_outgoing_empty_description')}
            />
          ) : null}

          {outgoingRows.map((request) => (
            <View
              key={request.requestId}
              style={{
                borderWidth: 1,
                borderColor: colors.border,
                borderRadius: tokens.radius.md,
                paddingHorizontal: 12,
                paddingVertical: 12,
                backgroundColor: colors.card,
                gap: 6,
              }}
            >
              <Body>{t('social.request_to').replace('{userId}', request.userId)}</Body>
              <Caption color="subtext">{t('social.request_created_on').replace('{date}', request.createdAtLabel)}</Caption>
              <Caption color="subtext">{t('social.request_expires_on').replace('{date}', request.expiresAtLabel)}</Caption>
            </View>
          ))}
        </Stack>
      </Stack>
    </ThemedCard>
  );
}

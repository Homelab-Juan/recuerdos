import { t } from '@/i18n';
import type { Id } from '@/lib/convex/queries';
import { Body, Button, EmptyState, ThemedCard, TitleM } from '@/shared/ui/components';
import { DataCard } from '@/shared/ui/components/DataCard';
import { Stack } from '@/shared/ui/layout';
import { useConfirm } from '@/shared/ui/components/sheets/ConfirmDialogProvider';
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
  const { showConfirm } = useConfirm();
  return (
    <ThemedCard>
      <Stack space={16}>
        <TitleM>{t('social.pending_requests_title')}</TitleM>

        {requestActionError ? (
          <Body color="danger" role="alert" accessibilityLiveRegion="assertive">
            {requestActionError}
          </Body>
        ) : null}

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
              <DataCard
                key={request.requestId}
                density="compact"
                title={t('social.request_from').replace('{userId}', request.userId)}
                subtitle={t('social.request_created_on').replace('{date}', request.createdAtLabel)}
                hint={t('social.request_expires_on').replace('{date}', request.expiresAtLabel)}
                accessibilityLabel={t('social.request_from').replace('{userId}', request.userId)}
              >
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
                    onPress={() => {
                      showConfirm({
                        title: t('social.reject_request_confirm_title'),
                        message: t('social.reject_request_confirm_message'),
                        confirmLabel: t('social.reject_request'),
                        destructive: true,
                        onConfirm: () => onReject(request.requestId),
                      });
                    }}
                    disabled={isActing}
                  />
                </View>
              </DataCard>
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
            <DataCard
              key={request.requestId}
              density="compact"
              title={t('social.request_to').replace('{userId}', request.userId)}
              subtitle={t('social.request_created_on').replace('{date}', request.createdAtLabel)}
              hint={t('social.request_expires_on').replace('{date}', request.expiresAtLabel)}
              accessibilityLabel={t('social.request_to').replace('{userId}', request.userId)}
            />
          ))}
        </Stack>
      </Stack>
    </ThemedCard>
  );
}

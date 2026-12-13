import { useCallback, useEffect, useState } from 'react';
import {
  Alert,
  Badge,
  Button,
  Card,
  Group,
  List,
  Stack,
  Text,
} from '@mantine/core';
import {
  ApiError,
  createInvitation,
  fetchInvitations,
  fetchMembers,
  issueRecovery,
  revokeInvitation,
  revokeMember,
  type Invitation,
  type Member,
  type SessionState,
} from './client';
import type { FinanceSyncStatus } from '../finance/store';

/**
 * Household management (owner/member). Mounted only for an authenticated
 * principal established from the server session — so no user-specific
 * data can render under another login. Unmounting (logout / expiry)
 * detaches everything rendered here.
 */
export function HouseholdPanel({
  session,
  onSessionExpired,
  syncStatus,
}: {
  session: SessionState;
  onSessionExpired: (reason: string) => void;
  syncStatus?: FinanceSyncStatus | null;
}) {
  const [members, setMembers] = useState<Member[]>([]);
  const [invitations, setInvitations] = useState<Invitation[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [createdToken, setCreatedToken] = useState<string | null>(null);
  const [recoveryToken, setRecoveryToken] = useState<{ login: string; token: string } | null>(null);
  const isOwner = session.household?.role === 'owner';
  const myLogin = session.user?.loginName;

  const handleError = useCallback(
    (e: unknown) => {
      if (e instanceof ApiError && e.status === 401) {
        onSessionExpired('Your session has expired or was revoked. Please log in again.');
        return;
      }
      setError(e instanceof Error ? e.message : 'Request failed.');
    },
    [onSessionExpired],
  );

  const reload = useCallback(() => {
    void fetchMembers()
      .then(setMembers)
      .catch(handleError);
    if (isOwner) {
      void fetchInvitations()
        .then(setInvitations)
        .catch(handleError);
    }
  }, [handleError, isOwner]);

  useEffect(() => {
    reload();
  }, [reload]);

  const run = (action: () => Promise<void>) => {
    setError(null);
    void action().then(reload).catch(handleError);
  };

  return (
    <Card withBorder padding="md" data-testid="household-panel">
      <Stack gap="md">
        <Group justify="space-between">
          <Text fw={600}>Household</Text>
          <Group gap="xs">
            {syncStatus && (
              <Group gap="xs" data-testid="finance-sync-status">
                <Badge color={syncStatus.online ? 'green' : 'red'} data-testid="finance-connectivity">
                  {syncStatus.online ? 'online' : 'offline'}
                </Badge>
                <Badge color="gray" data-testid="finance-pending">
                  {syncStatus.queued} queued on this device
                </Badge>
                {syncStatus.syncInAnotherTab && (
                  <Badge color="orange">sync handled by another tab</Badge>
                )}
              </Group>
            )}
            {session.household && (
              <Text size="sm" c="dimmed">
                {session.household.name} · you are{' '}
                <Badge size="sm" color={isOwner ? 'blue' : 'gray'}>
                  {session.household.role}
                </Badge>
              </Text>
            )}
          </Group>
        </Group>

        {error && (
          <Alert color="red" data-testid="household-error">
            {error}
          </Alert>
        )}

        <Stack gap="xs">
          <Text fw={600} size="sm">
            Members
          </Text>
          <List data-testid="members-list">
            {members.map((m) => (
              <List.Item key={m.id} data-testid="member-item">
                <Group gap="xs">
                  <Text size="sm">
                    {m.loginName} ({m.role}
                    {m.state === 'revoked' ? ', revoked' : ''})
                  </Text>
                  {isOwner && m.state === 'active' && m.loginName !== myLogin && (
                    <>
                      <Button
                        size="compact-xs"
                        variant="light"
                        color="orange"
                        data-testid={`recovery-btn-${m.loginName}`}
                        onClick={() =>
                          run(async () => {
                            const issued = await issueRecovery(m.id);
                            setRecoveryToken({ login: m.loginName, token: issued.token });
                          })
                        }
                      >
                        Recovery token
                      </Button>
                      <Button
                        size="compact-xs"
                        variant="light"
                        color="red"
                        data-testid={`revoke-member-btn-${m.loginName}`}
                        onClick={() => run(async () => revokeMember(m.id))}
                      >
                        Revoke access
                      </Button>
                    </>
                  )}
                </Group>
              </List.Item>
            ))}
          </List>
        </Stack>

        {recoveryToken && (
          <Alert color="yellow" title={`Recovery token for ${recoveryToken.login}`} data-testid="recovery-token-output">
            <Text size="sm" style={{ wordBreak: 'break-all' }}>
              {recoveryToken.token}
            </Text>
            <Text size="xs">Shown once — deliver it to {recoveryToken.login} over a trusted channel.</Text>
          </Alert>
        )}

        {isOwner ? (
          <Stack gap="xs">
            <Group>
              <Button
                size="sm"
                data-testid="create-invite-btn"
                onClick={() =>
                  run(async () => {
                    const created = await createInvitation();
                    setCreatedToken(created.token);
                  })
                }
              >
                Create invitation
              </Button>
            </Group>
            {createdToken && (
              <Alert
                color="yellow"
                title="Invitation token (shown once)"
                data-testid="created-invite-token"
              >
                <Text size="sm" style={{ wordBreak: 'break-all' }}>
                  {createdToken}
                </Text>
                <Text size="xs">
                  The invitee opens the app, chooses “I have an invitation”, and enters this token.
                  It expires in 72 hours and works once.
                </Text>
              </Alert>
            )}
            <Text fw={600} size="sm">
              Invitations
            </Text>
            <List data-testid="invitations-list">
              {invitations.map((inv) => (
                <List.Item key={inv.id} data-testid="invitation-item">
                  <Group gap="xs">
                    <Text size="sm">
                      {inv.state} — created {new Date(inv.createdAt).toLocaleString()}, expires{' '}
                      {new Date(inv.expiresAt).toLocaleString()}
                    </Text>
                    {inv.state === 'pending' && (
                      <Button
                        size="compact-xs"
                        variant="light"
                        color="red"
                        data-testid={`revoke-invite-btn-${inv.id}`}
                        onClick={() => run(async () => revokeInvitation(inv.id))}
                      >
                        Revoke
                      </Button>
                    )}
                  </Group>
                </List.Item>
              ))}
            </List>
          </Stack>
        ) : (
          <Text size="sm" c="dimmed" data-testid="member-note">
            Only the household owner can create invitations or revoke memberships.
          </Text>
        )}
      </Stack>
    </Card>
  );
}

import { useCallback, useEffect, useState } from 'react';
import { Alert, Badge, Button } from '@mantine/core';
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

/**
 * Household management (owner/member). Mounted only for an authenticated
 * principal established from the server session — so no user-specific
 * data can render under another login. Unmounting (logout / expiry)
 * detaches everything rendered here.
 */
export function HouseholdPanel({
  session,
  onSessionExpired,
}: {
  session: SessionState;
  onSessionExpired: (reason: string) => void;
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
    <section className="rz-panel" data-testid="household-panel">
      <div className="rz-panel-head">
        <h2 className="rz-section-title">Household</h2>
        {session.household && (
          <div className="rz-head-meta">
            <span>{session.household.name}</span>
            <Badge size="sm" color={isOwner ? 'blue' : 'gray'}>
              {session.household.role}
            </Badge>
          </div>
        )}
      </div>

      {error && (
        <Alert color="red" data-testid="household-error">
          {error}
        </Alert>
      )}

      <div className="rz-household-block">
        <h3 className="rz-sub-title">Members</h3>
        <div className="rz-list" data-testid="members-list">
          {members.map((m) => (
            <div className="rz-setting-row" key={m.id} data-testid="member-item">
              <div className="rz-row-main">
                <span className="rz-row-title">{m.loginName}</span>
                <span className="rz-row-meta rz-meta-wrap">
                  {m.role}
                  {m.state === 'revoked' ? ', revoked' : ''}
                </span>
              </div>
              {isOwner && m.state === 'active' && m.loginName !== myLogin && (
                <div className="rz-setting-actions">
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
                </div>
              )}
            </div>
          ))}
        </div>
      </div>

      {recoveryToken && (
        <Alert
          color="yellow"
          title={`Recovery token for ${recoveryToken.login}`}
          data-testid="recovery-token-output"
          mt="sm"
        >
          <p className="rz-token-value">{recoveryToken.token}</p>
          <p className="rz-token-note">
            Shown once. Deliver it to {recoveryToken.login} over a trusted channel.
          </p>
        </Alert>
      )}

      {isOwner ? (
        <div className="rz-form-block">
          <div className="rz-actions">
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
          </div>
          {createdToken && (
            <Alert
              color="yellow"
              title="Invitation token (shown once)"
              data-testid="created-invite-token"
            >
              <p className="rz-token-value">{createdToken}</p>
              <p className="rz-token-note">
                The invitee opens the app, chooses “I have an invitation”, and enters this
                token. It expires in 72 hours and works once.
              </p>
            </Alert>
          )}
          <h3 className="rz-sub-title">Invitations</h3>
          {invitations.length === 0 ? (
            <p className="rz-panel-sub">No invitations created yet.</p>
          ) : (
            <div className="rz-list" data-testid="invitations-list">
              {invitations.map((inv) => (
                <div className="rz-setting-row" key={inv.id} data-testid="invitation-item">
                  <div className="rz-row-main">
                    <span className="rz-row-title">{inv.state}</span>
                    <span className="rz-row-meta rz-meta-wrap">
                      Created {new Date(inv.createdAt).toLocaleString()}, expires{' '}
                      {new Date(inv.expiresAt).toLocaleString()}
                    </span>
                  </div>
                  {inv.state === 'pending' && (
                    <div className="rz-setting-actions">
                      <Button
                        size="compact-xs"
                        variant="light"
                        color="red"
                        data-testid={`revoke-invite-btn-${inv.id}`}
                        onClick={() => run(async () => revokeInvitation(inv.id))}
                      >
                        Revoke
                      </Button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      ) : (
        <p className="rz-panel-sub rz-panel-note" data-testid="member-note">
          Only the household owner can create invitations or revoke memberships.
        </p>
      )}
    </section>
  );
}

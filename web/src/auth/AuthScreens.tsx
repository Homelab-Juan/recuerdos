import { useState } from 'react';
import { Alert, Button, PasswordInput, TextInput } from '@mantine/core';
import {
  ApiError,
  acceptInvitation,
  login,
  redeemRecovery,
  type SessionState,
} from './client';

function errorText(error: unknown, fallback: string): string {
  if (error instanceof ApiError) {
    if (error.code === 'invalid_credentials') return 'Invalid login identifier or password.';
    if (error.code === 'invalid_invitation') {
      return 'This invitation is invalid or has expired. Ask the household owner for a new one.';
    }
    if (error.code === 'invalid_token') {
      return 'This recovery token is invalid or has expired. Ask the household owner for a new one.';
    }
    if (error.code === 'rate_limited') return 'Too many failed attempts. Wait a moment and try again.';
    return error.message;
  }
  return fallback;
}

export function LoginScreen({
  onLoggedIn,
  onShowInvite,
}: {
  onLoggedIn: (s: SessionState) => void;
  onShowInvite: () => void;
}) {
  const [loginName, setLoginName] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [showRecovery, setShowRecovery] = useState(false);

  const submit = () => {
    // The Enter key bypasses the disabled button: guard here so a
    // half-filled form gets human wording instead of the server's
    // "loginName and password are required" (an API field name leaking).
    if (!loginName.trim() || !password) {
      setError('Enter your login identifier and password.');
      return;
    }
    setBusy(true);
    setError(null);
    void login(loginName.trim(), password)
      .then(onLoggedIn)
      .catch((e: unknown) => setError(errorText(e, 'Login failed.')))
      .finally(() => setBusy(false));
  };

  return (
    <section className="rz-auth-card" data-testid="login-screen" aria-labelledby="login-title">
      <header className="rz-auth-head">
        <h1 className="rz-auth-title" id="login-title">
          Log in
        </h1>
        <p className="rz-auth-sub">
          The household ledger for shared money, health and training.
        </p>
      </header>
      {error && (
        <Alert color="red" data-testid="login-error">
          {error}
        </Alert>
      )}
      <div className="rz-auth-form">
        <TextInput
          label="Login identifier"
          data-testid="login-name"
          value={loginName}
          onChange={(e) => setLoginName(e.currentTarget.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') submit();
          }}
          autoComplete="username"
        />
        <PasswordInput
          label="Password"
          data-testid="login-password"
          value={password}
          onChange={(e) => setPassword(e.currentTarget.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') submit();
          }}
          autoComplete="current-password"
          visibilityToggleFocusable
        />
        <Button
          onClick={submit}
          loading={busy}
          disabled={!loginName.trim() || !password}
          data-testid="login-btn"
          fullWidth
        >
          Log in
        </Button>
      </div>
      <div className="rz-auth-alt">
        <Button variant="subtle" onClick={onShowInvite} data-testid="show-invite-btn" fullWidth>
          I have an invitation: accept it
        </Button>
        <Button
          variant="subtle"
          onClick={() => setShowRecovery((v) => !v)}
          data-testid="show-recovery-btn"
          fullWidth
        >
          Redeem a recovery token
        </Button>
      </div>
      {showRecovery && <RecoveryForm onLoggedIn={onLoggedIn} />}
      <p className="rz-auth-note">
        Accounts are created by invitation only. If you forgot your password, the household
        owner can issue a one-time recovery token.
      </p>
    </section>
  );
}

function RecoveryForm({ onLoggedIn }: { onLoggedIn: (s: SessionState) => void }) {
  const [token, setToken] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);

  const submit = () => {
    setError(null);
    void redeemRecovery(token.trim(), password)
      .then(onLoggedIn)
      .catch((e: unknown) => setError(errorText(e, 'Recovery failed.')));
  };

  return (
    <div className="rz-auth-recovery" data-testid="recovery-form">
      <h2 className="rz-auth-recovery-title">Set a new password</h2>
      {error && (
        <Alert color="red" data-testid="recovery-error">
          {error}
        </Alert>
      )}
      <TextInput
        label="Recovery token"
        data-testid="recovery-token"
        value={token}
        onChange={(e) => setToken(e.currentTarget.value)}
      />
      <PasswordInput
        label="New password (at least 12 characters)"
        data-testid="recovery-password"
        value={password}
        onChange={(e) => setPassword(e.currentTarget.value)}
        visibilityToggleFocusable
      />
      <Button
        onClick={submit}
        disabled={!token.trim() || !password}
        data-testid="recovery-submit-btn"
        fullWidth
      >
        Set new password
      </Button>
    </div>
  );
}

export function InviteAcceptScreen({
  initialToken,
  currentUser,
  onAccepted,
  onBack,
}: {
  initialToken: string;
  currentUser?: string;
  onAccepted: (s: SessionState) => void;
  onBack: () => void;
}) {
  const [token, setToken] = useState(initialToken);
  const [loginName, setLoginName] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = () => {
    setBusy(true);
    setError(null);
    const input = currentUser
      ? { token: token.trim() }
      : { token: token.trim(), loginName: loginName.trim(), password };
    void acceptInvitation(input)
      .then(onAccepted)
      .catch((e: unknown) => setError(errorText(e, 'Could not accept this invitation.')))
      .finally(() => setBusy(false));
  };

  return (
    <section className="rz-auth-card" data-testid="invite-screen" aria-labelledby="invite-title">
      <header className="rz-auth-head">
        <h1 className="rz-auth-title" id="invite-title">
          Accept invitation
        </h1>
        <p className="rz-auth-sub">
          Join a household with the one-time token from its owner.
        </p>
      </header>
      {error && (
        <Alert color="red" data-testid="invite-error">
          {error}
        </Alert>
      )}
      <div className="rz-auth-form">
        <TextInput
          label="Invitation token"
          data-testid="invite-token"
          value={token}
          onChange={(e) => setToken(e.currentTarget.value)}
        />
        {!currentUser && (
          <>
            <TextInput
              label="Choose a login identifier"
              data-testid="invite-login"
              value={loginName}
              onChange={(e) => setLoginName(e.currentTarget.value)}
              autoComplete="username"
            />
            <PasswordInput
              label="Choose a password (at least 12 characters)"
              data-testid="invite-password"
              value={password}
              onChange={(e) => setPassword(e.currentTarget.value)}
              autoComplete="new-password"
              visibilityToggleFocusable
            />
          </>
        )}
        {currentUser && (
          <p className="rz-auth-note">
            You are logged in as <strong>{currentUser}</strong> and will join this household.
          </p>
        )}
        <Button
          onClick={submit}
          loading={busy}
          disabled={!token.trim() || (!currentUser && (!loginName.trim() || !password))}
          data-testid="invite-accept-btn"
          fullWidth
        >
          Accept invitation
        </Button>
      </div>
      <div className="rz-auth-alt">
        <Button variant="subtle" onClick={onBack} data-testid="invite-back-btn" fullWidth>
          Back to login
        </Button>
      </div>
    </section>
  );
}

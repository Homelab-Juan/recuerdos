import { useState } from 'react';
import {
  Alert,
  Button,
  Card,
  PasswordInput,
  Stack,
  Text,
  TextInput,
  Title,
} from '@mantine/core';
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
    <Card withBorder padding="lg" maw={420} mx="auto" data-testid="login-screen">
      <Stack gap="md">
        <Title order={3}>Log in</Title>
        {error && (
          <Alert color="red" data-testid="login-error">
            {error}
          </Alert>
        )}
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
        <Button onClick={submit} loading={busy} disabled={!loginName.trim() || !password} data-testid="login-btn">
          Log in
        </Button>
        <Button variant="subtle" onClick={onShowInvite} data-testid="show-invite-btn">
          I have an invitation — accept it
        </Button>
        <Button variant="subtle" onClick={() => setShowRecovery((v) => !v)} data-testid="show-recovery-btn">
          Redeem a recovery token
        </Button>
        {showRecovery && <RecoveryForm onLoggedIn={onLoggedIn} />}
        <Text size="xs" c="dimmed">
          Accounts are created by invitation only. If you forgot your password, the household
          owner can issue a one-time recovery token.
        </Text>
      </Stack>
    </Card>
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
    <Stack gap="sm" data-testid="recovery-form">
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
      <Button onClick={submit} disabled={!token.trim() || !password} data-testid="recovery-submit-btn">
        Set new password
      </Button>
    </Stack>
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
    <Card withBorder padding="lg" maw={420} mx="auto" data-testid="invite-screen">
      <Stack gap="md">
        <Title order={3}>Accept invitation</Title>
        {error && (
          <Alert color="red" data-testid="invite-error">
            {error}
          </Alert>
        )}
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
          <Text size="sm">
            You are logged in as <strong>{currentUser}</strong> and will join this household.
          </Text>
        )}
        <Button
          onClick={submit}
          loading={busy}
          disabled={!token.trim() || (!currentUser && (!loginName.trim() || !password))}
          data-testid="invite-accept-btn"
        >
          Accept invitation
        </Button>
        <Button variant="subtle" onClick={onBack} data-testid="invite-back-btn">
          Back to login
        </Button>
      </Stack>
    </Card>
  );
}

import { Anchor, Group, Stack, Text } from '@mantine/core';
import { ArrowSquareOut } from '@phosphor-icons/react';
import { t } from '../copy/en';

/**
 * openGym rendered inside Recuerdos (ADR 0025 D2): the house training
 * plane framed as a same-site iframe under the training domain. Nothing
 * is re-implemented here — openGym's UI upgrades with the image tag, and
 * this page only frames it plus offers the one-time top-level sign-in
 * the frame's session depends on (same-site Lax cookie; the chart
 * overrides openGym's `frame-ancestors 'none'` for the Recuerdos
 * origin). The passkey ceremony inside a frame is the known risk, so
 * the top-level sign-in is always one click away.
 *
 * Local dev (localhost:5173) is cross-site against juancasa.party, so
 * the frame shows openGym's own sign-in there — sign in in-frame or in
 * the top-level tab; both land the session.
 */
export const OPENGYM_URL = 'https://opengym.juancasa.party';

export function OpenGymEmbedPage() {
  return (
    <Stack gap="sm" data-testid="opengym-embed-page">
      <Group justify="space-between" wrap="nowrap" gap="md">
        <Text size="sm" c="dimmed" maw="78ch">
          {t('training.opengym.hint')}
        </Text>
        <Anchor
          href={OPENGYM_URL}
          target="_blank"
          rel="noopener noreferrer"
          data-testid="opengym-embed-open-tab"
          style={{ whiteSpace: 'nowrap', flexShrink: 0 }}
        >
          <Group gap={6} wrap="nowrap">
            <ArrowSquareOut size={16} aria-hidden="true" />
            {t('training.opengym.openTab')}
          </Group>
        </Anchor>
      </Group>
      <iframe
        src={OPENGYM_URL}
        title={t('training.opengym.frameTitle')}
        data-testid="opengym-embed-frame"
        // Passkeys inside the frame when the browser allows them; the
        // top-level sign-in above is the fallback when it does not.
        allow="publickey-credentials-get"
        style={{
          width: '100%',
          // Leave room for the shell (header + domain navbar + page
          // padding + the hint row) on desktop; mobile scrolls the few
          // extra px inside the frame rather than clipping it.
          height: 'calc(100dvh - 260px)',
          minHeight: 480,
          border: '1px solid var(--rz-border)',
          borderRadius: 8,
          backgroundColor: 'var(--rz-topbar)',
        }}
      />
    </Stack>
  );
}
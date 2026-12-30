import { ActionIcon, Box } from '@mantine/core';
import { ChatCircleText } from '@phosphor-icons/react';
import { t } from '../copy/en';

/**
 * The chat entry (M1b, ADR 0027 D6; DESIGN §5.1): a left chat FAB
 * opposite the existing right `+` FAB (balanced thumb reach), visible
 * at ALL viewports — chat registers no route/tab-bar destination, so
 * the FAB is its only entry. Geometry mirrors PrimaryActionFab exactly:
 * 56px round ActionIcon, fixed above the mobile tab bar at the same
 * bottom offset, below Mantine Drawer's layer (200) so an open sheet
 * covers it, same accent vars + shadow. The icon set is the app's
 * (Phosphor — CoachPanel's ChatCircleText).
 */
export function ChatFab({ onOpen }: { onOpen: () => void }) {
  return (
    <Box
      style={{
        position: 'fixed',
        left: 16,
        bottom: 'calc(68px + env(safe-area-inset-bottom) + 16px)',
        // Below Mantine Drawer's layer (200) so an open sheet covers the FAB.
        zIndex: 100,
      }}
    >
      <ActionIcon
        size={56}
        radius="xl"
        variant="filled"
        aria-label={t('chat.open')}
        data-testid="chat-fab"
        onClick={onOpen}
        style={{
          backgroundColor: 'var(--rz-accent)',
          color: 'var(--rz-accent-fg)',
          boxShadow: '0 4px 16px rgba(0, 0, 0, 0.35)',
        }}
      >
        <ChatCircleText size={26} />
      </ActionIcon>
    </Box>
  );
}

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
 * covers it, same accent vars + shadow. On desktop the FAB clears the
 * persistent ledger sidebar (rz-chat-fab in theme.css). The icon set is
 * the app's (Phosphor — CoachPanel's ChatCircleText).
 */
export function ChatFab({ onOpen }: { onOpen: () => void }) {
  return (
    <Box className="rz-chat-fab">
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
          boxShadow: 'var(--rz-shadow-2)',
        }}
      >
        <ChatCircleText size={26} />
      </ActionIcon>
    </Box>
  );
}

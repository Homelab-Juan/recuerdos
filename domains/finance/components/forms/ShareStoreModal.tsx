import { t } from '@/i18n';
import { SharedEditorModal } from '@/shared/ui/components';

import { useShareStoreModal } from '../../hooks/useShareStoreModal';
import { ShareEntitySheet } from './ShareEntitySheet';

type ShareStoreTarget = {
  id: string;
  name: string;
};

type ShareStoreModalProps = {
  visible: boolean;
  onClose: () => void;
  store: ShareStoreTarget | null;
};

/**
 * @deprecated Use `ShareEntitySheet entityType="store"` directly.
 * Kept for backward-compatibility with existing callers.
 */
export function ShareStoreModal({ visible, onClose, store }: ShareStoreModalProps) {
  return (
    <ShareEntitySheet
      visible={visible}
      onClose={onClose}
      entity={store}
      entityType="store"
    />
  );
}

// Note: the dedicated modal is preserved as a thin wrapper for
// callers that already used it. New code should go through
// `ShareEntitySheet` directly.
void SharedEditorModal;
void t;
void useShareStoreModal;

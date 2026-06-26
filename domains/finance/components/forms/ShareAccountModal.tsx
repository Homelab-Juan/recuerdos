import { getLocale, t } from '@/i18n';
import { Body, EmptyState, Micro, SharedEditorModal } from '@/shared/ui/components';
import { DataCard } from '@/shared/ui/components/DataCard';
import { useTheme } from '@/shared/ui/theme';
import { Circle, CircleCheck, Share2, Trash2, User } from 'lucide-react-native';
import { Image, Pressable, ScrollView, StyleSheet, View, useWindowDimensions } from 'react-native';

import { useShareAccountModal } from '../../hooks/useShareAccountModal';
import { ShareEntitySheet } from './ShareEntitySheet';

type ShareAccountTarget = {
  id: string;
  name: string;
};

type ShareAccountModalProps = {
  visible: boolean;
  onClose: () => void;
  account: ShareAccountTarget | null;
};

/**
 * @deprecated Use `ShareEntitySheet entityType="account"` directly.
 * Kept for backward-compatibility with existing callers.
 */
export function ShareAccountModal({ visible, onClose, account }: ShareAccountModalProps) {
  return (
    <ShareEntitySheet
      visible={visible}
      onClose={onClose}
      entity={account}
      entityType="account"
    />
  );
}

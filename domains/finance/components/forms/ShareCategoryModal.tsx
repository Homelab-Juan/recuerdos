import { getLocale, t } from '@/i18n';
import { Body, EmptyState, Micro, SharedEditorModal } from '@/shared/ui/components';
import { DataCard } from '@/shared/ui/components/DataCard';
import { useTheme } from '@/shared/ui/theme';
import { Circle, CircleCheck, Share2, Trash2, User } from 'lucide-react-native';
import { Image, Pressable, ScrollView, StyleSheet, View, useWindowDimensions } from 'react-native';

import { useShareCategoryModal } from '../../hooks/useShareCategoryModal';
import { ShareEntitySheet } from './ShareEntitySheet';

type ShareCategoryTarget = {
  id: string;
  name: string;
};

type ShareCategoryModalProps = {
  visible: boolean;
  onClose: () => void;
  category: ShareCategoryTarget | null;
};

/**
 * @deprecated Use `ShareEntitySheet entityType="category"` directly.
 * Kept for backward-compatibility with existing callers.
 */
export function ShareCategoryModal({ visible, onClose, category }: ShareCategoryModalProps) {
  return (
    <ShareEntitySheet
      visible={visible}
      onClose={onClose}
      entity={category}
      entityType="category"
    />
  );
}

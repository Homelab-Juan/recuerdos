import { t } from '@/i18n';
import React from 'react';

import { Body } from '@/shared/ui/components/Typography';
import { Sheet } from './Sheet';

type ConfirmDialogProps = {
  visible: boolean;
  title: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  destructive?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
};

export function ConfirmDialog({
  visible,
  title,
  message,
  confirmLabel,
  cancelLabel,
  destructive,
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  return (
    <Sheet
      visible={visible}
      onClose={onCancel}
      mode="edit"
      title={title}
      footerActions={{
        cancel: { onPress: onCancel, label: cancelLabel ?? t('common.cancel') },
        destructive: {
          label: confirmLabel ?? t('common.delete'),
          onPress: onConfirm,
        },
      }}
    >
      <Body>{message}</Body>
    </Sheet>
  );
}

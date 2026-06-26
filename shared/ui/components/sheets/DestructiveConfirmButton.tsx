import { Button } from '@/shared/ui/components/Button';
import { t } from '@/i18n';
import { Trash2 } from 'lucide-react-native';
import React from 'react';
import { Alert, View } from 'react-native';

type DestructiveConfirmButtonProps = {
  label: string;
  onConfirm: () => void;
  confirmTitle: string;
  confirmMessage: string;
  confirmActionLabel: string;
  cancelLabel?: string;
  loading?: boolean;
  disabled?: boolean;
  leftIcon?: React.ReactNode;
};

export function DestructiveConfirmButton({
  label,
  onConfirm,
  confirmTitle,
  confirmMessage,
  confirmActionLabel,
  cancelLabel,
  loading,
  disabled,
  leftIcon,
}: DestructiveConfirmButtonProps) {
  const handlePress = () => {
    Alert.alert(
      confirmTitle,
      confirmMessage,
      [
        { text: cancelLabel ?? t('common.cancel'), style: 'cancel' },
        {
          text: confirmActionLabel,
          style: 'destructive',
          onPress: onConfirm,
        },
      ],
      { cancelable: true },
    );
  };

  return (
    <View style={{ width: '100%' }}>
      <Button
        label={loading ? t('common.loading') : label}
        variant="danger"
        onPress={handlePress}
        disabled={disabled || loading}
        leftIcon={leftIcon ?? <Trash2 size={16} />}
        fullWidth
      />
    </View>
  );
}

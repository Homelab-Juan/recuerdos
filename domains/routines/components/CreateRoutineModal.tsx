import { t } from '@/i18n';
import { Button, Input, Modal, TitleM } from '@/ui/components';
import { Stack } from '@/ui/layout';
import { useTheme } from '@/ui/theme';
import React, { useState } from 'react';

type CreateRoutineModalProps = {
  visible: boolean;
  onCreate: (name: string) => void;
  onClose: () => void;
};

export function CreateRoutineModal({ visible, onCreate, onClose }: CreateRoutineModalProps) {
  const { colors } = useTheme();
  const [name, setName] = useState('');

  const commit = () => {
    const trimmed = name.trim();
    if (!trimmed) return;
    onCreate(trimmed);
    setName('');
    onClose();
  };

  return (
    <Modal visible={visible} onClose={onClose}>
      <Stack space={12}>
        <TitleM>{t('routines.new_routine')}</TitleM>
        <Input
          value={name}
          onChangeText={setName}
          placeholder={t('routines.new_routine_placeholder')}
          autoFocus
          returnKeyType="done"
          onSubmitEditing={commit}
          style={{ borderColor: colors.border, backgroundColor: colors.card }}
        />
        <Button label={t('routines.create_routine')} onPress={commit} disabled={!name.trim()} variant="edit" />
      </Stack>
    </Modal>
  );
}

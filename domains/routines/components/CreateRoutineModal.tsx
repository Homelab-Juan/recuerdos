import { t } from '@/i18n';
import { Input } from '@/shared/ui/components';
import { useTheme } from '@/shared/ui/theme';
import React, { useState } from 'react';

import { Sheet } from '@/shared/ui/components/sheets/Sheet';
import { SheetSection } from '@/shared/ui/components/sheets/SheetSection';

type CreateRoutineModalProps = {
  visible: boolean;
  onCreate: (name: string) => void;
  onClose: () => void;
};

export function CreateRoutineModal({ visible, onCreate, onClose }: CreateRoutineModalProps) {
  // useTheme remainder: TextInput `placeholderTextColor` takes a string.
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
    <Sheet
      visible={visible}
      onClose={onClose}
      mode="single"
      title={t('routines.new_routine')}
      footerActions={{
        action: {
          label: t('routines.create_routine'),
          onPress: commit,
          variant: 'primary',
          disabled: !name.trim(),
        },
      }}
    >
      <SheetSection>
        <Input
          value={name}
          onChangeText={setName}
          label={t('routines.new_routine')}
          placeholder={t('routines.new_routine_placeholder')}
          autoFocus
          returnKeyType="done"
          onSubmitEditing={commit}
          placeholderTextColor={colors.subtext}
        />
      </SheetSection>
    </Sheet>
  );
}

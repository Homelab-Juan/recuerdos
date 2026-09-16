import { t } from '@/i18n';
import { useWideLayout } from '@/shared/hooks';
import { Body, Input } from '@/shared/ui/components';
import { useTheme } from '@/shared/ui/theme';
import { Trash2 } from 'lucide-react-native';
import React from 'react';
import { View } from 'react-native';

import { ChipGroup } from '@/shared/ui/components/sheets/ChipGroup';
import { DatePickerField } from '@/shared/ui/components/sheets/DatePickerField';
import { DestructiveConfirmButton } from '@/shared/ui/components/sheets/DestructiveConfirmButton';
import { Sheet } from '@/shared/ui/components/sheets/Sheet';
import { SheetSection } from '@/shared/ui/components/sheets/SheetSection';

type SideEffectEntry = {
  effect: string;
  severity?: number;
};

type InjectionDayEditorProps = {
  visible: boolean;
  cycleDay: number;
  sideEffects: readonly string[];
  initialEffects: SideEffectEntry[];
  initialNotes: string;
  initialDayKey: string;
  hasExistingEntry: boolean;
  onClose: () => void;
  onSave: (payload: { dayKey: string; sideEffects: SideEffectEntry[]; notes?: string }) => void;
  onDelete: () => void;
  optionLabel: (domain: 'effects', value: string) => string;
};

export function InjectionDayEditor({
  visible,
  cycleDay,
  sideEffects,
  initialEffects,
  initialNotes,
  initialDayKey,
  hasExistingEntry,
  onClose,
  onSave,
  onDelete,
  optionLabel,
}: InjectionDayEditorProps) {
  // useTheme remainder: Input `placeholderTextColor` takes a plain color string, not a className.
  const { colors } = useTheme();
  // §7.10: 480px card on desktop; near-full-screen on narrow viewports.
  const wide = useWideLayout();
  const [dayKey, setDayKey] = React.useState(initialDayKey);
  const [selectedEffects, setSelectedEffects] = React.useState<string[]>([]);
  const [notes, setNotes] = React.useState('');
  const [severityMap, setSeverityMap] = React.useState<Record<string, string>>({});

  React.useEffect(() => {
    if (!visible) {
      return;
    }
    const nextSelected = initialEffects.map((item) => item.effect);
    const nextSeverity: Record<string, string> = {};
    for (const item of initialEffects) {
      if (typeof item.severity === 'number') {
        nextSeverity[item.effect] = String(item.severity);
      }
    }
    setSelectedEffects(nextSelected);
    setSeverityMap(nextSeverity);
    setNotes(initialNotes);
    setDayKey(initialDayKey);
  }, [visible, initialEffects, initialNotes, initialDayKey]);

  const toggleEffect = (effect: string) => {
    setSelectedEffects((prev) => (prev.includes(effect) ? prev.filter((item) => item !== effect) : [...prev, effect]));
  };

  const handleSave = () => {
    const payload = selectedEffects.map((effect) => {
      const raw = severityMap[effect] ?? '';
      const value = Number.parseInt(raw, 10);
      return Number.isNaN(value) ? { effect } : { effect, severity: value };
    });

    onSave({
      dayKey,
      sideEffects: payload,
      ...(notes.trim() ? { notes: notes.trim() } : {}),
    });
  };

  return (
    <Sheet
      visible={visible}
      onClose={onClose}
      mode="edit"
      title={t('health.day_editor_title').replace('{day}', `D${cycleDay}`)}
      width={wide ? 480 : undefined}
      footerActions={{
        cancel: { onPress: onClose },
        save: { onPress: handleSave, label: t('common.save') },
        ...(hasExistingEntry
          ? {
              destructive: {
                onPress: onDelete,
                label: t('common.delete'),
              },
            }
          : {}),
      }}
    >
      {hasExistingEntry ? (
        <SheetSection label={t('health.history_date_label')}>
          <DatePickerField
            value={dayKey}
            onChange={setDayKey}
          />
        </SheetSection>
      ) : null}

      <SheetSection>
        <ChipGroup<string>
          options={sideEffects.map((effect) => ({ value: effect, label: optionLabel('effects', effect) }))}
          multiValue={selectedEffects}
          onMultiChange={(values) => setSelectedEffects(values)}
        />
      </SheetSection>

      {selectedEffects.length > 0 ? (
        <SheetSection label={t('health.side_effects')}>
          {selectedEffects.map((effect) => (
            <View key={`sev-${effect}`} style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 8 }}>
              <Body style={{ flex: 1, fontWeight: '600', minWidth: 140 }}>{optionLabel('effects', effect)}</Body>
              <Input
                value={severityMap[effect] ?? ''}
                onChangeText={(value) => setSeverityMap((prev) => ({ ...prev, [effect]: value }))}
                keyboardType="number-pad"
                placeholder={t('health.severity_optional')}
                placeholderTextColor={colors.subtext}
              />
            </View>
          ))}
        </SheetSection>
      ) : null}

      <SheetSection label={t('common.optional_note')}>
        <Input
          value={notes}
          onChangeText={setNotes}
          placeholder={t('common.optional_note')}
          placeholderTextColor={colors.subtext}
        />
      </SheetSection>
    </Sheet>
  );
}

import { useCurrentUserId } from '@/lib/auth';
import { trackerRepository } from '@/lib/repositories';
import { Sheet } from '@/shared/ui/components/sheets/Sheet';
import { SheetSection } from '@/shared/ui/components/sheets/SheetSection';
import { FloatingActionButton, Body } from '@/shared/ui/components';
import { toDayKey } from '@/shared/utils/dateUtils';
import { t } from '@/i18n';
import { useCallback, useState } from 'react';
import { DEFAULT_MEDICATIONS, DEFAULT_SIDE_EFFECTS, INJECTION_SITES } from '../constants';
import { optionLabel } from '../healthFormatting';
import { warnIfDuplicateTrackers } from '../devLog';
import { useHealthQuickActions } from '../hooks/useHealthQuickActions';
import { EntryEditModal } from './editors/EntryEditModal';
import { HealthActionPickerModal } from './HealthActionPickerModal';

export function HealthQuickActionsFab() {
  const userId = useCurrentUserId();
  const [showInjectionActions, setShowInjectionActions] = useState(false);
  const [measurementFields, setMeasurementFields] = useState<string[]>([]);
  const [showPicker, setShowPicker] = useState(false);
  const quickActions = useHealthQuickActions();

  const handleOpen = useCallback(() => {
    setShowPicker(true);
    if (!userId) return;
    Promise.all([
      trackerRepository.list(userId, { type: 'medication' }),
      trackerRepository.list(userId, { type: 'measurement' }),
    ]).then(([medTrackers, measTrackers]) => {
      warnIfDuplicateTrackers(medTrackers, 'medication', 'HealthQuickActionsFab');
      warnIfDuplicateTrackers(measTrackers, 'measurement', 'HealthQuickActionsFab');
      const medTracker = medTrackers[0];
      if (!medTracker) { setShowInjectionActions(false); }
      else {
        const config = (medTracker.config as Record<string, unknown>) ?? {};
        setShowInjectionActions(config.selectedMedication !== 'none');
      }

      const measTracker = measTrackers[0];
      if (measTracker) {
        const config = (measTracker.config as Record<string, unknown>) ?? {};
        const raw = Array.isArray(config.fields) ? config.fields : [];
        setMeasurementFields(raw.filter((f): f is string => typeof f === 'string'));
      } else {
        setMeasurementFields([]);
      }
    });
  }, [userId]);

  const handleClosePicker = useCallback(() => {
    setShowPicker(false);
  }, []);

  const handleSelectAction = useCallback((action: Parameters<typeof quickActions.setActiveAction>[0]) => {
    setShowPicker(false);
    if (action === 'effects') {
      void quickActions.handleEffectsPress();
    } else {
      quickActions.setActiveAction(action);
    }
  }, [quickActions]);

  const handleClose = useCallback(() => {
    quickActions.closeAction();
  }, [quickActions]);

  const todayKey = toDayKey(new Date());

  return (
    <>
      <FloatingActionButton onPress={handleOpen} accessibilityLabel={t('health.quick_actions')} />

      <HealthActionPickerModal
        visible={showPicker}
        onClose={handleClosePicker}
        onSelectAction={handleSelectAction}
        showInjectionActions={showInjectionActions}
      />

      <Sheet
        visible={quickActions.activeAction === 'effects' && !quickActions.activeCycleDay}
        onClose={handleClose}
        mode="single"
        title={t('health.log_side_effects')}
        footerActions={{
          action: {
            label: t('health.log_injection'),
            onPress: () => { quickActions.setActiveAction('injection'); },
            variant: 'primary',
          },
        }}
      >
        <SheetSection>
          <Body color="subtext">{t('health.no_active_cycle')}</Body>
        </SheetSection>
      </Sheet>

      <EntryEditModal
        visible={quickActions.activeAction === 'weight'}
        mode="weight"
        title={t('health.log_weight')}
        initialDayKey={todayKey}
        initialWeight=""
        initialNote=""
        onClose={handleClose}
        optionLabel={optionLabel}
        onSaveWeight={(payload) => {
          void quickActions.handleLogWeight(payload);
        }}
      />

      <EntryEditModal
        visible={quickActions.activeAction === 'measurements'}
        mode="measurements"
        title={t('health.log_measurements')}
        initialDayKey={todayKey}
        initialMeasurementValues={{}}
        measurementFields={measurementFields}
        initialNote=""
        onClose={handleClose}
        optionLabel={optionLabel}
        onSaveMeasurements={(payload) => {
          void quickActions.handleLogMeasurements(payload);
        }}
      />

      <EntryEditModal
        visible={quickActions.activeAction === 'blood_pressure'}
        mode="health_measurement"
        title={t('health.log_blood_pressure')}
        healthMeasurementType="blood_pressure"
        initialOccurredAt={Date.now()}
        initialHealthMeasurementValues={{}}
        initialNote=""
        onClose={handleClose}
        optionLabel={optionLabel}
        onSaveHealthMeasurement={(payload) => {
          void quickActions.handleCreateHealthMeasurement(payload);
        }}
      />

      <EntryEditModal
        visible={quickActions.activeAction === 'glucose'}
        mode="health_measurement"
        title={t('health.log_blood_glucose')}
        healthMeasurementType="glucose"
        initialOccurredAt={Date.now()}
        initialHealthMeasurementValues={{}}
        initialNote=""
        onClose={handleClose}
        optionLabel={optionLabel}
        onSaveHealthMeasurement={(payload) => {
          void quickActions.handleCreateHealthMeasurement(payload);
        }}
      />

      <EntryEditModal
        visible={quickActions.activeAction === 'injection'}
        mode="injection"
        title={t('health.log_injection')}
        initialDayKey={todayKey}
        initialMedication={DEFAULT_MEDICATIONS[0]}
        initialDoseMg="5"
        initialInjectionSite="stomach"
        availableMedications={DEFAULT_MEDICATIONS}
        availableInjectionSites={[...INJECTION_SITES]}
        showMedicationField={false}
        showInjectionSideEffects={false}
        showNoteField={false}
        onClose={handleClose}
        optionLabel={optionLabel}
        onSaveInjection={(payload) => {
          void quickActions.handleLogInjection(payload);
        }}
      />

      <EntryEditModal
        visible={quickActions.activeAction === 'effects' && Boolean(quickActions.activeCycleDay)}
        mode="side_effects"
        title={t('health.log_side_effects')}
        initialDayKey={todayKey}
        initialSideEffects={quickActions.activeCycleDay?.existingEffects ?? []}
        availableSideEffects={DEFAULT_SIDE_EFFECTS}
        initialNote={quickActions.activeCycleDay?.existingNotes ?? ''}
        dateFieldMode="locked"
        lockedDateValue={todayKey}
        onClose={handleClose}
        optionLabel={optionLabel}
        onSaveSideEffects={(payload) => {
          void quickActions.handleLogEffects(payload.sideEffects, payload.notes ?? '');
        }}
      />
    </>
  );
}

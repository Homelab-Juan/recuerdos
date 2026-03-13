import { useMutation, useQuery } from 'convex/react';
import React from 'react';
import {
    ActivityIndicator,
    Modal,
    ScrollView,
    StyleSheet,
    Text,
    TouchableOpacity,
    View,
} from 'react-native';
import { api } from '../../convex/_generated/api';
import type { Id } from '../../convex/_generated/dataModel';
import { t } from '../../src/i18n';
import { formatDayKeyLong } from '../utils/dateUtils';

// ─── DayPlannerModal ──────────────────────────────────────────────────────────
//
// A focused routine-picker for a specific calendar day.
// Only subscribes to routines.listAll while the modal is visible (via the
// `visible` prop guard in the parent — Workouts uses 'skip' when closed).
//
// Responsibilities:
//   - Show all user routines as a selectable list
//   - Assign (or switch) the routine for dayKey on tap
//   - Offer a "Rest day" option to unassign
//
// Does NOT manage routine CRUD — that lives in the Routines tab.

type Routine = { _id: Id<'routines'>; name: string };

export function DayPlannerModal({
  visible,
  dayKey,
  currentRoutineId,
  onClose,
}: {
  visible: boolean;
  dayKey: string;
  currentRoutineId: Id<'routines'> | null;
  onClose: () => void;
}) {
  // Only runs this query while the modal is visible.
  // When visible=false the parent passes 'skip' indirectly via not rendering,
  // but here we use the `visible` flag to conditionally subscribe.
  const routinesData = useQuery(
    api.routines.listAll,
    visible ? {} : 'skip',
  );
  const routines: Routine[] = routinesData ?? [];

  const assignRoutine = useMutation(api.calendar.assignRoutine);
  const unassignDay = useMutation(api.calendar.unassignDay);

  const handleSelect = async (routineId: Id<'routines'>) => {
    await assignRoutine({ dayKey, routineId });
    onClose();
  };

  const handleRestDay = async () => {
    await unassignDay({ dayKey });
    onClose();
  };

  const displayDate = formatDayKeyLong(dayKey);

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <TouchableOpacity style={styles.overlay} activeOpacity={1} onPress={onClose}>
        <TouchableOpacity activeOpacity={1} style={styles.sheet}>
          {/* Header */}
          <View style={styles.header}>
            <View>
              <Text style={styles.title}>{t('day_planner.title')}</Text>
              <Text style={styles.subtitle} numberOfLines={1}>{displayDate}</Text>
            </View>
            <TouchableOpacity style={styles.closeBtn} onPress={onClose}>
              <Text style={styles.closeBtnText}>✕</Text>
            </TouchableOpacity>
          </View>

          {/* Loading */}
          {!routinesData && (
            <View style={styles.loadingRow}>
              <ActivityIndicator color="#4F46E5" />
            </View>
          )}

          {/* Empty state */}
          {routinesData && routines.length === 0 && (
            <Text style={styles.emptyText}>
              {t('day_planner.no_routines')}
            </Text>
          )}

          {/* Routine list */}
          <ScrollView style={styles.list} showsVerticalScrollIndicator={false}>
            {routines.map((r) => {
              const isActive = r._id === currentRoutineId;
              return (
                <TouchableOpacity
                  key={r._id}
                  style={[styles.routineRow, isActive && styles.routineRowActive]}
                  onPress={() => handleSelect(r._id)}
                  activeOpacity={0.7}
                >
                  <Text style={[styles.routineName, isActive && styles.routineNameActive]}>
                    {r.name}
                  </Text>
                  {isActive && <Text style={styles.checkmark}>✓</Text>}
                </TouchableOpacity>
              );
            })}
          </ScrollView>

          {/* Rest day option — always shown */}
          <TouchableOpacity
            style={[
              styles.restDayBtn,
              currentRoutineId === null && styles.restDayBtnActive,
            ]}
            onPress={handleRestDay}
          >
            <Text
              style={[
                styles.restDayText,
                currentRoutineId === null && styles.restDayTextActive,
              ]}
            >
              {currentRoutineId === null ? t('day_planner.checked_rest_day') : t('day_planner.mark_rest_day')}
            </Text>
          </TouchableOpacity>
        </TouchableOpacity>
      </TouchableOpacity>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.5)',
    justifyContent: 'flex-end',
  },
  sheet: {
    backgroundColor: '#fff',
    borderTopLeftRadius: 16,
    borderTopRightRadius: 16,
    paddingBottom: 32,
    maxHeight: '80%',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    paddingTop: 20,
    paddingBottom: 12,
    borderBottomWidth: 1,
    borderColor: '#f0f0f0',
  },
  title: { fontSize: 17, fontWeight: '700', color: '#1a1a1a' },
  subtitle: { fontSize: 12, color: '#888', marginTop: 2, textTransform: 'capitalize' },
  closeBtn: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: '#f3f4f6',
    alignItems: 'center',
    justifyContent: 'center',
  },
  closeBtnText: { fontSize: 12, color: '#6B7280', fontWeight: '600' },
  loadingRow: { padding: 24, alignItems: 'center' },
  emptyText: {
    textAlign: 'center',
    color: '#aaa',
    fontSize: 14,
    padding: 24,
    lineHeight: 20,
  },
  list: { flexGrow: 0 },
  routineRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 20,
    paddingVertical: 14,
    borderBottomWidth: 1,
    borderColor: '#f8f8f8',
  },
  routineRowActive: { backgroundColor: '#EEF2FF' },
  routineName: { flex: 1, fontSize: 15, fontWeight: '500', color: '#1a1a1a' },
  routineNameActive: { color: '#4F46E5', fontWeight: '600' },
  checkmark: { fontSize: 16, color: '#4F46E5', fontWeight: '700' },
  restDayBtn: {
    marginHorizontal: 20,
    marginTop: 12,
    paddingVertical: 12,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#e5e7eb',
    alignItems: 'center',
  },
  restDayBtnActive: {
    borderColor: '#059669',
    backgroundColor: '#F0FDF4',
  },
  restDayText: { fontSize: 14, color: '#6B7280', fontWeight: '500' },
  restDayTextActive: { color: '#059669', fontWeight: '600' },
});

export default DayPlannerModal;

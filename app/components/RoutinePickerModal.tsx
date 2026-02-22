import { useMutation, useQuery } from 'convex/react';
import React, { useState } from 'react';
import {
  Alert,
  Modal,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { api } from '../../convex/_generated/api';
import type { Id } from '../../convex/_generated/dataModel';

type Routine = { _id: Id<'routines'>; name: string };

export function RoutinePickerModal({
  visible,
  selectedId,
  onSelect,
  onClose,
}: {
  visible: boolean;
  selectedId: Id<'routines'> | null;
  onSelect: (id: Id<'routines'>) => void;
  onClose: () => void;
}) {
  const [newName, setNewName] = useState('');
  const [renamingId, setRenamingId] = useState<Id<'routines'> | null>(null);
  const [renameText, setRenameText] = useState('');

  const routinesData = useQuery(api.routines.listAll);
  const routines: Routine[] = routinesData ?? [];

  const createRoutine = useMutation(api.routines.createRoutine);
  const deleteRoutine = useMutation(api.routines.deleteRoutine);
  const renameRoutine = useMutation(api.routines.renameRoutine);

  const handleCreate = async () => {
    const trimmed = newName.trim();
    if (!trimmed) return;
    const id = await createRoutine({ name: trimmed }) as Id<'routines'>;
    setNewName('');
    onSelect(id);
    onClose();
  };

  const handleDelete = (r: Routine) => {
    Alert.alert(
      'Eliminar rutina',
      `¿Eliminar "${r.name}" y todos sus ejercicios?`,
      [
        { text: 'Cancelar', style: 'cancel' },
        {
          text: 'Eliminar',
          style: 'destructive',
          onPress: () => {
            deleteRoutine({ routineId: r._id });
            if (selectedId === r._id) {
              const next = routines.find((x) => x._id !== r._id);
              if (next) onSelect(next._id);
            }
          },
        },
      ],
    );
  };

  const startRename = (r: Routine) => {
    setRenamingId(r._id);
    setRenameText(r.name);
  };

  const commitRename = () => {
    const trimmed = renameText.trim();
    if (renamingId && trimmed) {
      renameRoutine({ routineId: renamingId, name: trimmed });
    }
    setRenamingId(null);
  };

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <TouchableOpacity style={styles.overlay} activeOpacity={1} onPress={onClose}>
        <TouchableOpacity activeOpacity={1} style={styles.sheet}>
          <Text style={styles.title}>Mis Rutinas</Text>

          {routines.map((r) => (
            <View key={r._id} style={styles.routineRow}>
              {/* Name / inline rename */}
              <TouchableOpacity
                style={[styles.item, r._id === selectedId && styles.itemActive]}
                onPress={() => {
                  if (renamingId !== r._id) {
                    onSelect(r._id);
                    onClose();
                  }
                }}
              >
                {renamingId === r._id ? (
                  <TextInput
                    style={styles.renameInput}
                    value={renameText}
                    onChangeText={setRenameText}
                    autoFocus
                    returnKeyType="done"
                    onSubmitEditing={commitRename}
                    onBlur={commitRename}
                    selectTextOnFocus
                  />
                ) : (
                  <>
                    <Text
                      style={[styles.name, r._id === selectedId && styles.nameActive]}
                      numberOfLines={1}
                    >
                      {r.name}
                    </Text>
                    {r._id === selectedId && (
                      <Text style={styles.check}>✓</Text>
                    )}
                  </>
                )}
              </TouchableOpacity>

              {/* Rename button */}
              <TouchableOpacity
                style={styles.iconBtn}
                onPress={() =>
                  renamingId === r._id ? commitRename() : startRename(r)
                }
              >
                <Text style={styles.iconBtnText}>
                  {renamingId === r._id ? '✓' : '✎'}
                </Text>
              </TouchableOpacity>

              {/* Delete button */}
              <TouchableOpacity
                style={styles.iconBtn}
                onPress={() => handleDelete(r)}
              >
                <Text style={[styles.iconBtnText, styles.deleteText]}>✕</Text>
              </TouchableOpacity>
            </View>
          ))}

          {/* Create new */}
          <View style={styles.newRow}>
            <TextInput
              style={styles.newInput}
              value={newName}
              onChangeText={setNewName}
              placeholder="Nueva rutina…"
              placeholderTextColor="#aaa"
              returnKeyType="done"
              onSubmitEditing={handleCreate}
            />
            <TouchableOpacity style={styles.addBtn} onPress={handleCreate}>
              <Text style={styles.addBtnText}>+</Text>
            </TouchableOpacity>
          </View>
        </TouchableOpacity>
      </TouchableOpacity>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.35)',
    justifyContent: 'center',
    alignItems: 'center',
  },
  sheet: {
    backgroundColor: '#fff',
    borderRadius: 16,
    padding: 20,
    width: '85%',
    maxWidth: 360,
  },
  title: {
    fontSize: 17,
    fontWeight: '700',
    color: '#1a1a1a',
    marginBottom: 14,
  },
  routineRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 8,
    gap: 6,
  },
  item: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 10,
    paddingHorizontal: 12,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#e5e7eb',
    backgroundColor: '#fafafa',
    minHeight: 42,
  },
  itemActive: {
    borderColor: '#4F46E5',
    backgroundColor: '#EEF2FF',
  },
  name: {
    flex: 1,
    fontSize: 15,
    color: '#374151',
  },
  nameActive: {
    color: '#4F46E5',
    fontWeight: '600',
  },
  check: {
    fontSize: 14,
    color: '#4F46E5',
    fontWeight: '700',
    marginLeft: 6,
  },
  renameInput: {
    flex: 1,
    fontSize: 15,
    color: '#1a1a1a',
    padding: 0,
  },
  iconBtn: {
    paddingHorizontal: 8,
    paddingVertical: 10,
  },
  iconBtnText: {
    fontSize: 15,
    color: '#6B7280',
  },
  deleteText: {
    color: '#ef4444',
  },
  newRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 12,
    gap: 8,
  },
  newInput: {
    flex: 1,
    borderWidth: 1,
    borderColor: '#e5e7eb',
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
    fontSize: 14,
    backgroundColor: '#fafafa',
  },
  addBtn: {
    backgroundColor: '#4F46E5',
    borderRadius: 8,
    paddingHorizontal: 16,
    paddingVertical: 9,
  },
  addBtnText: {
    color: '#fff',
    fontWeight: '700',
    fontSize: 20,
    lineHeight: 22,
  },
});

export default RoutinePickerModal;

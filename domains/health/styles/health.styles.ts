import type { ThemeColors } from '@/shared/ui/theme/themes';
import { StyleSheet } from 'react-native';

export function makeHealthSharedStyles(colors: ThemeColors) {
  return StyleSheet.create({
    card: {
      backgroundColor: colors.card,
      borderRadius: 18,
      padding: 14,
      borderWidth: 1.5,
      borderColor: colors.border,
      shadowColor: colors.shadow,
      shadowOpacity: 0.06,
      shadowRadius: 10,
      shadowOffset: { width: 0, height: 4 },
      elevation: 2,
    },
    cardTitle: {
      fontSize: 17,
      fontWeight: '800',
      color: colors.text,
    },
    cardSubtitle: {
      marginTop: 4,
      marginBottom: 10,
      color: colors.subtext,
      fontSize: 14,
    },
    label: {
      marginTop: 10,
      marginBottom: 4,
      color: colors.text,
      fontWeight: '600',
      fontSize: 13,
    },
    input: {
      borderWidth: 1.5,
      borderColor: colors.border,
      backgroundColor: colors.card,
      borderRadius: 10,
      paddingHorizontal: 12,
      paddingVertical: 10,
      color: colors.text,
      fontSize: 14,
    },
    primaryBtn: {
      marginTop: 12,
      backgroundColor: colors.actionEdit,
      borderWidth: 2,
      borderColor: colors.primary,
      borderRadius: 10,
      alignItems: 'center',
      paddingVertical: 12,
    },
    deleteBtn: {
      marginTop: 4,
      backgroundColor: colors.actionDelete,
      borderWidth: 1.5,
      borderColor: colors.primary,
      borderRadius: 10,
      alignItems: 'center',
      paddingVertical: 10,
    },
    primaryBtnDisabled: {
      opacity: 0.7,
    },
    primaryBtnText: {
      color: colors.text,
      fontWeight: '700',
      fontSize: 14,
    },
    chipRow: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 8,
    },
    chip: {
      borderWidth: 1.5,
      borderColor: colors.border,
      backgroundColor: colors.card,
      borderRadius: 999,
      paddingHorizontal: 10,
      paddingVertical: 6,
    },
    chipSelected: {
      backgroundColor: colors.primarySoft,
      borderColor: colors.primary,
    },
    chipText: {
      color: colors.subtext,
      fontSize: 12,
      fontWeight: '600',
    },
    chipTextSelected: {
      color: colors.text,
    },
  });
}

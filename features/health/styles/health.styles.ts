import { V } from '@/ui/theme/victorianTokens';
import { StyleSheet } from "react-native";

export const healthSharedStyles = StyleSheet.create({
  card: {
    backgroundColor: V.creamLight,
    borderRadius: 18,
    padding: 14,
    borderWidth: 1.5,
    borderColor: V.gold,
    shadowColor: "#000",
    shadowOpacity: 0.06,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 4 },
    elevation: 2,
  },
  cardTitle: {
    fontSize: 17,
    fontWeight: "800",
    color: V.text,
  },
  cardSubtitle: {
    marginTop: 4,
    marginBottom: 10,
    color: V.textMuted,
    fontSize: 14,
  },
  label: {
    marginTop: 10,
    marginBottom: 4,
    color: V.text,
    fontWeight: "600",
    fontSize: 13,
  },
  input: {
    borderWidth: 1.5,
    borderColor: V.gold,
    backgroundColor: V.cream,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    color: V.text,
    fontSize: 14,
  },
  primaryBtn: {
    marginTop: 12,
    backgroundColor: "#E0F2F1",
    borderWidth: 2,
    borderColor: V.goldDark,
    borderRadius: 10,
    alignItems: "center",
    paddingVertical: 12,
  },
  deleteBtn: {
    marginTop: 4,
    backgroundColor: "#FCE4EC",
    borderWidth: 1.5,
    borderColor: V.goldDark,
    borderRadius: 10,
    alignItems: "center",
    paddingVertical: 10,
  },
  primaryBtnDisabled: {
    opacity: 0.7,
  },
  primaryBtnText: {
    color: V.text,
    fontWeight: "700",
    fontSize: 14,
  },
  chipRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
  },
  chip: {
    borderWidth: 1.5,
    borderColor: V.gold,
    backgroundColor: V.cream,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  chipSelected: {
    backgroundColor: V.creamDark,
    borderColor: V.goldDark,
  },
  chipText: {
    color: V.textMuted,
    fontSize: 12,
    fontWeight: "600",
  },
  chipTextSelected: {
    color: V.text,
  },
});

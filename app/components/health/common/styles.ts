import { StyleSheet } from "react-native";

export const healthSharedStyles = StyleSheet.create({
  card: {
    backgroundColor: "#f7f8f7",
    borderRadius: 18,
    padding: 14,
    borderWidth: 1,
    borderColor: "#d8dfdb",
    shadowColor: "#000",
    shadowOpacity: 0.08,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 4 },
    elevation: 2,
  },
  cardTitle: {
    fontSize: 17,
    fontWeight: "800",
    color: "#1f352d",
  },
  cardSubtitle: {
    marginTop: 4,
    marginBottom: 10,
    color: "#5f786b",
    fontSize: 14,
  },
  label: {
    marginTop: 10,
    marginBottom: 4,
    color: "#2d453a",
    fontWeight: "600",
    fontSize: 13,
  },
  input: {
    borderWidth: 1,
    borderColor: "#d2ddd7",
    backgroundColor: "#fbfdfb",
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    color: "#1f3128",
    fontSize: 14,
  },
  primaryBtn: {
    marginTop: 12,
    backgroundColor: "#1f6d4a",
    borderRadius: 10,
    alignItems: "center",
    paddingVertical: 12,
  },
  primaryBtnDisabled: {
    opacity: 0.7,
  },
  primaryBtnText: {
    color: "#fff",
    fontWeight: "700",
    fontSize: 14,
  },
  chipRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
  },
  chip: {
    borderWidth: 1,
    borderColor: "#c9d7cf",
    backgroundColor: "#f8fbf9",
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  chipSelected: {
    backgroundColor: "#1f6d4a",
    borderColor: "#1f6d4a",
  },
  chipText: {
    color: "#365447",
    fontSize: 12,
    fontWeight: "600",
  },
  chipTextSelected: {
    color: "#ebfff4",
  },
});

import React from "react";
import { StyleSheet, Text, TouchableOpacity, View } from "react-native";

type HistoryListItem = {
  id: string;
  title: string;
  subtitle?: string;
  valueText: string;
};

type HistoryListProps = {
  items: HistoryListItem[];
  emptyText: string;
  onPressItem: (id: string) => void;
  onPressEdit: (id: string) => void;
  onPressDelete: (id: string) => void;
  editLabel: string;
  deleteLabel: string;
};

export function HistoryList({
  items,
  emptyText,
  onPressItem,
  onPressEdit,
  onPressDelete,
  editLabel,
  deleteLabel,
}: HistoryListProps) {
  if (items.length === 0) {
    return <Text style={styles.emptyText}>{emptyText}</Text>;
  }

  return (
    <View style={styles.wrap}>
      {items.map((item) => (
        <TouchableOpacity
          key={item.id}
          style={styles.row}
          onPress={() => onPressItem(item.id)}
          activeOpacity={0.86}
        >
          <View style={styles.rowTop}>
            <Text style={styles.title}>{item.title}</Text>
            <Text style={styles.value}>{item.valueText}</Text>
          </View>
          {item.subtitle ? <Text style={styles.subtitle}>{item.subtitle}</Text> : null}
          <View style={styles.actions}>
            <TouchableOpacity
              style={[styles.actionBtn, styles.editBtn]}
              onPress={() => onPressEdit(item.id)}
              activeOpacity={0.8}
            >
              <Text style={styles.editText}>{editLabel}</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.actionBtn, styles.deleteBtn]}
              onPress={() => onPressDelete(item.id)}
              activeOpacity={0.8}
            >
              <Text style={styles.deleteText}>{deleteLabel}</Text>
            </TouchableOpacity>
          </View>
        </TouchableOpacity>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    gap: 10,
  },
  emptyText: {
    color: "#527166",
    fontWeight: "600",
    paddingVertical: 16,
  },
  row: {
    borderWidth: 1,
    borderColor: "#d3ddd8",
    backgroundColor: "#f8fbf9",
    borderRadius: 14,
    padding: 12,
    gap: 8,
  },
  rowTop: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    gap: 12,
  },
  title: {
    flex: 1,
    color: "#243f34",
    fontWeight: "700",
    fontSize: 14,
  },
  value: {
    color: "#173f2e",
    fontWeight: "800",
    fontSize: 14,
  },
  subtitle: {
    color: "#537468",
    fontSize: 12,
    fontWeight: "600",
  },
  actions: {
    flexDirection: "row",
    gap: 8,
  },
  actionBtn: {
    borderRadius: 10,
    paddingVertical: 6,
    paddingHorizontal: 10,
    borderWidth: 1,
  },
  editBtn: {
    borderColor: "#9eb8aa",
    backgroundColor: "#e4ece7",
  },
  deleteBtn: {
    borderColor: "#d7b6b0",
    backgroundColor: "#f8e6e2",
  },
  editText: {
    color: "#2d5545",
    fontSize: 12,
    fontWeight: "700",
  },
  deleteText: {
    color: "#8d3f31",
    fontSize: 12,
    fontWeight: "700",
  },
});

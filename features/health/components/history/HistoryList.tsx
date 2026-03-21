import { Body, Button, Caption, Card, EmptyState, TitleM } from '@/ui/components';
import { Stack } from '@/ui/layout';
import React from "react";
import { Pressable, View } from "react-native";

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
  valueLayout?: 'inline' | 'stacked';
};

export function HistoryList({
  items,
  emptyText,
  onPressItem,
  onPressEdit,
  onPressDelete,
  editLabel,
  deleteLabel,
  valueLayout = 'inline',
}: HistoryListProps) {
  if (items.length === 0) {
    return <EmptyState title={emptyText} />;
  }

  return (
    <Stack space={12}>
      {items.map((item) => (
        <Card key={item.id}>
          <Stack space={12}>
            <Pressable onPress={() => onPressItem(item.id)}>
              {valueLayout === 'stacked' ? (
                <View className="gap-2">
                  <View>
                    <TitleM>{item.title}</TitleM>
                    {item.subtitle ? <Caption color="subtext">{item.subtitle}</Caption> : null}
                  </View>
                  <Body style={{ fontWeight: '600' }}>{item.valueText}</Body>
                </View>
              ) : (
                <View className="flex-row items-start justify-between gap-3">
                  <View className="flex-1">
                    <TitleM>{item.title}</TitleM>
                    {item.subtitle ? <Caption color="subtext">{item.subtitle}</Caption> : null}
                  </View>
                  <Body style={{ fontWeight: '600', flexShrink: 1, textAlign: 'right' }}>{item.valueText}</Body>
                </View>
              )}
            </Pressable>
            <View className="flex-row justify-end gap-2">
              <Button label={editLabel} variant="secondary" fullWidth={false} onPress={() => onPressEdit(item.id)} />
              <Button label={deleteLabel} variant="danger" fullWidth={false} onPress={() => onPressDelete(item.id)} />
            </View>
          </Stack>
        </Card>
      ))}
    </Stack>
  );
}

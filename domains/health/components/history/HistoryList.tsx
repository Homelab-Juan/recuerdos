import { Body, Caption, EmptyState, IconButton, ThemedCard, TitleM } from '@/ui/components';
import { Stack } from '@/ui/layout';
import { Pencil, Trash2 } from 'lucide-react-native';
import React from "react";
import { Pressable, View } from 'react-native';

type HistoryListItem = {
  id: string;
  title: string;
  subtitle?: string;
  valueText: string;
  detailsText?: string;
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
    return <EmptyState title={emptyText} />;
  }

  return (
    <Stack space={12}>
      {items.map((item) => (
        <ThemedCard key={item.id}>
          <Stack space={8}>
            <View className="flex-row flex-wrap items-start justify-between gap-3">
              <Pressable style={{ minWidth: '60%', flexGrow: 1, flexShrink: 1 }} onPress={() => onPressItem(item.id)}>
                <View>
                  <TitleM>{item.title}</TitleM>
                  {item.subtitle ? <Caption color="subtext">{item.subtitle}</Caption> : null}
                </View>
              </Pressable>
              <View className="flex-row gap-2" style={{ marginLeft: 'auto' }}>
                  <IconButton
                    icon={<Pencil size={16} />}
                    tone="edit"
                    accessibilityLabel={editLabel}
                    onPress={() => onPressEdit(item.id)}
                    style={{ width: 36, height: 36 }}
                  />
                  <IconButton
                    icon={<Trash2 size={16} />}
                    tone="danger"
                    accessibilityLabel={deleteLabel}
                    onPress={() => onPressDelete(item.id)}
                    style={{ width: 36, height: 36 }}
                  />
              </View>
            </View>
            <Pressable onPress={() => onPressItem(item.id)}>
              <View className="gap-2">
                <Body style={{ fontWeight: '600' }}>{item.valueText}</Body>
                {item.detailsText ? <Body style={{ fontWeight: '600' }}>{item.detailsText}</Body> : null}
              </View>
            </Pressable>
          </Stack>
        </ThemedCard>
      ))}
    </Stack>
  );
}

// local edit/delete button styles replaced by shared `IconButton`

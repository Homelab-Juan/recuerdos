import { useResponsiveLayout } from '@/shared/hooks/useResponsiveLayout';
import React from 'react';
import { View, type DimensionValue } from 'react-native';

type GridProps = {
  children: React.ReactNode;
  columns?: number;
  gap?: 4 | 8 | 12 | 16 | 24 | 32 | 40 | 48;
  className?: string;
};

export function Grid({ children, columns = 2, gap = 12, className }: GridProps) {
  const { singleColumn } = useResponsiveLayout();
  const adjustedColumns = singleColumn ? 1 : columns;
  const childArray = React.Children.toArray(children);
  const widthPct = `${100 / adjustedColumns}%` as DimensionValue;

  return (
    <View className={className} style={{ flexDirection: 'row', flexWrap: 'wrap', marginHorizontal: -(gap / 2) }}>
      {childArray.map((child, index) => {
        const isLastRow = index >= childArray.length - adjustedColumns;
        return (
          <View key={index} style={{ width: widthPct, paddingHorizontal: gap / 2, marginBottom: isLastRow ? 0 : gap }}>
            {child}
          </View>
        );
      })}
    </View>
  );
}

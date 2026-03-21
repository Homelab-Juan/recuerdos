import React from 'react';
import { View, type DimensionValue } from 'react-native';

type GridProps = {
  children: React.ReactNode;
  columns?: 2;
  gap?: 4 | 8 | 12 | 16 | 24 | 32 | 40 | 48;
  className?: string;
};

export function Grid({ children, columns = 2, gap = 12, className }: GridProps) {
  const childArray = React.Children.toArray(children);
  const widthPct = `${100 / columns}%` as DimensionValue;

  return (
    <View className={className} style={{ flexDirection: 'row', flexWrap: 'wrap', marginHorizontal: -(gap / 2) }}>
      {childArray.map((child, index) => {
        const isLastRow = index >= childArray.length - columns;
        return (
          <View key={index} style={{ width: widthPct, paddingHorizontal: gap / 2, marginBottom: isLastRow ? 0 : gap }}>
            {child}
          </View>
        );
      })}
    </View>
  );
}

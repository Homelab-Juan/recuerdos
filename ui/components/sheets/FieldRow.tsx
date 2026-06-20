import React from 'react';
import { View, type ViewStyle } from 'react-native';

import { SHEET_FIELD_GAP } from './tokens';

type FieldRowProps = {
  children: React.ReactNode;
  style?: ViewStyle;
};

const CHILD_MIN_WIDTH = 200;

export function FieldRow({ children, style }: FieldRowProps) {
  const childArray = React.Children.toArray(children);
  return (
    <View
      style={[
        {
          flexDirection: 'row',
          flexWrap: 'wrap',
          columnGap: SHEET_FIELD_GAP + 2,
          rowGap: SHEET_FIELD_GAP,
        },
        style,
      ]}
    >
      {childArray.map((child, index) => (
        <View
          key={index}
          style={{
            flex: 1,
            minWidth: CHILD_MIN_WIDTH,
          }}
        >
          {child}
        </View>
      ))}
    </View>
  );
}

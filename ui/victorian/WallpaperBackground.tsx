import { V } from '@/ui/theme/victorianTokens';
import React from 'react';
import { StyleSheet, useWindowDimensions, View } from 'react-native';

const MAX_COLUMNS = 40;
const MAX_ROWS = 60;
const TARGET_CELL_WIDTH = 64;
const TARGET_CELL_HEIGHT = 88;

export function WallpaperBackground() {
  const { width, height } = useWindowDimensions();

  const { cellWidth, cells } = React.useMemo(() => {
    const cols = Math.max(1, Math.min(MAX_COLUMNS, Math.ceil(width / TARGET_CELL_WIDTH)));
    const rows = Math.max(1, Math.min(MAX_ROWS, Math.ceil(height / TARGET_CELL_HEIGHT)));
    const total = cols * rows;

    return {
      cellWidth: width / cols,
      cells: Array.from({ length: total }, (_, index) => index),
    };
  }, [height, width]);

  return (
    <View pointerEvents="none" style={styles.root}>
      <View style={[styles.patternLayer, { opacity: 0.6 }]}>
        <View style={styles.grid}>
          {cells.map((cell) => (
            <View
              key={cell}
              style={[
                styles.cell,
                {
                  width: cellWidth,
                  minHeight: TARGET_CELL_HEIGHT,
                },
              ]}
            >
              <View style={styles.verticalStripe} />
              <View style={styles.medallion} />
            </View>
          ))}
        </View>
      </View>
      <View style={styles.frostLayer} />
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: V.cream,
  },
  patternLayer: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: V.cream,
  },
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    width: '100%',
    height: '100%',
    alignContent: 'flex-start',
  },
  cell: {
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
  },
  verticalStripe: {
    position: 'absolute',
    width: 1,
    top: 0,
    bottom: 0,
    backgroundColor: V.gold,
    opacity: 0.5,
  },
  medallion: {
    width: 10,
    height: 14,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: V.goldDark,
    backgroundColor: 'transparent',
    opacity: 0.45,
  },
  frostLayer: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: V.creamLight,
    opacity: 0.25,
  },
});

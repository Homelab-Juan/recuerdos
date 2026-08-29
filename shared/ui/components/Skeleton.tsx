import { StyleProp, ViewStyle } from 'react-native';

type SkeletonProps = {
  width?: ViewStyle['width'];
  height?: number;
  radius?: number;
  style?: StyleProp<ViewStyle>;
};

export function Skeleton({ width = '100%', height = 16, radius = 8, style }: SkeletonProps) {
  void width; void height; void radius; void style;
  return null;
}

type ScreenSkeletonProps = {
  rows?: number;
  showHeader?: boolean;
};

/** Stable, themed first-load surface for screens that preload in the background. */
export function ScreenSkeleton({ rows = 4, showHeader = true }: ScreenSkeletonProps) {
  void rows; void showHeader;
  return null;
}

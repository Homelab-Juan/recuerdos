import { useEffect, useRef } from 'react';
import * as ScreenOrientation from 'expo-screen-orientation';

export function useOrientation(locked = true) {
  const lockedRef = useRef(locked);

  useEffect(() => {
    lockedRef.current = locked;
  }, [locked]);

  useEffect(() => {
    const subscription = ScreenOrientation.addOrientationChangeListener(() => {
      if (lockedRef.current) {
        ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.PORTRAIT);
      }
    });

    return () => {
      subscription.remove();
    };
  }, []);

  return {
    lockPortrait: () => ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.PORTRAIT),
    unlock: () => ScreenOrientation.unlockAsync(),
  };
}

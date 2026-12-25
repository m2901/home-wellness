import { useFocusEffect } from 'expo-router';
import { useCallback } from 'react';
import { AppState } from 'react-native';

const EVERY = 5_000;

/** Loads when the screen opens, then keeps it up to date while it is on screen. */
export function useRefresh(load: () => void) {
  useFocusEffect(
    useCallback(() => {
      load();
      const timer = setInterval(() => {
        if (AppState.currentState !== 'background') load();
      }, EVERY);
      return () => clearInterval(timer);
    }, [load]),
  );
}

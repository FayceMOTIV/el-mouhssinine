import { createContext, useCallback, useContext } from 'react';
import { useFocusEffect } from '@react-navigation/native';

// Le navigateur reste seul responsable des marges et de la hauteur du menu.
export const TabBarVisibility = createContext<(hidden: boolean) => void>(
  () => {},
);

export function useHideTabBar(hidden: boolean) {
  const setHidden = useContext(TabBarVisibility);
  useFocusEffect(
    useCallback(() => {
      if (!hidden) return;
      setHidden(true);
      return () => setHidden(false);
    }, [hidden, setHidden]),
  );
}

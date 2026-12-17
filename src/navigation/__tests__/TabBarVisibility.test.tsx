import React from 'react';
import ReactTestRenderer, { act } from 'react-test-renderer';
import { TabBarVisibility, useHideTabBar } from '../TabBarVisibility';

jest.mock('@react-navigation/native', () => ({
  useFocusEffect: (effect: () => void) =>
    require('react').useEffect(effect, [effect]),
}));

function Reader({ hidden }: { hidden: boolean }) {
  useHideTabBar(hidden);
  return null;
}

test('fermer le lecteur et quitter la lecture restituent le menu du navigateur', () => {
  const change = jest.fn();
  const screen = (hidden: boolean) => (
    <TabBarVisibility.Provider value={change}>
      <Reader hidden={hidden} />
    </TabBarVisibility.Provider>
  );
  let app: ReactTestRenderer.ReactTestRenderer;
  act(() => {
    app = ReactTestRenderer.create(screen(false));
  });
  expect(change).not.toHaveBeenCalled();
  act(() => app.update(screen(true)));
  act(() => app.update(screen(false)));
  act(() => app.update(screen(true)));
  act(() => app.unmount());
  expect(change.mock.calls).toEqual([[true], [false], [true], [false]]);
});

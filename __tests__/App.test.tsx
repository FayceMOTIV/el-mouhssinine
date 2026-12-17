import React from 'react';
import { Text } from 'react-native';
import ReactTestRenderer, { act } from 'react-test-renderer';
import App from '../App';

jest.mock(
  'react-native-safe-area-context',
  () => require('react-native-safe-area-context/jest/mock').default,
);

test('démarre avec Firebase et affiche le consentement au premier accès', async () => {
  jest.useFakeTimers();
  const errors = jest.spyOn(console, 'error');
  let app: ReactTestRenderer.ReactTestRenderer | undefined;
  try {
    await act(async () => {
      app = ReactTestRenderer.create(<App />);
    });
    await act(async () => {
      await jest.advanceTimersByTimeAsync(2100);
    });
    const texts = app!.root
      .findAllByType(Text)
      .map(node => node.props.children);
    expect(texts).toContain('Protection de vos données');
    expect(errors).not.toHaveBeenCalled();
  } finally {
    await act(async () => app?.unmount());
    errors.mockRestore();
    jest.useRealTimers();
  }
});

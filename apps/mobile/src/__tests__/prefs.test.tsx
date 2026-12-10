import { Pressable, Text } from 'react-native';
import { fireEvent, render, screen } from '@testing-library/react-native';
import * as SecureStore from 'expo-secure-store';

import { ThemeProvider, useTheme } from '@/theme';

jest.mock('expo-secure-store', () => {
  const store = new Map<string, string>();
  return {
    getItem: jest.fn((key: string) => store.get(key) ?? null),
    setItem: jest.fn((key: string, value: string) => void store.set(key, value)),
  };
});

function Probe() {
  const { preference, colors, setPreference } = useTheme();
  return (
    <Pressable testID="choose-light" onPress={() => setPreference('light')}>
      <Text testID="theme">{`${preference}:${colors.dark ? 'dark' : 'light'}`}</Text>
    </Pressable>
  );
}

describe('theme preference', () => {
  it('is saved when changed and used again on the next launch', () => {
    const first = render(
      <ThemeProvider>
        <Probe />
      </ThemeProvider>,
    );
    fireEvent.press(screen.getByTestId('choose-light'));
    expect(SecureStore.setItem).toHaveBeenCalledWith('pref.theme', 'light');
    first.unmount();

    // A fresh provider stands in for reopening the app.
    render(
      <ThemeProvider>
        <Probe />
      </ThemeProvider>,
    );
    expect(screen.getByTestId('theme').props.children).toBe('light:light');
  });

  it('remembers Sporty and gives it its own colours', () => {
    function SportyProbe() {
      const { preference, colors, setPreference } = useTheme();
      return (
        <Pressable testID="choose-sporty" onPress={() => setPreference('sporty')}>
          <Text testID="theme">{`${preference}:${colors.bg}:${colors.button}`}</Text>
        </Pressable>
      );
    }
    const first = render(
      <ThemeProvider>
        <SportyProbe />
      </ThemeProvider>,
    );
    fireEvent.press(screen.getByTestId('choose-sporty'));
    expect(SecureStore.setItem).toHaveBeenCalledWith('pref.theme', 'sporty');
    first.unmount();

    render(
      <ThemeProvider>
        <SportyProbe />
      </ThemeProvider>,
    );
    expect(screen.getByTestId('theme').props.children).toBe('sporty:#0e1a2e:#c8f135');
  });
});

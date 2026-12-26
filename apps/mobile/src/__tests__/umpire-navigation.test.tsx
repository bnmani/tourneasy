import { render } from '@testing-library/react-native';
import type { ReactNode } from 'react';

import UmpireLayout from '@/app/umpire/_layout';

const mockScreens: Record<string, { gestureEnabled?: boolean }> = {};
let mockDefaults: { gestureEnabled?: boolean } = {};

jest.mock('expo-router', () => {
  function Stack({
    screenOptions,
    children,
  }: {
    screenOptions: { gestureEnabled?: boolean };
    children?: ReactNode;
  }) {
    mockDefaults = screenOptions;
    return children ?? null;
  }
  Stack.Screen = function Screen({
    name,
    options,
  }: {
    name: string;
    options?: { gestureEnabled?: boolean };
  }) {
    mockScreens[name] = options ?? {};
    return null;
  };
  return { Stack };
});
jest.mock('@/lib/umpire-session', () => ({
  UmpireSessionProvider: ({ children }: { children: ReactNode }) => children,
}));

const canSwipeBack = (name: string) =>
  (mockScreens[name]?.gestureEnabled ?? mockDefaults.gestureEnabled) !== false;

describe('swiping back in umpire mode', () => {
  beforeEach(() => {
    render(<UmpireLayout />);
  });

  // With the gesture off here, a swipe fell through to the app and closed umpire mode.
  it.each(['match/[matchId]', 'serve', 'scoring', 'finish', 'paper', 'early-end'])(
    'goes one step back from %s',
    (name) => expect(canSwipeBack(name)).toBe(true),
  );

  it.each(['waiting', 'takeover'])('does nothing on %s', (name) =>
    expect(canSwipeBack(name)).toBe(false),
  );
});

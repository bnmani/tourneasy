import { Stack } from 'expo-router';

import { UmpireSessionProvider } from '@/lib/umpire-session';

export default function UmpireLayout() {
  return (
    <UmpireSessionProvider>
      {/* Swiping goes one step back. The root layout stops it from leaving umpire mode. */}
      <Stack screenOptions={{ headerShown: false }}>
        {/* No way back: the score is with the desk, or a take-over request is open. */}
        <Stack.Screen name="waiting" options={{ gestureEnabled: false }} />
        <Stack.Screen name="takeover" options={{ gestureEnabled: false }} />
      </Stack>
    </UmpireSessionProvider>
  );
}

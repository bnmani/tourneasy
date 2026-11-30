import type { ColorValue } from 'react-native';
import { Tabs } from 'expo-router';
import { SymbolView, type AndroidSymbol, type SFSymbol } from 'expo-symbols';

import { useT } from '@/lib/i18n';
import { useColors } from '@/theme';

// iOS: SF Symbols, outline when not selected and filled when selected, like the system apps.
// Android: Material Symbols (a plain SF Symbol name renders nothing on Android).
function tabIcon(name: SFSymbol, filled: SFSymbol, android: AndroidSymbol) {
  function TabIcon({
    color,
    focused,
    size,
  }: {
    color: ColorValue;
    focused: boolean;
    size: number;
  }) {
    return (
      <SymbolView
        name={{ ios: focused ? filled : name, android, web: android }}
        tintColor={color}
        size={size}
      />
    );
  }
  return TabIcon;
}

export default function TabsLayout() {
  const colors = useColors();
  const t = useT();
  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: colors.fg,
        tabBarInactiveTintColor: colors.muted,
        tabBarStyle: { backgroundColor: colors.bg, borderTopColor: colors.border },
      }}
    >
      <Tabs.Screen
        name="index"
        options={{ title: t('Home'), tabBarIcon: tabIcon('house', 'house.fill', 'home') }}
      />
      <Tabs.Screen
        name="tournaments"
        options={{
          title: t('Tournaments'),
          tabBarIcon: tabIcon('trophy', 'trophy.fill', 'trophy'),
        }}
      />
      <Tabs.Screen
        name="schedule"
        options={{
          title: t('Schedule'),
          tabBarIcon: tabIcon('calendar', 'calendar', 'calendar_month'),
        }}
      />
      <Tabs.Screen
        name="players"
        options={{
          title: t('Players'),
          tabBarIcon: tabIcon('person.2', 'person.2.fill', 'group'),
        }}
      />
      <Tabs.Screen
        name="profile"
        options={{
          title: t('Profile'),
          tabBarIcon: tabIcon('person.crop.circle', 'person.crop.circle.fill', 'account_circle'),
        }}
      />
    </Tabs>
  );
}

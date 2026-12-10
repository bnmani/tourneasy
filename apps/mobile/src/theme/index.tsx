import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { Appearance, useColorScheme } from 'react-native';

import { readPref, THEME_KEY, writePref } from '@/lib/prefs';

/** Colour tokens. */
export type Colors = {
  /** True for the dark themes: light status bar text, the logo in its own colours. */
  dark: boolean;
  bg: string;
  fg: string;
  card: string;
  /** Labels: greetings, tournament names, hints. */
  muted: string;
  border: string;
  inputBorder: string;
  /** Accent: links, times, switches and selected chips. */
  primary: string;
  primaryFg: string;
  /** The main button (Pay, Enter, Save). */
  button: string;
  buttonFg: string;
  /** Live and "act now" badges. */
  live: string;
  liveFg: string;
  destructive: string;
  scrim: string;
  hero: string;
  heroFg: string;
  heroMuted: string;
  /** Shadows that lift buttons and cards on the left, right and underneath. */
  lift: string;
  liftPressed: string;
  liftSmall: string;
};

/** `#rrggbb` at an opacity from 0 to 1. */
function alpha(hex: string, opacity: number) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  return `rgba(${r}, ${g}, ${b}, ${opacity})`;
}

function shadows(hex: string, opacity: number) {
  const color = alpha(hex, opacity);
  const soft = alpha(hex, opacity / 2);
  return {
    lift: `-14px 10px 22px -10px ${color}, 14px 10px 22px -10px ${color}, 0px 16px 26px -8px ${color}, 0px 2px 4px 0px ${soft}`,
    liftPressed: `-8px 5px 12px -8px ${color}, 8px 5px 12px -8px ${color}, 0px 6px 12px -6px ${color}`,
    liftSmall: `-6px 4px 10px -6px ${color}, 6px 4px 10px -6px ${color}, 0px 5px 10px -4px ${color}`,
  };
}

/** One outline colour for cards and buttons; text boxes get it a little stronger. */
function outlines(hex: string, opacity: number) {
  return { border: alpha(hex, opacity), inputBorder: alpha(hex, Math.min(1, opacity + 0.1)) };
}

/**
 * The colours were chosen in the theme lab (30 Nov 2026). Button shape, shadow and fonts are the
 * same in every theme; only the colours change.
 */

/** Sporty: midnight blue with court-navy cards, lime for action and orange for live. */
const sporty: Colors = {
  dark: true,
  bg: '#0e1a2e',
  fg: '#f4f6f0',
  card: '#1b2b47',
  muted: '#38fcff',
  ...outlines('#f4f6f0', 0.89),
  primary: '#c8f135',
  primaryFg: '#0e1a2e',
  button: '#c8f135',
  buttonFg: '#0e1a2e',
  live: '#ff7a3d',
  liveFg: '#0e1a2e',
  destructive: '#ff8a7a',
  scrim: 'rgba(0, 0, 0, 0.6)',
  hero: '#0e1a2e',
  heroFg: '#f4f6f0',
  heroMuted: '#38fcff',
  ...shadows('#000000', 1),
};

/** Light: warm cream with stone cards, black text and walnut labels and buttons. */
const light: Colors = {
  dark: false,
  bg: '#f8ebdd',
  fg: '#000000',
  card: '#d2cec6',
  muted: '#594235',
  ...outlines('#293541', 0.85),
  primary: '#594235',
  primaryFg: '#edeae3',
  button: '#594235',
  buttonFg: '#ffffff',
  live: '#ff7a3d',
  liveFg: '#0d0d0d',
  destructive: '#a3402e',
  scrim: 'rgba(41, 53, 65, 0.45)',
  hero: '#f8ebdd',
  heroFg: '#000000',
  heroMuted: '#594235',
  ...shadows('#293541', 0.41),
};

/** Dark: near-black slate with lifted grey cards and sand labels and buttons. */
const dark: Colors = {
  dark: true,
  bg: '#161a1d',
  fg: '#fafafa',
  card: '#282f34',
  muted: '#ddcba6',
  ...outlines('#ddcba6', 0.77),
  primary: '#ddcba6',
  primaryFg: '#121111',
  button: '#ddcba6',
  buttonFg: '#0f0f0f',
  live: '#ff7a3d',
  liveFg: '#161718',
  destructive: '#f0a293',
  scrim: 'rgba(0, 0, 0, 0.6)',
  hero: '#161a1d',
  heroFg: '#fafafa',
  heroMuted: '#ddcba6',
  ...shadows('#000000', 0.62),
};

export const themes = { sporty, light, dark } as const;

export type ThemePreference = 'sporty' | 'light' | 'dark' | 'system';

type ThemeValue = {
  preference: ThemePreference;
  setPreference: (value: ThemePreference) => void;
  colors: Colors;
};

const ThemeContext = createContext<ThemeValue | null>(null);

export function ThemeProvider({ children }: { children: ReactNode }) {
  const system = useColorScheme();
  // The saved choice, read before the first screen draws.
  const [preference, setPreferenceState] = useState<ThemePreference>(
    () => readPref(THEME_KEY, ['sporty', 'light', 'dark', 'system'] as const) ?? 'system',
  );
  const setPreference = useCallback((value: ThemePreference) => {
    setPreferenceState(value);
    writePref(THEME_KEY, value);
  }, []);

  // iOS pop-ups, the keyboard and the share sheet follow the app's choice too.
  useEffect(() => {
    Appearance.setColorScheme(
      preference === 'system' ? 'auto' : preference === 'light' ? 'light' : 'dark',
    );
  }, [preference]);

  const value = useMemo<ThemeValue>(() => {
    const scheme = preference === 'system' ? (system === 'light' ? 'light' : 'dark') : preference;
    return { preference, setPreference, colors: themes[scheme] };
  }, [preference, setPreference, system]);

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme(): ThemeValue {
  const value = useContext(ThemeContext);
  if (!value) {
    throw new Error('useTheme must be used inside ThemeProvider');
  }
  return value;
}

export function useColors(): Colors {
  return useTheme().colors;
}

/**
 * Font families loaded in the root layout. Fraunces is for display headings;
 * Inter is for everything else, picked by weight.
 */
export const font = {
  display: 'Fraunces_700Bold',
  regular: 'Inter_400Regular',
  medium: 'Inter_500Medium',
  semibold: 'Inter_600SemiBold',
  bold: 'Inter_700Bold',
} as const;

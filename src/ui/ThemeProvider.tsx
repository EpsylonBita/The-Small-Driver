import React, { createContext, useContext, useEffect, useState } from 'react';
import { Appearance, useColorScheme } from 'react-native';
import { driverBridge, type ThemePreference } from '../driver/bridge';
import { palettes, sharedStyles } from './theme';

type Theme = {
  scheme: ThemePreference;
  colors: (typeof palettes)[ThemePreference];
  styles: (typeof sharedStyles)[ThemePreference];
  toggleTheme: () => void;
};

const ThemeContext = createContext<Theme | null>(null);

export function ThemeProvider({ children }: React.PropsWithChildren) {
  const phoneScheme = useColorScheme();
  const [preference, setPreference] = useState<ThemePreference | null>(null);
  const scheme = preference ?? (phoneScheme === 'dark' ? 'dark' : 'light');

  useEffect(() => {
    let active = true;
    driverBridge
      .getThemePreference()
      .then(stored => {
        if (active && stored !== null) {
          setPreference(current => current ?? stored);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (preference !== null) {
      Appearance.setColorScheme(preference);
    }
  }, [preference]);

  function toggleTheme() {
    const next = scheme === 'dark' ? 'light' : 'dark';
    setPreference(next);
    driverBridge.setThemePreference(next).catch(() => {});
  }

  return (
    <ThemeContext
      value={{
        scheme,
        colors: palettes[scheme],
        styles: sharedStyles[scheme],
        toggleTheme,
      }}
    >
      {children}
    </ThemeContext>
  );
}

export function useTheme() {
  const theme = useContext(ThemeContext);
  if (!theme) {
    throw new Error('useTheme requires ThemeProvider');
  }
  return theme;
}

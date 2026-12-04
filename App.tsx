import React from 'react';
import { StatusBar } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { DriverApp } from './src/DriverApp';
import { LanguageProvider } from './src/i18n/LanguageProvider';
import { ThemeProvider, useTheme } from './src/ui/ThemeProvider';

export default function App() {
  return (
    <SafeAreaProvider>
      <ThemeProvider>
        <LanguageProvider>
          <ThemedApp />
        </LanguageProvider>
      </ThemeProvider>
    </SafeAreaProvider>
  );
}

function ThemedApp() {
  const { scheme, styles } = useTheme();

  return (
    <SafeAreaView style={styles.root}>
      <StatusBar barStyle={scheme === 'dark' ? 'light-content' : 'dark-content'} />
      <DriverApp />
    </SafeAreaView>
  );
}

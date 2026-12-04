import React, { createContext, useContext, useEffect, useRef, useState } from 'react';
import { DeviceEventEmitter } from 'react-native';
import { driverBridge } from '../driver/bridge';
import { phoneLanguage, translator, type Language, type Translator } from './index';

type LanguageContextValue = {
  language: Language;
  t: Translator;
  chooseLanguage: (language: Language) => void;
};

const LanguageContext = createContext<LanguageContextValue | null>(null);

export function LanguageProvider({ children }: React.PropsWithChildren) {
  const [language, setLanguage] = useState(
    () => driverBridge.initialLanguage ?? phoneLanguage(),
  );
  const preferenceVersion = useRef(0);
  const pendingWrite = useRef<Promise<void> | null>(null);
  const t = translator(language);

  useEffect(() => {
    let active = true;
    const version = preferenceVersion.current;
    const subscription = DeviceEventEmitter.addListener(
      'driverLanguageChanged',
      (next: Language) => {
        preferenceVersion.current++;
        if (!pendingWrite.current) {
          setLanguage(next);
        }
      },
    );
    driverBridge.getLanguagePreference().then(stored => {
      if (active && stored && version === preferenceVersion.current) {
        setLanguage(stored);
      }
    }).catch(() => {});
    return () => {
      active = false;
      subscription.remove();
    };
  }, []);

  function chooseLanguage(next: Language) {
    preferenceVersion.current++;
    setLanguage(next);
    const write = driverBridge.setLanguagePreference(next);
    pendingWrite.current = write;
    write.catch(() => {}).finally(() => {
      if (pendingWrite.current === write) {
        pendingWrite.current = null;
      }
    });
  }

  return (
    <LanguageContext value={{ language, t, chooseLanguage }}>
      {children}
    </LanguageContext>
  );
}

export function useLanguage() {
  const context = useContext(LanguageContext);
  if (!context) {
    throw new Error('useLanguage requires LanguageProvider');
  }
  return context;
}

import { I18nManager } from 'react-native';
import el from './el';
import en from './en';
import de from './de';
import fr from './fr';
import it from './it';
import sq from './sq';

export const dictionaries = { el, en, de, fr, it, sq };
export type Language = keyof typeof dictionaries;
export type MessageKey = keyof typeof el;
export type Translator = (
  key: MessageKey,
  params?: Readonly<Record<string, string | number>>,
) => string;

export function languageFor(locale: string | null | undefined): Language {
  const language = locale?.split(/[-_]/)[0]?.toLowerCase();
  switch (language) {
    case 'de':
    case 'el':
    case 'en':
    case 'fr':
    case 'it':
    case 'sq':
      return language;
    default:
      return 'el';
  }
}

export function phoneLanguage(): Language {
  return languageFor(I18nManager.getConstants().localeIdentifier);
}

export function translator(language: Language): Translator {
  return (key, params) =>
    dictionaries[language][key].replace(/\{(\w+)\}/g, (match, name: string) =>
      String(params?.[name] ?? match),
    );
}

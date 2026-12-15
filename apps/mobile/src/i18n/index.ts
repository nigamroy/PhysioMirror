import { getLocales } from 'expo-localization';
import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';

import { getPref, PREF_LANGUAGE, setPref } from '../lib/storage';
import en from './en.json';
import hi from './hi.json';
import mr from './mr.json';

export const SUPPORTED_LANGUAGES = ['en', 'hi', 'mr'] as const;
export type AppLanguage = (typeof SUPPORTED_LANGUAGES)[number];

export const LANGUAGE_LABELS: Record<AppLanguage, string> = {
  en: 'English',
  hi: 'हिन्दी',
  mr: 'मराठी',
};

function isSupported(code: string | null | undefined): code is AppLanguage {
  return (SUPPORTED_LANGUAGES as readonly string[]).includes(code ?? '');
}

/** Initial language: device locale if supported, else English. A stored
 * preference (AsyncStorage) overrides it as soon as it loads. */
const deviceLanguage = getLocales()[0]?.languageCode;
const initialLanguage: AppLanguage = isSupported(deviceLanguage) ? deviceLanguage : 'en';

// i18next re-exports `use` as a named export, but that name collides with
// React's `use` hook lint rule — access it via the default instance instead.
// eslint-disable-next-line import/no-named-as-default-member
void i18n.use(initReactI18next).init({
  resources: {
    en: { translation: en },
    hi: { translation: hi },
    mr: { translation: mr },
  },
  lng: initialLanguage,
  fallbackLng: 'en',
  supportedLngs: [...SUPPORTED_LANGUAGES],
  interpolation: { escapeValue: false },
});

// Restore the persisted preference over the device-locale default.
void getPref(PREF_LANGUAGE).then((stored) => {
  if (isSupported(stored) && stored !== i18n.language) {
    // eslint-disable-next-line import/no-named-as-default-member
    void i18n.changeLanguage(stored);
  }
});

/** Persist + apply a new UI language. */
export async function setLanguage(language: AppLanguage): Promise<void> {
  await setPref(PREF_LANGUAGE, language);
  // eslint-disable-next-line import/no-named-as-default-member
  await i18n.changeLanguage(language);
}

export default i18n;

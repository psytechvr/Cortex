import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import enTranslations from '../locales/en/translation.json';
import esTranslations from '../locales/es/translation.json';
import frTranslations from '../locales/fr/translation.json';
import deTranslations from '../locales/de/translation.json';
import ptTranslations from '../locales/pt/translation.json';
import zhCNTranslations from '../locales/zh-CN/translation.json';
import jaTranslations from '../locales/ja/translation.json';

const resources = {
  en: { translation: enTranslations },
  es: { translation: esTranslations },
  fr: { translation: frTranslations },
  de: { translation: deTranslations },
  pt: { translation: ptTranslations },
  'zh-CN': { translation: zhCNTranslations },
  ja: { translation: jaTranslations },
};

// Try to get language from localStorage as fallback while platform settings load
const getInitialLanguage = (): string => {
  try {
    const savedLanguage = localStorage.getItem('i18n_language');
    if (savedLanguage && ['en', 'es', 'fr', 'de', 'pt', 'zh-CN', 'ja'].includes(savedLanguage)) {
      return savedLanguage;
    }
  } catch (e) {
    // Ignore localStorage errors
  }
  return 'en';
};

i18n
  .use(initReactI18next)
  .init({
    resources,
    lng: getInitialLanguage(), // Try to restore from localStorage, fallback to 'en'
    fallbackLng: 'en',
    interpolation: {
      escapeValue: false, // React already escapes values
    },
    react: {
      useSuspense: false, // Disable suspense for better compatibility
    },
  });

export default i18n;


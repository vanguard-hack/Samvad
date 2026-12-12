import i18n from 'i18next'
import LanguageDetector from 'i18next-browser-languagedetector'
import { initReactI18next } from 'react-i18next'
import { DEFAULT_LANGUAGE, getLanguage, LANGUAGES } from './languages'
import en from './locales/en.json'
import hi from './locales/hi.json'
import kn from './locales/kn.json'
import ta from './locales/ta.json'

export const STORAGE_KEY = 'samvaad.uiLanguage'

/**
 * The language whose strings are actually on screen. A language with no
 * interface translation shows English, so the document must say `lang="en"`
 * (screen readers and font selection depend on it) even though the doctor
 * picked, say, Bengali.
 */
export function effectiveUiLanguage(code: string | undefined) {
  const lang = getLanguage(code)
  return lang.ui === 'none' ? getLanguage(DEFAULT_LANGUAGE) : lang
}

function applyDocumentLanguage(code: string) {
  const shown = effectiveUiLanguage(code)
  document.documentElement.lang = shown.code
  document.documentElement.dir = shown.dir
}

/**
 * English is the default: the interface no longer follows the browser's language. Earlier builds
 * did, and saved what they detected as if the doctor had chosen it; clear that once, when the
 * saved language is just the browser's own. A language the doctor saved in Settings comes back at
 * their next sign-in (features/settings/app-language).
 */
const MIGRATED_KEY = 'samvaad.uiLanguage.englishDefault'
try {
  if (!localStorage.getItem(MIGRATED_KEY)) {
    const saved = localStorage.getItem(STORAGE_KEY)
    const browser = (navigator.language || '').split('-')[0]
    if (saved && saved.split('-')[0] !== DEFAULT_LANGUAGE && saved.split('-')[0] === browser) {
      localStorage.removeItem(STORAGE_KEY)
    }
    localStorage.setItem(MIGRATED_KEY, '1')
  }
} catch {
  // storage blocked: nothing saved to clear
}

void i18n
  .use(LanguageDetector)
  .use(initReactI18next)
  .init({
    resources: {
      en: { translation: en },
      hi: { translation: hi },
      kn: { translation: kn },
      ta: { translation: ta },
    },
    supportedLngs: LANGUAGES.map((l) => l.code),
    nonExplicitSupportedLngs: true,
    load: 'languageOnly',
    fallbackLng: DEFAULT_LANGUAGE,
    interpolation: { escapeValue: false }, // React already escapes
    detection: {
      // No 'navigator': a browser set to Hindi still opens Samvad in English until the doctor picks.
      order: ['querystring', 'localStorage'],
      lookupQuerystring: 'lng', // e.g. /sign-in?lng=hi — handy for demos
      lookupLocalStorage: STORAGE_KEY,
      caches: ['localStorage'],
    },
    returnNull: false,
  })

i18n.on('languageChanged', applyDocumentLanguage)
applyDocumentLanguage(i18n.language ?? DEFAULT_LANGUAGE)

export default i18n

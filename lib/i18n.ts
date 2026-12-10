'use client'

/**
 * Two languages for the web app: English (source texts) and German.
 *
 * The language follows the browser (navigator.languages, which usually reflects the
 * operating system) until the user picks one with the DE | EN switch; that choice is
 * kept in localStorage. Texts are keyed by their English wording: t('Convert File')
 * returns the German translation from lib/i18n-de.ts, or the English text itself.
 * Placeholders: t('{count} files', { count: 3 }).
 */
import { create } from 'zustand'
import { de } from './i18n-de'

export type Language = 'en' | 'de'

const STORAGE_KEY = 'madcap-converter-language'

export function detectLanguage(): Language {
  if (typeof navigator === 'undefined') return 'en'
  const list = navigator.languages?.length ? navigator.languages : [navigator.language]
  for (const tag of list) {
    const base = (tag || '').toLowerCase().split('-')[0]
    if (base === 'de') return 'de'
    if (base === 'en') return 'en'
  }
  return 'en'
}

interface LanguageState {
  language: Language
  /** true when the user picked the language (kept), false while it follows the browser */
  chosen: boolean
  setLanguage: (language: Language) => void
  init: () => void
}

export const useLanguageStore = create<LanguageState>((set) => ({
  language: 'en',
  chosen: false,
  setLanguage: (language) => {
    try {
      localStorage.setItem(STORAGE_KEY, language)
    } catch {}
    if (typeof document !== 'undefined') document.documentElement.lang = language
    set({ language, chosen: true })
  },
  init: () => {
    let stored: string | null = null
    try {
      stored = localStorage.getItem(STORAGE_KEY)
    } catch {}
    const language: Language = stored === 'de' || stored === 'en' ? stored : detectLanguage()
    if (typeof document !== 'undefined') document.documentElement.lang = language
    set({ language, chosen: stored === 'de' || stored === 'en' })
  },
}))

export type Vars = Record<string, string | number>

function fill(text: string, vars?: Vars): string {
  if (!vars) return text
  return text.replace(/\{(\w+)\}/g, (whole, key) => (key in vars ? String(vars[key]) : whole))
}

/** Translation in the current language (for code outside React components, e.g. stores). */
export function t(text: string, vars?: Vars): string {
  const language = useLanguageStore.getState().language
  return fill(language === 'de' ? de[text] ?? text : text, vars)
}

/** Translation function that re-renders the component when the language changes. */
export function useT(): (text: string, vars?: Vars) => string {
  const language = useLanguageStore((s) => s.language)
  return (text: string, vars?: Vars) => fill(language === 'de' ? de[text] ?? text : text, vars)
}

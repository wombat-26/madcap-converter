'use client'

import { useEffect } from 'react'
import { useLanguageStore, useT, type Language } from '@/lib/i18n'

const LANGUAGES: Language[] = ['de', 'en']

/** DE | EN switch; without a choice the language follows the browser / operating system. */
export function LanguageSwitch() {
  const { language, setLanguage, init } = useLanguageStore()
  const t = useT()

  useEffect(() => {
    init()
  }, [init])

  return (
    <div
      role="group"
      aria-label={t('Language')}
      className="inline-flex h-9 items-center rounded-md border border-input bg-background p-0.5 text-xs font-semibold"
    >
      {LANGUAGES.map((lang) => (
        <button
          key={lang}
          type="button"
          lang={lang}
          aria-pressed={language === lang}
          title={lang === 'de' ? 'Deutsch' : 'English'}
          onClick={() => setLanguage(lang)}
          className={
            'h-full rounded px-2 uppercase transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ' +
            (language === lang ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:text-foreground')
          }
        >
          {lang}
        </button>
      ))}
    </div>
  )
}

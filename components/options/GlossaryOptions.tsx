"use client"

import React from 'react'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { AccordionContent, AccordionItem, AccordionTrigger } from '@/components/ui/accordion'
import { BookOpen } from 'lucide-react'
import { useConversionStore } from '@/stores/useConversionStore'
import { useT } from '@/lib/i18n'

/** Glossary file from the Flare glossaries (Project/Glossaries/*.flglo), AsciiDoc output. */
export function GlossaryOptions() {
  const t = useT()
  const { options, updateGlossaryOptions } = useConversionStore()
  const glossaryOptions = options.glossaryOptions || {}
  const enabled = glossaryOptions.includeGlossary !== false

  return (
    <AccordionItem value="glossary">
      <AccordionTrigger>
        <div className="flex items-center gap-2">
          <BookOpen className="h-4 w-4" />
          {t('Glossary')}
        </div>
      </AccordionTrigger>
      <AccordionContent>
        <div className="space-y-4">
          <div className="space-y-1">
            <div className="flex items-center space-x-2">
              <Switch
                id="include-glossary"
                checked={enabled}
                onCheckedChange={(checked) => updateGlossaryOptions({ includeGlossary: checked })}
              />
              <Label htmlFor="include-glossary">{t('Glossary file from the Flare glossaries')}</Label>
            </div>
            <p className="text-xs text-muted-foreground">
              {t('AsciiDoc only (Writerside: glossary topics are converted where Flare shows them). Needs the Project folder.')}
            </p>
          </div>
          {enabled && (
            <div className="ml-6 space-y-4">
              <div className="space-y-2">
                <Label htmlFor="glossary-title">{t('Title')}</Label>
                <Input
                  id="glossary-title"
                  value={glossaryOptions.glossaryTitle || 'Glossary'}
                  onChange={(e) => updateGlossaryOptions({ glossaryTitle: e.target.value })}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="glossary-format">{t('Format')}</Label>
                <Select
                  value={glossaryOptions.glossaryFormat || 'separate'}
                  onValueChange={(value: 'separate' | 'book-appendix') => updateGlossaryOptions({ glossaryFormat: value })}
                >
                  <SelectTrigger id="glossary-format">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="separate">{t('glossary.adoc (own document)')}</SelectItem>
                    <SelectItem value="book-appendix">{t('appendices/glossary.adoc (book appendix)')}</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
          )}
        </div>
      </AccordionContent>
    </AccordionItem>
  )
}

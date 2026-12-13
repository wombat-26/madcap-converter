"use client"

import React from 'react'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { AccordionContent, AccordionItem, AccordionTrigger } from '@/components/ui/accordion'
import { FileText } from 'lucide-react'
import { useConversionStore } from '@/stores/useConversionStore'
import { useT } from '@/lib/i18n'

/** Options of the AsciiDoc output (src/flare2adoc/converter.ts, index.ts). */
export function AsciidocOptions() {
  const t = useT()
  const { options, updateAsciidocOptions } = useConversionStore()
  const asciidocOptions = options.asciidocOptions || {}

  return (
    <AccordionItem value="asciidoc">
      <AccordionTrigger>
        <div className="flex items-center gap-2">
          <FileText className="h-4 w-4" />
          AsciiDoc
        </div>
      </AccordionTrigger>
      <AccordionContent>
        <div className="space-y-4">
          <div className="space-y-1">
            <div className="flex items-center space-x-2">
              <Switch
                id="adoc-collapsible"
                checked={asciidocOptions.useCollapsibleBlocks === true}
                onCheckedChange={(checked) => updateAsciidocOptions({ useCollapsibleBlocks: checked })}
              />
              <Label htmlFor="adoc-collapsible">{t('Dropdowns as collapsible blocks')}</Label>
            </div>
            <p className="text-xs text-muted-foreground">
              {t('Off: dropdown titles become headings (recommended for PDF and books).')}
            </p>
          </div>
          <div className="space-y-1">
            <div className="flex items-center space-x-2">
              <Switch
                id="adoc-apple-icons"
                checked={asciidocOptions.useAppleIcons === true}
                onCheckedChange={(checked) => updateAsciidocOptions({ useAppleIcons: checked })}
              />
              <Label htmlFor="adoc-apple-icons">{t('Apple SF Symbols for admonition icons')}</Label>
            </div>
            <p className="text-xs text-muted-foreground">
              {t('Writes :icon-set: apple. The icons only appear where the SF Symbols font is installed (macOS). Off: standard font icons.')}
            </p>
          </div>
          <p className="text-xs text-muted-foreground">
            {t('A project folder also gets one book per Flare TOC (book-*.adoc) – drop the whole project folder (with Content and Project), not only Content.')}
          </p>
        </div>
      </AccordionContent>
    </AccordionItem>
  )
}

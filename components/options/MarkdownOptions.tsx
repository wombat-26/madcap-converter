"use client"

import React from 'react'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { AccordionContent, AccordionItem, AccordionTrigger } from '@/components/ui/accordion'
import { FileCode } from 'lucide-react'
import { useConversionStore } from '@/stores/useConversionStore'
import { useT } from '@/lib/i18n'

/** Options of the Writerside output (src/flare2adoc/writerside*.ts). */
export function MarkdownOptions() {
  const t = useT()
  const { options, updateMarkdownOptions } = useConversionStore()
  const markdownOptions = options.markdownOptions || {}

  return (
    <AccordionItem value="markdown-general">
      <AccordionTrigger>
        <div className="flex items-center gap-2">
          <FileCode className="h-4 w-4" />
          Writerside
        </div>
      </AccordionTrigger>
      <AccordionContent>
        <div className="space-y-4">
          <div className="space-y-1">
            <div className="flex items-center space-x-2">
              <Switch
                id="ws-collapsible"
                checked={markdownOptions.collapsible !== false}
                onCheckedChange={(checked) => updateMarkdownOptions({ collapsible: checked })}
              />
              <Label htmlFor="ws-collapsible">{t('Dropdowns as collapsible chapters')}</Label>
            </div>
            <p className="text-xs text-muted-foreground">
              Flare dropdowns become chapters with collapsible=&quot;true&quot;; off: normal chapters.
            </p>
          </div>

          <div className="space-y-1">
            <div className="flex items-center space-x-2">
              <Switch
                id="ws-instances"
                checked={markdownOptions.instances !== false}
                onCheckedChange={(checked) => updateMarkdownOptions({ instances: checked })}
              />
              <Label htmlFor="ws-instances">{t('One instance per Flare TOC')}</Label>
            </div>
            <p className="text-xs text-muted-foreground">
              {t('Batch conversion writes a Writerside module: writerside.cfg, one .tree per TOC, v.list, topics/ and images/.')}
              {t('Off: a single instance with all topics.')}
            </p>
          </div>
        </div>
      </AccordionContent>
    </AccordionItem>
  )
}

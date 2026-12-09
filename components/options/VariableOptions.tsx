"use client"

import React from 'react'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { AccordionContent, AccordionItem, AccordionTrigger } from '@/components/ui/accordion'
import { Variable } from 'lucide-react'
import { useConversionStore } from '@/stores/useConversionStore'

/** Flare variables (Project/VariableSets/*.flvar). */
export function VariableOptions() {
  const { options, updateVariableOptions } = useConversionStore()
  const variableOptions = options.variableOptions || {}

  return (
    <AccordionItem value="variables">
      <AccordionTrigger>
        <div className="flex items-center gap-2">
          <Variable className="h-4 w-4" />
          Variables
        </div>
      </AccordionTrigger>
      <AccordionContent>
        <div className="space-y-1">
          <div className="flex items-center space-x-2">
            <Switch
              id="extract-variables"
              checked={variableOptions.extractVariables !== false}
              onCheckedChange={(checked) => updateVariableOptions({ extractVariables: checked })}
            />
            <Label htmlFor="extract-variables">Keep variables as references</Label>
          </div>
          <p className="text-xs text-muted-foreground">
            On: AsciiDoc {'{attribute}'} with _variables.adoc. Off: the values are written into the text.
            Writerside always uses %name% with v.list. Needs the Project folder in the upload.
          </p>
        </div>
      </AccordionContent>
    </AccordionItem>
  )
}

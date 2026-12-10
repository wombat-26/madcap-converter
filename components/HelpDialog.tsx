'use client'

import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { ScrollArea } from '@/components/ui/scroll-area'

/** Circled question mark in the header: why this app exists and how to use it. */
export function HelpDialog() {
  return (
    <Dialog>
      <DialogTrigger asChild>
        <button
          type="button"
          aria-label="Help: quick guide"
          title="Quick guide"
          className="inline-flex h-9 w-9 items-center justify-center rounded-full border-2 border-primary text-lg font-bold leading-none text-primary transition-colors hover:bg-primary hover:text-primary-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
        >
          ?
        </button>
      </DialogTrigger>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>Quick guide</DialogTitle>
          <DialogDescription>Convert MadCap Flare projects and Word documents to AsciiDoc or Writerside Markdown.</DialogDescription>
        </DialogHeader>
        <ScrollArea className="max-h-[70vh] pr-4">
          <div className="space-y-5 text-sm leading-relaxed">
            <section className="space-y-2">
              <h3 className="text-base font-semibold">Why this app?</h3>
              <p>
                Many teams still have older MadCap Flare projects: HTML topics full of glossary terms, text variables,
                snippets, conditions and cross-references. General converters such as Pandoc only see plain HTML and fail on
                exactly these Flare features, so variables, glossary terms and conditional text get lost or end up as
                broken markup.
              </p>
              <p>
                Without a Flare licence the situation is worse: all you can reuse is the published output, with every
                variable already replaced by its value and the single-source structure gone. This app reads the Flare{' '}
                <em>source</em> instead and keeps that structure: variables stay variables, snippets are resolved, conditions
                can be filtered, the TOCs become books or instance trees.
              </p>
            </section>

            <section className="space-y-2">
              <h3 className="text-base font-semibold">Quick start</h3>
              <ol className="list-decimal space-y-1 pl-5">
                <li>
                  <strong>Choose the output format:</strong> AsciiDoc (topics, <code>book-*.adoc</code> per TOC,{' '}
                  <code>_variables.adoc</code>) or Writerside Markdown (a help module with <code>topics/</code>,{' '}
                  <code>images/</code>, <code>v.list</code> and a <code>.tree</code> per TOC).
                </li>
                <li>
                  <strong>Batch Conversion</strong> (recommended): drop or select the <em>whole</em> Flare project folder,
                  the one that contains <code>Content</code> and <code>Project</code>. Only then are variables, TOCs,
                  glossaries and conditions found. Output folders and backups are skipped automatically.
                </li>
                <li>
                  <strong>Conditions:</strong> if the project uses conditions, a dialog lists them. Pick the ones to
                  exclude (for example internal or print-only content).
                </li>
                <li>
                  <strong>Convert:</strong> the result downloads as a ZIP named after the project or document.
                </li>
              </ol>
            </section>

            <section className="space-y-2">
              <h3 className="text-base font-semibold">Other inputs</h3>
              <ul className="list-disc space-y-1 pl-5">
                <li>
                  <strong>Single File:</strong> one topic (<code>.htm</code>) or one Word document. Without the project,
                  variables cannot be resolved.
                </li>
                <li>
                  <strong>Word (.docx):</strong> each chapter becomes a topic with a TOC. API calls, URLs and JSON written
                  as normal paragraphs become code blocks, and <code>{'{{ placeholders }}'}</code> become variables.
                </li>
                <li>
                  <strong>Text Input:</strong> paste HTML for a quick test.
                </li>
              </ul>
            </section>

            <section className="space-y-2">
              <h3 className="text-base font-semibold">Good to know</h3>
              <ul className="list-disc space-y-1 pl-5">
                <li>Images never leave your browser: only the text is uploaded, the pictures are put back into the ZIP locally.</li>
                <li>Large projects work as long as their text stays below about 4 MB, which covers most projects.</li>
                <li>Works with macOS, Linux and Windows paths.</li>
                <li>Writerside: images missing in the Flare source become comments instead of broken references.</li>
              </ul>
            </section>
          </div>
        </ScrollArea>
      </DialogContent>
    </Dialog>
  )
}

'use client'

import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { ScrollArea } from '@/components/ui/scroll-area'
import { useLanguageStore, useT } from '@/lib/i18n'

/** Circled question mark in the header: why this app exists and how to use it. */
export function HelpDialog() {
  const t = useT()
  const language = useLanguageStore((s) => s.language)
  return (
    <Dialog>
      <DialogTrigger asChild>
        <button
          type="button"
          aria-label={t('Help: quick guide')}
          title={t('Quick guide')}
          className="inline-flex h-9 w-9 items-center justify-center rounded-full border-2 border-primary text-lg font-bold leading-none text-primary transition-colors hover:bg-primary hover:text-primary-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
        >
          ?
        </button>
      </DialogTrigger>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>{t('Quick guide')}</DialogTitle>
          <DialogDescription>{t('Convert MadCap Flare projects and Word documents to AsciiDoc or Writerside Markdown.')}</DialogDescription>
        </DialogHeader>
        <ScrollArea className="max-h-[70vh] pr-4">{language === 'de' ? <HelpGerman /> : <HelpEnglish />}</ScrollArea>
      </DialogContent>
    </Dialog>
  )
}

function HelpEnglish() {
  return (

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
                <em>source</em> instead and keeps that structure: variables stay variables, snippets are inserted into the topics, conditions
                can be filtered or kept, the TOCs become books or instance trees.
              </p>
            </section>

            <section className="space-y-2">
              <h3 className="text-base font-semibold">Why AsciiDoc or Writerside?</h3>
              <ul className="list-disc space-y-1 pl-5">
                <li><strong>Docs-as-code:</strong> plain text in Git – branches, pull requests with review, full history, docs next to the code.</li>
                <li><strong>Checked in CI:</strong> every commit is built and validated (links, images, syntax).</li>
                <li><strong>Single-sourcing kept:</strong> variables, reuse, conditional content and TOCs.</li>
                <li><strong>Open formats</strong> that stay readable without the original tool; developers can contribute without a licence.</li>
              </ul>
              <p>
                AsciiDoc suits tool independence, PDF and books; Writerside suits teams in JetBrains IDEs that want a
                ready-made online help. The standalone Writerside IDE was discontinued in 2025; Writerside continues as a
                free plugin.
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
                  <strong>Conditions:</strong> if the project uses conditions, a dialog lists them. Set each tag to
                  Include, Exclude or no setting, as in a Flare target (for example exclude internal content).
                </li>
                <li>
                  <strong>Targets:</strong> if the project has Flare targets, switch on <em>One output per Flare target</em>.
                  Each target is converted into its own folder with its conditions, master TOC and variables.
                </li>
                <li>
                  <strong>Keep conditions:</strong> with <em>Keep conditions</em> the topics are written once and conditional content keeps
                  its condition: AsciiDoc ifndef/endif with one book per target (or TOC), Writerside instance filters with one instance per target (or TOC). This includes conditions on selected text within a paragraph and inside snippets.
                </li>
                <li>
                  <strong>Snippets as separate files:</strong> block snippets are written once (AsciiDoc: <code>_snippets/</code> with <code>include::</code>,
                  Writerside: a topic file with a <code>&lt;snippet&gt;</code> and an <code>&lt;include&gt;</code>). Snippets with headings, anchors or links to other topics,
                  snippets inside lists or tables and inline snippets stay inserted in place.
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

            <section className="space-y-2 border-t pt-4">
              <h3 className="text-base font-semibold">About</h3>
              <p>
                I provide this tool on{' '}
                <a href="https://github.com/wombat-26/madcap-converter" className="text-primary underline underline-offset-2 hover:no-underline" target="_blank" rel="noreferrer">GitHub</a> and as a ready-to-use web app at{' '}
                <a href="https://madcapflare.netlify.app" className="text-primary underline underline-offset-2 hover:no-underline" target="_blank" rel="noreferrer">madcapflare.netlify.app</a>.
              </p>
              <p>
                If your documentation team needs support moving to docs-as-code and CI, I would be glad to get to know you.
                Email: <a href="mailto:meckardt@me.com" className="text-primary underline underline-offset-2 hover:no-underline">meckardt@me.com</a>
              </p>
              <p>
                Matthias Eckardt –{' '}
                <a href="https://quelltext-klartext.de/me/cv-english.html" className="text-primary underline underline-offset-2 hover:no-underline" target="_blank" rel="noreferrer">CV</a>
              </p>
            </section>
          </div>
  )
}

function HelpGerman() {
  return (
          <div className="space-y-5 text-sm leading-relaxed">
            <section className="space-y-2">
              <h3 className="text-base font-semibold">Wozu diese App?</h3>
              <p>
                Viele Teams haben noch ältere MadCap-Flare-Projekte: HTML-Topics voller Glossareinträge, Textvariablen,
                Snippets, Bedingungen und Querverweise. Allgemeine Konverter wie Pandoc sehen nur einfaches HTML und
                scheitern genau an diesen Flare-Funktionen: Variablen, Glossarbegriffe und bedingter Text gehen verloren
                oder enden als kaputtes Markup.
              </p>
              <p>
                Ohne Flare-Lizenz ist es noch schwieriger: Weiterverwenden lässt sich nur die veröffentlichte Ausgabe, in
                der jede Variable schon durch ihren Wert ersetzt und die Single-Source-Struktur verloren ist. Diese App
                liest stattdessen die Flare-<em>Quellen</em> und erhält diese Struktur: Variablen bleiben Variablen,
                Snippets werden in die Topics eingefügt, Bedingungen lassen sich filtern oder erhalten, aus den Inhaltsverzeichnissen werden Bücher
                bzw. Instanzen.
              </p>
            </section>

            <section className="space-y-2">
              <h3 className="text-base font-semibold">Warum AsciiDoc oder Writerside?</h3>
              <ul className="list-disc space-y-1 pl-5">
                <li><strong>Docs-as-Code:</strong> Text in Git – Branches, Pull Requests mit Review, vollständige Historie, Doku neben dem Code.</li>
                <li><strong>Geprüft in der CI:</strong> Jeder Commit wird gebaut und geprüft (Links, Bilder, Syntax).</li>
                <li><strong>Single-Sourcing bleibt:</strong> Variablen, Wiederverwendung, bedingte Inhalte und Inhaltsverzeichnisse.</li>
                <li><strong>Offene Formate,</strong> die auch ohne das Ursprungswerkzeug lesbar bleiben; Entwickler können ohne Lizenz mitschreiben.</li>
              </ul>
              <p>
                AsciiDoc passt für Werkzeugunabhängigkeit, PDF und Bücher; Writerside für Teams in JetBrains-IDEs, die eine
                fertige Online-Hilfe wollen. Die eigenständige Writerside-IDE wurde 2025 eingestellt; Writerside lebt als
                kostenloses Plugin weiter.
              </p>
            </section>

            <section className="space-y-2">
              <h3 className="text-base font-semibold">Schnellstart</h3>
              <ol className="list-decimal space-y-1 pl-5">
                <li>
                  <strong>Ausgabeformat wählen:</strong> AsciiDoc (Topics, <code>book-*.adoc</code> pro Inhaltsverzeichnis,{' '}
                  <code>_variables.adoc</code>) oder Writerside Markdown (ein Hilfemodul mit <code>topics/</code>,{' '}
                  <code>images/</code>, <code>v.list</code> und einer <code>.tree</code> pro Inhaltsverzeichnis).
                </li>
                <li>
                  <strong>Batch-Konvertierung</strong> (empfohlen): den <em>ganzen</em> Flare-Projektordner ablegen oder
                  auswählen, also den Ordner mit <code>Content</code> und <code>Project</code>. Nur dann werden Variablen,
                  Inhaltsverzeichnisse, Glossare und Bedingungen gefunden. Ausgabeordner und Backups werden automatisch
                  übersprungen.
                </li>
                <li>
                  <strong>Bedingungen:</strong> Verwendet das Projekt Bedingungen, listet ein Dialog sie auf. Jedes Tag
                  lässt sich wie in einem Flare-Target einschließen, ausschließen oder ohne Einstellung lassen (z. B. interne Inhalte ausschließen).
                </li>
                <li>
                  <strong>Targets:</strong> Hat das Projekt Flare-Targets, den Schalter <em>Eine Ausgabe pro Flare-Target</em> einschalten.
                  Jedes Target wird mit seinen Bedingungen, seinem Haupt-TOC und seinen Variablen in einen eigenen Ordner konvertiert.
                </li>
                <li>
                  <strong>Bedingungen erhalten:</strong> Mit <em>Bedingungen erhalten</em> werden die Topics einmal geschrieben, und bedingter Inhalt
                  behält seine Bedingung: AsciiDoc mit ifndef/endif und einem Buch pro Target (oder TOC), Writerside mit Instanzfiltern und einer Instanz pro Target (oder TOC).
                  Das gilt auch für Bedingungen auf markiertem Text im Absatz und in Snippets.
                </li>
                <li>
                  <strong>Snippets als eigene Dateien:</strong> Snippet-Blöcke werden einmal geschrieben (AsciiDoc: <code>_snippets/</code> mit <code>include::</code>,
                  Writerside: eine Topic-Datei mit <code>&lt;snippet&gt;</code> und ein <code>&lt;include&gt;</code>). Snippets mit Überschriften, Ankern oder Links auf andere Topics,
                  Snippets in Listen oder Tabellen und Inline-Snippets bleiben an Ort und Stelle eingefügt.
                </li>
                <li>
                  <strong>Konvertieren:</strong> Das Ergebnis wird als ZIP heruntergeladen, benannt nach Projekt bzw. Dokument.
                </li>
              </ol>
            </section>

            <section className="space-y-2">
              <h3 className="text-base font-semibold">Weitere Eingaben</h3>
              <ul className="list-disc space-y-1 pl-5">
                <li>
                  <strong>Einzeldatei:</strong> ein Topic (<code>.htm</code>) oder ein Word-Dokument. Ohne das Projekt lassen
                  sich Variablen nicht auflösen.
                </li>
                <li>
                  <strong>Word (.docx):</strong> Jedes Kapitel wird ein Topic mit Inhaltsverzeichnis. API-Aufrufe, URLs und
                  JSON in normalen Absätzen werden Codeblöcke, <code>{'{{ Platzhalter }}'}</code> werden Variablen.
                </li>
                <li>
                  <strong>Texteingabe:</strong> HTML einfügen für einen schnellen Test.
                </li>
              </ul>
            </section>

            <section className="space-y-2">
              <h3 className="text-base font-semibold">Gut zu wissen</h3>
              <ul className="list-disc space-y-1 pl-5">
                <li>Bilder verlassen nie Ihren Browser: Hochgeladen wird nur der Text, die Bilder kommen lokal wieder ins ZIP.</li>
                <li>Auch große Projekte funktionieren, solange ihr Text unter etwa 4 MB bleibt – das reicht für die meisten Projekte.</li>
                <li>Funktioniert mit macOS-, Linux- und Windows-Pfaden.</li>
                <li>Writerside: Bilder, die in der Flare-Quelle fehlen, werden zu Kommentaren statt zu kaputten Verweisen.</li>
              </ul>
            </section>

            <section className="space-y-2 border-t pt-4">
              <h3 className="text-base font-semibold">Über dieses Tool</h3>
              <p>
                Ich stelle Ihnen dieses Tool unter{' '}
                <a href="https://github.com/wombat-26/madcap-converter" className="text-primary underline underline-offset-2 hover:no-underline" target="_blank" rel="noreferrer">github.com/wombat-26/madcap-converter</a> und als
                Runtime unter <a href="https://madcapflare.netlify.app" className="text-primary underline underline-offset-2 hover:no-underline" target="_blank" rel="noreferrer">madcapflare.netlify.app</a> zur Verfügung.
              </p>
              <p>
                Wenn Sie in Ihrer Dokuabteilung Unterstützung beim Wechsel zu Docs-as-Code und CI brauchen, freue ich mich über
                ein Kennenlernen. E-Mail: <a href="mailto:meckardt@me.com" className="text-primary underline underline-offset-2 hover:no-underline">meckardt@me.com</a>
              </p>
              <p>
                Matthias Eckardt –{' '}
                <a href="https://quelltext-klartext.de/me/" className="text-primary underline underline-offset-2 hover:no-underline" target="_blank" rel="noreferrer">Lebenslauf</a>
              </p>
            </section>
          </div>
  )
}

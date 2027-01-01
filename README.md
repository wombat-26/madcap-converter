# MadCap Converter

Converts MadCap Flare projects and Word documents into AsciiDoc books or Writerside help modules: variables,
glossaries, conditions and tables of contents are carried over, snippets are inserted where they are used or, optionally, written as separate files.

I have been working on this tool since 2024. This is its first public release (December 2026).

<img src="docs/images/web-app.png" alt="MadCap Converter web app: output format, batch conversion of a Flare project folder, advanced options" width="600">

## Why

Many teams still have older MadCap Flare projects: HTML topics full of glossary terms, text variables, snippets,
conditions and cross-references. General converters such as Pandoc only see plain HTML and fail on exactly these
Flare features. Without a Flare licence, all that is left to reuse is the published output, with every variable
already replaced by its value. This tool reads the Flare *source* instead and keeps its structure.

## Why AsciiDoc or Writerside

Both turn documentation into plain text in Git, without giving up what Flare is good at:

* **Docs-as-code:** topics, variables and TOCs are readable text files. Branches per release, pull requests
  with review, full history, and docs in the same repository as the code.
* **Checked in CI:** every commit can be built and validated (broken links, missing images, syntax) with
  Asciidoctor or the Writerside builder (Docker image), for example in GitHub Actions or GitLab CI.
* **Single-sourcing kept:** variables (AsciiDoc attributes, Writerside `v.list`), reuse (includes), conditional
  content (AsciiDoc `ifdef`, Writerside instances and filters) and TOCs (books, `.tree` files).
* **Open, long-lived formats:** AsciiDoc is being standardised at the Eclipse Foundation and renders to HTML,
  PDF, EPUB or whole sites (Antora); Writerside is Markdown with semantic extensions. Both stay readable without
  the original tool – the very problem old Flare projects have today.
* **Developers contribute:** they know the formats and work in their IDE; no extra licence per contributor.
* **Ready for search and AI:** plain-text sources feed search indexes, translation pipelines and assistants
  directly; Writerside also publishes `llms.txt`.

Which one: **AsciiDoc** for tool independence, PDF and books, and long-term sources; **Writerside** for teams
working in JetBrains IDEs that want a ready-made online help with preview and built-in checks. Note that
JetBrains discontinued the standalone Writerside IDE in 2025; Writerside continues as a free, maintained plugin
for JetBrains IDEs, but its future depends on a single vendor.

## Ways to use it

* **Web app** (Next.js), German and English, also deployable on Netlify.
* **Command line** (`src/flare2adoc/cli.ts`) for projects of any size.

## Web app

You need [Bun](https://bun.sh) and Node.js.

```bash
bun install
bun run dev            # development server on http://localhost:3000
bun run build && bun run start   # production build
```

1. Choose the output format: **AsciiDoc** or **Writerside Markdown**.
2. **Batch Conversion**: drop or select the whole Flare project folder (the one with `Content` and `Project`).
   Output folders, backups and analyzer data are skipped.
3. If the project uses conditions, a dialog lists them. As in Flare's target editor, every tag is set to
   *Include*, *Exclude* or left without a setting; the dialog says which Flare rule applies. Presets select the
   project's matching tags, for example *Draft* selects `Status.Draft`.
4. Options: *One output per Flare target* (shown when the project has `.fltar` files, see *Targets*) and
   *Keep conditions* (topics once, conditions kept as `ifndef` or instance filters, see *Keeping conditions*)
   and *Snippets as separate files* (block snippets written once and included).
5. The result downloads as a ZIP named after the project or document.

Other inputs: a single topic or Word document (**Single File**), or pasted HTML (**Text Input**).

Details:

* Only text is uploaded. Images stay in the browser and are put back into the ZIP there, so large projects fit
  the request limits of hosted functions.
* Word documents are converted in the browser (mammoth) and then go the same way as Flare topics.
* Conditions are analysed in the browser.
* The interface follows the browser language (German or English); the DE | EN switch in the header keeps a
  choice. The circled question mark opens a short guide.
* The version in the header carries a build number (`v1.2.0+22`), counted up by the pre-commit hook in
  `.githooks/` (enabled by `bun install`).

## Command line

```bash
# Flare project to AsciiDoc: every topic, images/videos, _variables.adoc, one book per TOC
bun src/flare2adoc/cli.ts "/path/to/Flare Project" out --validate

# Flare project to a Writerside module
bun src/flare2adoc/cli.ts "/path/to/Flare Project" out-ws --writerside

# one output folder per Flare target (its conditions, master TOC and variables apply)
bun src/flare2adoc/cli.ts --list-targets "/path/to/Flare Project" x       # list the targets
bun src/flare2adoc/cli.ts "/path/to/Flare Project" out --targets          # all targets
bun src/flare2adoc/cli.ts "/path/to/Flare Project" out --target "Manual"  # one target (repeatable)

# a single topic (snippets and variables are resolved when it lives in a Flare project)
bun src/flare2adoc/cli.ts "/path/to/Flare Project/Content/Topic.htm" out
```

| Option | Effect |
|--------|--------|
| `--exclude <Set.Tag>` | Exclude a condition tag (repeatable). |
| `--include <Set.Tag>` | Include a condition tag (repeatable). Rules as in Flare, see *Conditions* below. |
| `--targets` / `--target <Name>` | One output folder per Flare target (all, or the named ones); see *Targets* below. |
| `--list-targets` | Print the project's targets (type, master TOC, condition expression) and exit. |
| `--snippet-files` | Write block snippets once as files and include them (AsciiDoc `_snippets/` with `include::`, Writerside `<snippet>` topic files with `<include>`) instead of repeating them. |
| `--keep-conditions` | Keep conditions: topics once; AsciiDoc `ifndef`/`endif` with a book per target, Writerside instance filters with an instance per target. See *Keeping conditions*. |
| `--inline-variables` | Write variable values instead of references. |
| `--apple-icons` | AsciiDoc: admonition icons from the Apple SF Symbols set (`:icon-set: apple`), visible only where the SF Symbols font is installed (macOS). Default: font icons (`:icons: font`). |
| `--rename` | Name output files after the topic title, links included. |
| `--collapsible` | AsciiDoc: keep dropdowns collapsible. Default: the dropdown title becomes a heading. |
| `--writerside` | Write a Writerside module instead of AsciiDoc. |
| `--no-collapsible` | Writerside: dropdowns as plain chapters (default: collapsible chapters). |
| `--no-books` | No `book-*.adoc` (AsciiDoc) or instances (Writerside) per TOC. |
| `--no-resources` | Do not copy images and videos. |
| `--validate` | Render every AsciiDoc result with Asciidoctor and report its warnings. |

## Output

### AsciiDoc

```
out/
  _variables.adoc            all Flare variables as AsciiDoc attributes
  book-online-user.adoc      one combined document per Flare TOC
  02 Planung/
    01-01 CreatActivity.adoc one file per topic, same folders as Content/
  Images/...                 images and videos
```

* Every topic is a standalone document: image, video and cross-reference paths are relative to the file.
* Books are complete documents with internal cross-references and a level offset per TOC depth.
* Optional glossary: `glossary.adoc` or `appendices/glossary.adoc` from the project's `.flglo` files.

### Writerside

| File | Content |
|------|---------|
| `writerside.cfg` | topics, images, `v.list` and instances |
| `<id>.tree` | one instance per Flare TOC, start page = first topic |
| `v.list` | all Flare variables (`%Name%` in the topics; with several variable sets `%Set_Name%`) |
| `topics/*.md` | one Markdown topic per Flare topic, named after its title |
| `images/` | all images and videos, flat, referenced by file name |

Mapping follows the Writerside documentation: notes as blockquotes with `{style="note"}`/`{style="warning"}`,
list styles as `{type="alpha-lower"}`, dropdowns as collapsible chapters, complex tables as `<table>`,
`<video>`, `<shortcut>`, code with language, `{ignore-vars="true"}` where `%...%` is not a variable. Images
missing in the Flare source become comments.

## What it handles

* **Snippets** (`snippetBlock`, `snippetText`) with their own relative paths, recursively, and with their
  conditions: inside the snippet, on the snippet file and on the element that inserts it. The snippet content is
  inserted into each topic, or (*Snippets as separate files*, `--snippet-files`) written once and included:
  block snippets as `_snippets/….adoc` with `include::` in AsciiDoc, as `<snippet>` in their own topic file with
  `<include from=… element-id=…/>` in Writerside.
* **Variables** from `Project/VariableSets/*.flvar`; DateTime variables are filled with the build date.
* **Conditions** with Flare's rules for a target (Basic and Advanced mode), on elements, snippets, whole topics,
  glossary entries and TOC entries, also on selected text within a paragraph (`MadCap:conditionalText`) and as
  `mc-conditions` in a style attribute; resolved by default, or kept (see *Keeping conditions*):
  * no tag set: everything is converted;
  * tags excluded (with or without included tags): tags without a setting stay;
  * only included tags, none excluded: every other tag counts as excluded;
  * content with several tags is kept when one of them is included, otherwise left out when one of them is
    excluded. Content without tags always stays;
  * tags that no tag set (`Project/ConditionTagSets/*.flcts`) defines are ignored, as Flare does, unless you
    name them yourself (dialog, `--include` / `--exclude`).
* **Index keywords** (`MadCap:keyword`, `;` between terms, `:` between levels) become concealed AsciiDoc index
  terms (`indexterm:[Asset,löschen]`); books get an index section for PDF (`[index]`, inside
  `ifdef::backend-pdf[]`, as the HTML backend builds no index). Keywords standing alone between paragraphs
  move into the next block.
* **Cross-references**: `MadCap:xref` text is regenerated from the target, as Flare does; duplicate anchors are
  made unique; links to missing anchors are reported.
* **Malformed Flare lists**: `<ol>`/`<p>` directly inside `<ol>` belong to the preceding step, as Flare
  renders them.
* **Admonitions** from `div.note|tip|warning|important|caution|example` and label paragraphs.
* **Dropdowns** as headings or collapsible blocks.
* **Admonition icons:** font icons (`:icons: font`) everywhere; optionally Apple SF Symbols (`--apple-icons`,
  web option *Apple SF Symbols for admonition icons*), which only render on macOS.
* **Images** with sizes from the HTML or the project stylesheet; **tables** with spans, header rows, column
  widths and nesting; code, equations (LaTeX → `latexmath` in AsciiDoc, `$…$` / `tex` blocks in Writerside), videos (HTML5, YouTube, Vimeo), footnotes, keyboard keys, Unicode file names.
* **Word documents**: one topic per chapter with a TOC (book or instance); API paths, URLs, method lines and
  JSON/XML in normal paragraphs become code blocks; `{{ name }}` placeholders become variables.

## Targets

A Flare target decides what a build contains. With `--targets` (CLI) or *One output per Flare target* (web app,
shown when the dropped project has `.fltar` files) every target is converted into its own folder
(`<out>/<target-name>/`):

* the **condition expression** applies with Flare's rules, see *Conditions*: Basic mode
  (`include["A" or "B"], exclude["C"]`) and Advanced mode with `and`, `or`, `not` and parentheses
  (`include[Set.A and not (Set.B and Set.C)]`), tags quoted or bare; conditions you set in the dialog or with
  `--include` / `--exclude` are added,
* the **TOC** of the target is the only book (AsciiDoc) or instance (Writerside) of that folder; a target
  without one uses the project's primary TOC, else the first TOC, as Flare does,
* **variable overrides** of the target (`Name="General/CompanyName"`, also DateTime) replace the project
  values in `_variables.adoc` / `v.list`.

Checked against the four Flare HTML5 builds in our test projects that are newer than their target and topics
(two of them with `and` expressions): the same topics, except one topic created after the build. Builds older
than their target or topics cannot be compared.

```text
out/
  benutzerhandbuch/   book-pdf-user.adoc, topics, images, _variables.adoc
  online-benutzer/    book-online-user.adoc, topics, images, _variables.adoc
```

## Keeping conditions

By default a run resolves the conditions: what a target leaves out is not written. For docs-as-code you
usually want one set of topics that still knows its conditions. With `--keep-conditions` (CLI) or
*Keep conditions* (web app) every topic is written **once** and keeps its conditions, for both formats.

### AsciiDoc: ifndef/endif and one book per target

* content that a target leaves out is wrapped in
  [`ifndef`/`endif`](https://docs.asciidoctor.org/asciidoc/latest/directives/ifdef-ifndef/), with one attribute
  per combination of tags, e.g. `ifndef::flare-drop-status-xx-deprecated[]`;
* each **book** (`book-<target>.adoc` with `--targets`, otherwise `book-<toc>.adoc`) includes the topics and sets
  the attributes of what its target leaves out, plus its variable values;
* a topic rendered on its own shows everything; inside a book its cross references become internal links.

```text
out/
  book-benutzerhandbuch.adoc   :flare-drop-target-presentation-online-help: …  include::…[leveloffset=+1]
  book-online-benutzer.adoc    :flare-drop-status-xx-deprecated: …
  Topics/…                     ifndef::flare-drop-…[] … endif::flare-drop-…[]
  _variables.adoc
```

Inline conditional text gets the directives on lines of their own; where the text is glued to a neighbouring
word or punctuation (`job<cond> or process</cond>,`), both variants are written (`ifndef` and `ifdef`) so
neither shows a stray space. Inside bold, italic or code the formatting stays complete in both variants
(`*Bold web*` / `*Bold*`). Rendered with Asciidoctor, every book shows the same text as the resolved
conversion of its target: checked on 29 target books of 8 real Flare projects. 25 are identical; the other 4
differ only in the two cases noted under *Known limitations* (conditional text in a heading, links to a topic
the target leaves out).

### Writerside: instance filters and one instance per target

One module with one instance (`.tree`) per target (`--targets`) or per TOC. Content that an instance leaves out
gets an [instance filter](https://www.jetbrains.com/help/writerside/conditional-content.html) naming the
instances without it:

* blocks: `<if instance="!ob">` … `</if>` with blank lines around the Markdown inside;
* running text: `<if instance="!ob">conditional words</if>` inside the paragraph;
* list items and table rows: the list or table is written as XML (`<list>`, `<table>`) with `instance="!ob"` on
  `<li>` / `<tr>`, as Markdown lists and pipe tables cannot carry filters;
* each `.tree` lists only the topics of its target; variable values of a target go into `v.list` as
  `<var … instance="ob"/>`.

Checked the same way on 29 instances of 8 projects (the topic text of each instance with its filters applied
against the resolved target): no differences apart from those two cases, dropdowns written as `<chapter>`
instead of a heading where conditional content follows them, and topic file names with a `-2` suffix where all
topics of the project are written.

## Known limitations

What the converter cannot do (yet), so you know where manual work remains.

### Flare projects

* **Snippets are inserted by default:** each topic gets its own copy of the snippet text. With
  `--snippet-files` block snippets become files, except those that contain headings, anchors, dropdowns or links
  to other topics, those used inside lists, tables or boxes, and inline snippets (`snippetText`); these stay
  inserted.
* **Targets (`.fltar`) are read only for what decides the content:** condition expression, master TOC and
  variable overrides. Skins, page layouts, stylesheets and output formats do not apply to AsciiDoc or
  Writerside. Without `--targets` (or the web switch) targets are ignored and one selection applies to the
  whole run. Every target is converted on its own, so topics that several targets share are written once per
  target. Targets whose TOC has no topics are skipped. Text outside `include[...]` / `exclude[...]` in an
  expression is ignored with a warning.
* **Condition dialog and tag sets:** the converter ignores tags that no tag set defines (as Flare does); the
  dialog still lists them and does not mark them.
* **Kept conditions:** conditional text inside a heading, title, term or link text stays unconditional, with
  a warning (AsciiDoc line directives cannot go there; for Writerside the same rule applies). Links to a topic
  that a target leaves out stay links to the topic file, where the resolved output shows plain text.
* **Dropped Flare elements:** index keywords in Writerside (Writerside has no index), concepts and concept/keyword links, related
  topics, relationship tables (`.flrtb`), mini-TOC, breadcrumbs, search bar, menu, topic toolbar, QR codes,
  micro content and other skin/output proxies are removed without replacement.
* **Glossary:** a separate glossary document (`glossary.adoc`) exists for AsciiDoc only; Writerside gets the
  glossary topics where Flare shows them, no Writerside glossary file.
* **Skins, page layouts, master pages, stylesheets** (`.flskn`, `.flpgl`, `.flmsp`, CSS) are not converted; the
  stylesheet is only read for image sizes.
* **Broken sources stay broken:** links to missing topics/anchors and missing images are reported (Writerside:
  missing images become comments); they are not repaired.
* **Single topics** (Single File tab, or a topic without its project) cannot resolve variables, snippets outside
  the upload or TOCs – drop the whole project folder (with `Content` and `Project`).

### Word (.docx)
* **Real Word fields are not converted to variables:** `DOCPROPERTY`, `DOCVARIABLE` and content controls bound
  to document properties come out as their last displayed value (plain text).
* **Template syntax:** only simple placeholders `{{ name }}` become variables (value = the placeholder itself);
  loops, conditions and dotted names (`{% for … %}`, `{{ item.name }}`, `{$ … }`) stay text.
* **Chapters:** topics are split at the two highest heading levels (not configurable). Without heading styles
  only bold paragraphs that start with a chapter number (`1. …`, `2.1 …`) count as headings; a title inside a
  table is not recognised as document title.
* **Code detection** for normal paragraphs is heuristic (paths, URLs with a path, `GET /…`, `curl …`,
  JSON/XML); other code in normal paragraphs stays text unless it uses a code style (`Code`, `HTML Preformatted`,
  `Source Code`).
* Not supported: legacy `.doc`, equations (OMML), comments, headers/footers, SmartArt and charts (only their
  fallback picture, if any); tracked changes are not marked as changes.

### Web app (Netlify)
* **Upload limit:** the text of a project must stay below about 4 MB compressed and the conversion below 60 s per
  request; larger projects need a local run (`bun run dev`) or the CLI. Pictures stay in the browser and do not
  count.
* **Live progress** (SSE) is unreliable on hosted functions; the result is complete when the ZIP downloads.
* **Languages:** the interface is German and English; messages coming from the server (conversion errors,
  warnings in the progress view) are English only.
* **Word in the browser:** very large Word files are converted in the browser's memory and can be slow.

### General
* **Output formats:** AsciiDoc and Writerside Markdown only (no DITA, no plain Markdown/GFM flavour, no PDF/HTML
  rendering – use Asciidoctor or Writerside for that).


## Architecture

```
Flare project / topic (.htm) --+
Word (.docx) -> mammoth -> HTML +--> src/flare2adoc (preprocess -> rules -> AsciiDoc or Writerside writer) -> output
```

| Path | Role |
|------|------|
| `src/flare2adoc/preprocess.ts` | conditions, snippets, absolute URLs, joining `<pre>` lines |
| `src/flare2adoc/rules.ts` | Flare rules shared by both writers |
| `src/flare2adoc/converter.ts` | AsciiDoc writer |
| `src/flare2adoc/writerside.ts` | Writerside writer |
| `src/flare2adoc/index.ts`, `writerside-project.ts` | project batch, resources, variables, TOCs to books / instances |
| `src/core/services/document-service.ts` | single files and pasted HTML |
| `src/core/services/batch-service.ts` | folders and projects |
| `lib/upload-bundle.ts` | text-only upload, images restored in the browser |
| `lib/word-in-browser.ts` | Word to topics, code and variables in the browser |
| `lib/i18n.ts`, `lib/i18n-de.ts` | interface language |
| `app/api/*` | REST routes used by the web app (`batch-convert`, `convert-file`, `convert`, `progress`, `health`) |

## Development

```bash
bun run test             # all Jest tests
bun run test tests/flare2adoc.test.ts
bun run lint
```

Use `bun run test`, not `bun test`: the latter starts Bun's own test runner instead of Jest. Node.js is still
needed: Next.js, Jest and the pre-commit hook run on it, and so do the Netlify functions.

Core tests: `tests/flare2adoc.test.ts` and `tests/flare2adoc-writerside.test.ts` (fixture project in
`tests/fixtures/flare2adoc-project`), `tests/word-in-browser.test.ts`. Reference runs on two real projects (88 and
289 topics); the only remaining findings are links and images already broken in the Flare
sources. The conversion was also checked once on Windows, macOS and Linux with identical results.

## About and contact

I provide this tool on GitHub at <https://github.com/wombat-26/madcap-converter> and as a ready-to-use web app at
<https://madcapflare.netlify.app>.

If your documentation team needs support moving to docs-as-code and CI, I would be glad to get to know you.
Email: [meckardt@me.com](mailto:meckardt@me.com)

Matthias Eckardt, senior technical writer in Munich. More of my tools and writing:
[quelltext-klartext.de](https://quelltext-klartext.de/) · [CV (English)](https://quelltext-klartext.de/me/cv-english.html) ·
[Lebenslauf (Deutsch)](https://quelltext-klartext.de/me/)

## License

ISC, see [LICENSE](LICENSE).

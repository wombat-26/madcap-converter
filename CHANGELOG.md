# Changelog

All notable changes to the MadCap Converter project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.2.0+54] - 2027-01-01

### Security
- **zod 4.6.7** (GHSA-mrhx-c7xc-m3w5): zod 3 could run out of memory while checking oversized input.

### Changed
- **Bun instead of npm:** [Bun](https://bun.sh) installs the packages, starts the build (also on Netlify) and runs
  the command line tool (`bun src/flare2adoc/cli.ts …`). Node.js is still needed: Next.js, Jest, the pre-commit
  hook and the Netlify functions run on it. Run the tests with `bun run test`, not `bun test`.
- **Next.js 16, React 19 and ESLint 9:** the build uses Turbopack, ESLint the flat config `eslint.config.mjs`.

### Added
- `bun.lock` is in the repository, so every build installs the same package versions. Before, the lockfile was
  ignored by Git.
- Astryx CLI as a development dependency, with its guidance in `CLAUDE.md`.

## [1.2.0+42] - 2026-12-12

### Changed
- **Apple SF Symbols are optional:** AsciiDoc headers now contain only `:icons: font`; `:icon-set: apple` (and its
  comment) is written only with `--apple-icons` / the web option *Apple SF Symbols for admonition icons*, as
  the SF Symbols font exists only on macOS. The text input now also passes the AsciiDoc options (dropdowns as
  collapsible blocks, icons).
- **Conditions follow Flare's rules for a target** (MadCap help, "Associating Conditions With Targets"):
  with exclusions, tags without a setting stay; with only included tags, every other tag is excluded; content
  is kept when one of its tags is included, otherwise left out when one of its tags is excluded. Before, content
  was only dropped when all of its tags were excluded, and includes plus excludes acted like "include only".
  Rules in `src/flare2adoc/conditions.ts`, shared by the converter and the dialog.
- **Condition dialog like Flare's target editor:** every tag is set to Include, Exclude or no setting (no
  more modes); the footer says which Flare rule applies; bulk pattern can include or exclude; the impact
  preview counts files with an excluded tag. The *Print Output* preset includes print/PDF tags and excludes
  online ones, like a Flare print target.

### Fixed
- **Writerside: subscript and superscript** (`<sub>`, `<sup>`) were written as plain text (h<sub>min</sub> became
  "hmin"); now `<format style="subscript">` / `<format style="superscript">`.
- **Micro content** (`MadCap:microContent`, used only for Flare's search results) no longer leaves an anchor
  such as `[[microcontent1]]`; its content stays in the topic as Flare shows it.
- **Equations** (`MadCap:equation`, LaTeX as `$…$` or `$$…$$`) were written as escaped text with broken braces.
  AsciiDoc: `latexmath:[…]` in the text and `[latexmath]` blocks, `:stem: latexmath` in the topic and book
  header; Writerside: `$…$` in the text and `tex` code blocks. Checked on two real projects (339 files, no
  Asciidoctor messages).
- Kept conditions on selected text (AsciiDoc): inside bold, italic or code the formatting stays intact in both
  branches (`*Bold web*` / `*Bold*`), empty marks are dropped; code with a conditional part becomes one code
  span per part (also Writerside).
- Conditions written as CSS in a style attribute (`style="mc-conditions: 'Set.Tag'"`) count like
  `MadCap:conditions`.
- Note boxes whose first paragraph is only the label word (`<div class="note"><p>Note</p>…`) showed the
  word again as text; it is now the box label (AsciiDoc and Writerside).
- Kept conditions: a picture alone in a paragraph lost its condition (both formats).
- Books: a `]` in the text of a book-internal link (`<<id,text>>`) showed a stray backslash.
- **Included conditions had no effect:** the dialog sent `includeConditions`, but the converter never applied
  them. They are now applied everywhere (elements, snippets, topic-level conditions, glossary entries, TOC
  entries). CLI: `--include Set.Tag`.
- Presets now select the project's tags: built-in presets name plain tags ("Draft", "Print-Only"), which never
  matched the project's `Set.Tag` names, so they selected nothing.
- Opening the dialog no longer overwrites a restored preset with the recommended exclusions, and Ctrl+A no
  longer resets to them.
- Conditions on TOC entries (`Conditions="…"` in `.fltoc`) are applied to books and Writerside instances.
- Writerside instances: children of a TOC entry without title and topic were walked twice.

### Tests
- `tests/snippet-files.test.ts`: snippet files in AsciiDoc (topics, books, kept conditions, targets) and Writerside; the
  rendered text equals the inserted variant.
- `tests/snippets-conditions.test.ts`: snippets in targets (conditions inside a snippet, on the snippet file
  and on the snippet element, nested snippets, target variables) and conditions on selected text (bold,
  italic, code, span, table cell, style attribute), resolved and kept, AsciiDoc rendered with Asciidoctor.
- `tests/conditions.test.ts`: Flare's condition rules, including the examples from the MadCap help.
- `tests/flare-target-semantics.test.ts`: checked against a Flare PDF build of a real project (PDF
  target `include[PDF], exclude[Online Help]`; 97 % of the book's text lines found in Flare's PDF).

### Added
- **Index keywords** (`MadCap:keyword`) were dropped; AsciiDoc now writes them as concealed index terms
  (`indexterm:[primary,secondary,tertiary]`, several terms per keyword, levels from `:`), in headings, dropdown
  titles and text; keywords alone between blocks move into the next block, so no empty paragraph remains.
  Books get `[index]` for Asciidoctor PDF (`ifdef::backend-pdf[]`). Writerside has no index; keywords stay
  dropped there. Checked on two real projects (29 terms, no Asciidoctor messages).
- **Snippets as separate files** (`--snippet-files`, web switch "Snippets as separate files"): block snippets are
  written once and included. AsciiDoc: `_snippets/<path>.adoc` with `include::`, images and variables from
  `{flare-root}` so that topics in any folder and the books can include them; nested snippets are included
  from the snippet file, conditions stay in the snippet file (resolved, or `ifndef` when kept). Writerside:
  `snippet-<name>.md` with `<snippet id>` and `<include from element-id/>`. Snippets with headings, anchors,
  dropdowns or links to other topics, snippets inside lists, tables or boxes and inline snippets stay inserted.
  Checked on two real projects: the rendered books equal those of the inserted variant.
- **Kept conditions (Writerside)**: one module, one instance per target or TOC; `<if instance="!…">` around
  blocks and running text, `instance="!…"` on `<li>` / `<tr>` (lists and tables with conditional items are
  written as XML), each `.tree` lists the topics of its target, target variable values as
  `<var … instance="…"/>` in `v.list`. A "Note:" label followed by conditional content makes the whole box
  conditional (both formats).
- **Kept conditions (AsciiDoc)**: `--keep-conditions` / *Keep conditions* / option `keepConditions`.
  Topics are written once with `ifndef::flare-drop-…[]` around content that a target (or the selection)
  leaves out: blocks, list items, table rows, snippets, glossary entries and running text (glued neighbours
  go into both `ifndef` and `ifdef` branches). One book per target (`book-<target>.adoc`) or per TOC includes
  the topics with `leveloffset` and sets the attributes and variables of its target; paths and cross
  references use `{flare-root}`, so topics render on their own and inside books. Tested by rendering:
  each book shows the text of the resolved conversion (`tests/keep-conditions.test.ts`).
- **Flare targets (`.fltar`)**: `src/flare2adoc/targets.ts` reads the condition expression, the TOC and
  variable overrides (`Name="Set/Name"`, DateTime values formatted). A target without a TOC uses the project's
  primary TOC, else the first TOC (MadCap help, "Primary TOC").
- **Condition expressions** (`conditions.ts`): Basic and Advanced mode, `and` / `or` / `not` / parentheses,
  quoted or bare tags; evaluated with Flare's rules for include and exclude. Option `conditionExpression`
  for project and topic conversion.
- **Tags that no tag set defines are ignored** (`loadConditionTags`, `Project/ConditionTagSets/*.flcts`),
  as Flare does; tags named by the user still count. Found by comparing with Flare HTML5 builds: with an
  include-only expression, topics carrying only such a tag were in Flare's output.
- `convertProjectTargets` / `convertProjectTargetsToWriterside` write one folder per target with its TOC as
  the only book or instance; targets whose TOC has no topics are skipped. CLI: `--targets`,
  `--target <Name>`, `--list-targets`. Web app: switch *One output per Flare target* (shown when the project
  contains `.fltar` files); `BatchService` option `useTargets`.
- Options `tocs` and `variableOverrides` for project conversion (AsciiDoc and Writerside).
- **Word in the browser**: `.docx` files are turned into HTML and pictures in the browser (mammoth browser
  build, `lib/word-in-browser.ts`); only the text goes to the server (upload bundle), so large Word files with
  pictures also convert on Netlify. Single Word files download as a ZIP with `images/`.
- **Word chapters become topics**: a Word upload becomes a small Flare project – one topic per chapter
  (the two highest heading levels, headings shifted so each topic starts with its title), a TOC with the
  chapter hierarchy (AsciiDoc book, Writerside instance tree), bookmark links pointing to the right topic,
  Word's own table of contents removed, the "Title" paragraph as document title.
- **API calls as code in Word**: normal paragraphs that are a request path, a URL with a path, a method
  line (`GET /…`), a command (`curl …`) or a JSON/XML payload become code blocks (JSON indented).
- **Word template placeholders as variables**: `{{ name }}` (docxtpl, Jinja, Mustache) become variables of the
  set `Template` (`_variables.adoc` / `v.list`, value `{{name}}`); loops, conditions and dotted names stay text.
- **Word without heading styles**: bold paragraphs starting with a chapter number (`1. …`, `2.1 …`) are
  headings, so such documents are split into topics as well.
- **Condition analysis in the browser**: the condition dialog no longer calls `/api/analyze-conditions`
  (timeouts with large projects); `ConditionAnalyzer` uses a regex instead of JSDOM.

### Removed
- Leftovers from 2025: the MCP check in `/api/health` (now version and runtime only), the unused
  `test-batch/` folder (sample files and ZIPs), `components/ui/checkbox.tsx`, `tests/setup.ts`, and the
  library build settings in `tsconfig.json` (`outDir: build`, declarations).
- Unused dependencies: `concurrently`, `html-validate`, `jsdom`, `turndown`, `uuid`, `w3c-html-validator`,
  `@radix-ui/react-checkbox`, `adm-zip`, `form-data`, `msw`, `node-fetch`, `@types/glob`, `@types/jsdom`,
  `@types/turndown`, `@types/uuid`.
- Unused code and tests: placeholder pages `app/simple` and `app/test`, `/api/debug-flvar` with
  `flvar-parser.ts`, `/api/analyze-conditions` and `/api/formats` (the web app no longer calls them),
  `components/ui/textarea.tsx`, unused test fixtures and helpers, the Playwright tests from August 2025
  (`tests/e2e`, `playwright.config.ts`, `npm run test:e2e`).

### Changed
- **Bilingual web app (German / English)**: follows the browser / operating system language; a DE | EN switch
  in the header keeps the choice (`lib/i18n.ts`, German texts in `lib/i18n-de.ts`).
- CI workflow `cross-platform.yml` removed again (the Windows check was a one-off; results in the history).
- Circled **?** in the header opens an English quick guide with the motivation for the app.
- The "early prototype / Windows paths" notice is gone; the header shows the version with a build number
  (`v1.2.0+16`). `.githooks/pre-commit` counts `build` in package.json up with every commit (activated by
  `npm install` via the `prepare` script).
- CI (`.github/workflows/cross-platform.yml`): tests and conversion on Linux, Windows and macOS.

### Fixed
- Name of the batch ZIP follows the selection (until a name is typed): the Word document's name, the Flare
  project folder (`<folder>-converted`), or `converted-word-documents`.
- Batch selection: a new folder (project) replaces the previous selection, and anything dropped after a
  project replaces it too; loose files still add up. A Word file dropped after a project no longer converts
  the old project along with it.
- **Writerside output** of the flare2adoc pipeline (`src/flare2adoc/writerside.ts`, `writerside-project.ts`):
  a complete help module (`writerside.cfg`, one `.tree` instance per Flare TOC, `v.list`, `topics/`, `images/`)
  from a Flare project, or a single topic. CLI: `--writerside`, `--no-collapsible`.
  - Admonitions with `{style}`, lists with `{type}`/`{start}`, collapsible chapters for dropdowns (`<chapter>`
    when content follows the dropdown), images by file name with width, Markdown or XML tables, videos,
    `<shortcut>`, variables as `%name%`, `{ignore-vars="true"}` for URL-encoded `%…%`.
  - Ids in ASCII (`ä` → `ae`), topic files named after their titles.
- `src/flare2adoc/rules.ts`: Flare rules shared by the AsciiDoc and Writerside writers.
- `tests/flare2adoc-writerside.test.ts`.

### Changed
- Web UI batch upload (`lib/upload-bundle.ts`): text files go to the server as one compressed bundle, pictures
  only as stubs with their size; the browser puts the real files into the result ZIP. Whole projects fit the
  hosting limits (an 89 MB project → 1 MB upload). The condition analysis sends only the condition
  attributes (3 MB → 45 KB).
- `DocumentService` and `BatchService` use the flare2adoc pipeline for every conversion, AsciiDoc and
  Writerside; the web UI's Writerside options are the new ones.
- Word documents (`.docx`) go through mammoth → HTML → the same pipeline; pictures are written to `images/`.
- Jest leaves `tests/e2e` to Playwright.

### Removed
- The old converters and their services: `src/core/converters/*` (HTML, MadCap, enhanced/advanced/full/optimized
  AsciiDoc, Writerside Markdown, Word), MadCap/HTML preprocessors, Writerside batch/project/variable services,
  validators, TOC discovery, simple services, the MCP server stub (`src/index.ts`), the old web UI
  (`components/madcap-converter-web-ui.tsx`), the unused API routes `convert-with-toc` and `discover-tocs`,
  and the tests that only covered them. `legacyAsciidoc` / `legacyWriterside` are gone.
- Debug scripts, test HTML/ZIP files and reports in the repository root, `.bak` files, a stray `v.list`.
- Unused packages: six `@radix-ui/*` packages and `diff`.

### Fixed
- AsciiDoc: links nested in links became nested xrefs; xref targets starting with `@` were not recognized;
  `{EN}`, `{items}` or `{Sprachkürzel}` in text and variable values were read as attribute references.
- Folders that cannot be read (e.g. system folders) no longer stop a batch conversion.
- Code written as one `<pre>` per line (Word imports) becomes one code block.
- Writerside: pictures and videos missing in the Flare source (e.g. outside the project) are kept as comments
  instead of references that Writerside reports as VIS001.

## [1.2.0] - 2026-12-08

### Added
- **flare2adoc** (`src/flare2adoc/`): new MadCap Flare → AsciiDoc pipeline, used for every AsciiDoc conversion
  (web UI, API, MCP) and as a CLI (`npx tsx src/flare2adoc/cli.ts <project|topic.htm> <out>`).
  - Malformed Flare lists (`<ol>`/`<p>` directly inside `<ol>`) are attached to the preceding step instead of
    being duplicated (fixes e.g. `01-01 CreatActivity.htm`).
  - Snippets with their own relative paths, variables as attributes (`_variables.adoc`, DateTime variables
    evaluated), condition filtering, admonitions incl. label paragraphs, tables, code snippets, videos.
  - `MadCap:xref` text regenerated from the target as Flare does; links to missing anchors are reported.
  - Inline icon sizes taken from the project stylesheet (`img.IconInline`).
  - Standalone topics with plain relative paths; one combined `book-*.adoc` per Flare TOC.
  - Dropdown titles become real headings; `--collapsible` keeps collapsible blocks.
  - `--rename` / `renameFiles`: output files named after the topic title, links updated.
  - Glossary proxy and separate `glossary.adoc` / `appendices/glossary.adoc` rendered from `.flglo`.
  - Every document header contains `:icons: font` and `:icon-set: apple`.
  - `--validate` renders all results with Asciidoctor.
- `tests/flare2adoc.test.ts` with a fixture project reproducing the problem structures.

### Changed
- `DocumentService` and `BatchService` route `format: 'asciidoc'` to flare2adoc
  (`legacyAsciidoc: true` keeps the old converters reachable).
- Projects uploaded without `Project/` or `.flprj` are recognised by their `Content/` folder.
- Glossary files no longer get appended to every topic (`include::glossary.adoc[]` removed); definitions
  containing HTML are no longer lost.
- `list-processing-regression`: h2 maps to `==` (first level below the title), no skipped section levels.

### Removed
- **Zendesk HTML output**: converter, options component, API format, store options, validation and docs.
- `components/madcap-converter-web-ui.backup.tsx` (unused copy of the old UI).


## [2024-12-18]
### Added
- **MadCap Markdown Converter** - Custom DOM-based markdown converter for highest quality output
  - Eliminates broken italics formatting issues (e.g., `\_> Activities\_`)
  - Proper HTML entity decoding using JSDOM textarea element
  - Smart inline vs block image detection based on size and class
  - Clean text processing with whitespace normalization
  - MadCap-specific element handling (notes, warnings, tips, keyboard spans)
  - Comprehensive post-processing for clean markdown structure
  - Custom table handling with proper Markdown table syntax
  - Blockquote formatting for MadCap notes and warnings
- **Pandoc Integration** - External pandoc converters for debugging and comparison
  - Pandoc AsciiDoc converter with customizable options
    - Supports `--standalone`, `--shift-heading-level-by=-1`, `--wrap=preserve`
    - Automatically uses `+auto_identifiers` extension
  - Pandoc Markdown converter for comparison testing
- **Enhanced Markdown Converter** - Improved TurndownService with MadCap rules
  - Better emphasis handling (uses asterisks instead of underscores)
  - Custom rules for MadCap dropdowns and notes
  - Improved table and list formatting
- **Writerside Markdown Converter** - CommonMark 0.31.2 compliant converter for JetBrains Writerside
  - Full CommonMark specification compliance with proper escaping
  - Writerside admonitions using blockquote syntax with `{style="note"}` attributes
  - Smart image handling (≤32px images automatically inline)
  - Advanced list processing (tight vs loose, multi-paragraph support)
  - Proper table generation with headers and separators
  - Fenced code blocks with language specification
  - Hard line breaks using double-space syntax
  - Special handling for MadCap-specific classes

### Changed
- Expanded format options to include multiple converter variants
- Updated UI to show all converter options with visual distinction (color-coded icons)
- Enhanced documentation to explain converter quality differences
- Updated CLAUDE.md with detailed converter descriptions
- Updated README.md with quality comparison section

### Fixed
- Removed console.log statements that interfered with MCP JSON-RPC protocol
- Fixed "MCP and UI not loading after 1 conversion" issue
- Fixed TypeScript errors in DOM element style access
- Updated type definitions across all services for new formats
- Fixed pandoc option compatibility issues (`--base-header-level` deprecated)
- Fixed file extension mapping for new converter formats

## [2024-12-17]
### Added
- **Edge Case Analysis** - Comprehensive documentation of conversion edge cases
  - Created EDGE-CASE-FINDINGS.md with detailed analysis
  - Documented AsciiDoc and Markdown conversion challenges
  - Listed specific MadCap elements requiring special handling

### Fixed
- AsciiDoc ordered list numbering with proper `[loweralpha]` attributes
- Inline icon sizing in AsciiDoc conversions
- TOC discovery to search in correct Project/TOCs directory

## [2024-12-16]
### Added
- **Quality Analysis Script** - analyze-quality.cjs for conversion output analysis
  - Pattern detection for common formatting issues
  - Quality scoring system
  - Detailed reporting of problematic patterns

### Changed
- Improved AsciiDoc post-processing for cleaner output
- Enhanced list continuation handling in AsciiDoc

## [2024-12-15]
### Added
- **AsciiDoc Book Generation** - Professional book structure support
  - TOC-based chapter organization
  - Automatic title extraction from LinkedTitle references
  - Configurable chapter breaks and TOC levels
  - Book doctype with proper metadata

### Fixed
- Variable extraction for complex MadCap variable structures
- AsciiDoc admonition spacing issues

## [2024-12-14]
### Added
- **TOC Discovery Service** - Automatic MadCap TOC file processing
  - Discovers all .fltoc files in project
  - Extracts hierarchy and linked content
  - Supports TOC-based folder structure generation

### Changed
- Enhanced variable extraction with namespace support
- Improved AsciiDoc header generation with proper attributes

## [2024-12-13]
### Added
- **Comprehensive Testing** - Created test suite for converters
  - Unit tests for HTML preprocessing
  - Integration tests for format conversions
  - Test fixtures for MadCap elements

### Fixed
- List processing edge cases in nested structures
- Image path resolution in batch conversions

## [2024-12-12]
### Added
- **Web UI Development** - Next.js interface with Radix UI
  - Comprehensive configuration options
  - Real-time conversion status
  - Format-specific option panels
  - Responsive design with dark mode support

### Changed
- Improved error handling with detailed error messages
- Enhanced progress reporting for batch operations

## Prior Development (June - December 2024)

### Major Milestones
- Initial MCP server implementation
- MadCap Flare specialization features
- Batch processing capabilities
- Cross-reference handling and link rewriting
- Variable extraction and resolution
- Condition filtering system
- Image handling (inline vs block detection)
- macOS metadata file exclusion
- Zendesk Help Center optimization
- File renaming based on H1 headings
- Project rename from document-converter to madcap-converter

### Core Features Implemented
- **Multi-format conversion**: HTML, MadCap Flare, Word to Markdown/AsciiDoc/Zendesk
- **MCP protocol integration**: Full server implementation with 5 main tools
- **Batch processing**: Convert entire folder structures with options
- **Structure preservation**: Maintain or flatten directory hierarchies
- **Smart preprocessing**: HTML repair, list fixing, structure normalization
- **Extensible architecture**: Plugin-based converter system
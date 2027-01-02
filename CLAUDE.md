# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

**MadCap Converter** - Next.js web application and command line tool that converts MadCap Flare projects and Word documents to AsciiDoc and Writerside Markdown. There is no MCP server (removed in December 2026).

## Key Commands

```bash
# Development
bun run dev           # Next.js development server (port 3000)
bun run build         # Build for production
bun run start         # Production server
bun run clean         # Clean build artifacts
bun run clean:cache   # Clean all caches

# Testing
bun run test          # Run all tests (not `bun test`, that is Bun's own runner)
bun run test:api      # API tests only
bun run test:components # Component tests only
bun run test:coverage # Generate coverage report

# Code Quality
bun run lint          # ESLint checks
```

## Git Commits

Claude must not appear as author, committer or co-author (GitHub lists it as a contributor otherwise).
Cloud sessions start with the Git identity `Claude <noreply@anthropic.com>`, so before the first commit in a
cloud session run:

```bash
git config user.name "Matthias Eckardt"
git config user.email "201438304+wombat-26@users.noreply.github.com"
```

- No `Co-Authored-By: Claude`, `Claude-Session` or "Generated with Claude Code" lines in commits or pull requests
- Check before pushing: `git log origin/main..HEAD --format='%an <%ae> | %cn <%ce>%n%b'`

## Architecture

### Core Conversion Flow
```
Flare project / topic (.htm) ─┐
Word (.docx) → mammoth → HTML ┴→ src/flare2adoc (preprocess → rules → AsciiDoc or Writerside writer) → output
```
There is one conversion pipeline; the old converters (`src/core/converters`, MadCapPreprocessor,
WritersideMarkdownConverter …) were removed in December 2026.

### Key Services and Their Responsibilities

**DocumentService** (`src/core/services/document-service.ts`)
- Single files: `.htm/.html` → flare2adoc (`convertTopicFile` / `convertTopicFileToWriterside`),
  `.docx` → mammoth (pictures to `images/`) → the same pipeline; `convertString` for pasted HTML

**BatchService** (`src/core/services/batch-service.ts`)
- Folders/projects: `convertProject` (AsciiDoc) or `convertProjectToWriterside` (Writerside module),
  plus `.docx` files in the folder; progress via `onProgress`

**flare2adoc** (`src/flare2adoc/`) – the pipeline
- `preprocess.ts`: conditions, absolute URLs, snippets, one `<pre>` per line joined; `rules.ts`: Flare
  rules shared by both writers; `converter.ts`: AsciiDoc writer; `writerside.ts`: Writerside writer;
  `index.ts` / `writerside-project.ts`: project batch, resources, variables, TOCs → books / instances;
  `targets.ts` (`.fltar`: condition expression, TOC with Flare's fallback, variable overrides) → one folder per
  target; `conditions.ts`: Flare's include/exclude rules and the expression evaluator (and/or/not); tags not
  defined in `Project/ConditionTagSets/*.flcts` are ignored, as in Flare
- CLI: `bun src/flare2adoc/cli.ts <project|topic.htm> <out> [--writerside] [--exclude Set.Tag] [--include Set.Tag] [--collapsible] [--targets | --target Name] [--list-targets] [--keep-conditions] [--snippet-files] [--validate]`
- Kept conditions (`keepConditions`): preprocess marks `data-flare-cond`; AsciiDoc: topics once with
  `ifndef::flare-drop-…[]`, books include topics and set the attributes (`buildSharedBook`); Writerside: one
  module, `<if instance="!…">` / `instance` on `<li>`/`<tr>`, one `.tree` per target (`instanceFilter`)
- Snippet files (`snippetFiles`, `--snippet-files`): preprocess marks self-contained snippet blocks as `<flare:snippet data-src>` (content stays inside as fallback); the writers emit `include::` / `<include>` when not nested in a list, table or box; `index.ts` / `writerside-project.ts` convert each snippet once (`snippetRef`), AsciiDoc snippet files use `{flare-root}` paths (`snippetFile` env)
- Tests: `tests/flare2adoc.test.ts`, `tests/flare2adoc-writerside.test.ts` (fixture `tests/fixtures/flare2adoc-project`)

**ConditionAnalyzer** (`src/core/services/condition-analyzer.ts`) – conditions found in an upload (condition dialog)

### Progress Tracking System

**ProgressSessionManager** (`services/ProgressSessionManager.ts`)
- Manages Server-Sent Events (SSE) for real-time progress
- Broadcasts events: file_start, file_progress, file_complete, conversion_complete
- Sessions expire after 30 minutes

**useProgressStream Hook** (`hooks/useProgressStream.ts`)
- Client-side SSE connection management
- **Important**: Only depend on sessionId in useEffect to avoid infinite loops

## Critical Implementation Details

### File Type Support
- **Convertible**: .htm, .html (Flare topics, plain HTML), .docx
- **Resources**: .flsnp (snippets), .flvar (variables), .flglo (glossary), .fltoc (TOC), .css (image sizes)
- Variables: AsciiDoc `_variables.adoc` (`{set_name}`), Writerside `v.list` (`%Set_Name%`)
- Images are referenced where the topic points; *copy images* copies the complete media folders of `Content/`

### API Request Format
Batch conversion with all options:
```javascript
{
  format: 'asciidoc',
  copyImages: true,
  preserveStructure: true,
  variableOptions: { extractVariables: true },
  asciidocOptions: { 
    glossaryOptions: { includeGlossary: true }
  }
}
```

## Common Development Tasks

### Running a Single Test
```bash
# Run specific test file
bun run test path/to/test.test.ts

# Run tests matching pattern
bun run test --testNamePattern="should convert"

# Debug test
node --inspect-brk node_modules/.bin/jest --runInBand path/to/test.test.ts
```

### Testing File Conversions
```bash
# Test single file conversion
curl -F "file=@test.html" -F "format=asciidoc" http://localhost:3000/api/convert-file

# Test batch conversion
curl -F "files=@file1.html" -F "files=@file2.html" -F "format=asciidoc" \
  -F "options={\"copyImages\":true}" http://localhost:3000/api/batch-convert
```

### Checking a Real Project
```bash
bun src/flare2adoc/cli.ts "/path/to/Flare Project" out --validate      # AsciiDoc, Asciidoctor messages
bun src/flare2adoc/cli.ts "/path/to/Flare Project" out-ws --writerside  # Writerside module
```

## TypeScript Configuration

- **Imports without extension** in code reached by Next.js (webpack does not map `.js` → `.ts`)
- **Path Aliases**: `@/` maps to project root
- **Strict Mode**: Enabled - handle all nullable types
- **Target**: ES2022 with ESNext module resolution

## Testing Strategy

- **API Tests**: Test REST endpoints with real file conversions
- **Component Tests**: React component behavior with jsdom
- **Core Tests**: flare2adoc pipeline and services

<!-- ASTRYX:START -->
Astryx v0.7.25 · 90+ components
CLI: run every command as `npx astryx <cmd>` (shown below as `astryx ...`).

SETUP (once, in app entry e.g. main.tsx) — without these, components render unstyled:
  import "@astryxdesign/core/reset.css";
  import "@astryxdesign/core/astryx.css";

WORKFLOW — start every page from a template, never from scratch:
1. `astryx build "<idea>"` — names the template to scaffold from and the parts it lacks.
2. `astryx template <name> <path>` — scaffold it; keep its frame, gap and padding; replace the content.
3. `astryx component <Name>` to read props before using one; `astryx template <Block>` prints a block example to read for a part it lacks. Astryx names differ from other libraries: buttons, badges, tokens and tabs take their text in `label` (Text, Heading and Link take children), booleans start with `is` or `has` (`isOpen`, `isDisabled`), and every input takes `value` and `onChange`.
Changing an existing page? Keep it: skip step 2 and add components inside its sections; read a block example when it helps.
Before you deliver a build, run `astryx doctor --built <dir>`; don't deliver it if it fails.
When asked to share a page as one file, run `astryx experimental export <page.tsx>`: the file opens anywhere and its controls work; `--reverse` gets the source back.

RULES:
- No <div> — components handle all layout and spacing.
- Read `astryx docs layout` before changing a template's frame.
- Dense data = rows (Table, List/Item), not Card-wrapped lists. Badge = counts only.
- Style with component props first, then Tailwind utilities backed by tokens. No raw hex/px.
- Palettes and custom colors go through the theme, never :root overrides; so does a denser or roomier app, never gap and padding changes page by page. A change to one kind of part (the sidebar, its selected item, the gaps in a form) is a theme change too, not props on one page. Run `astryx theme add <slug>` to import; in code, extend an imported theme to customize it; `theme eject <slug>` only forks source. See `astryx docs theme`.
- SELF-CHECK: re-read the file; replace any style={{…}}, raw <div>/<span>, imported .css/@apply, or hardcoded/arbitrary value (bg-[#fff], p-[13px]) with the component or a token-backed utility.

`astryx help` lists every command. Key ones beyond the workflow:
  search "<query>"   find any component / hook / doc / template
  discover <words>   integrations you could add
  docs <topic>       getting-started, principles, tokens, theme … (`astryx docs` lists all)
  docs cli           commands and API reference
  docs authoring     build an integration package, and every field it holds
  upgrade --from <old version> --apply   run after a dependency bump
To remove this block, run `astryx init --remove-agents`, which removes it from the agent files at the project root and in the folder you run it in; from any other file it leaves, delete everything from ASTRYX:START to ASTRYX:END.
<!-- ASTRYX:END -->

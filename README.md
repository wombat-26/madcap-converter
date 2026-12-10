# MadCap Converter

> **A comprehensive web application and Model Context Protocol (MCP) server that expertly converts MadCap Flare source files to AsciiDoc and Writerside Markdown. Features both a modern Next.js web interface and MCP server capabilities for seamless AI workflow integration.**

Transform your technical documentation with intelligent conversion that preserves structure, formatting, and semantic meaning while supporting advanced features like dynamic variable resolution, snippet processing, cross-reference handling, condition filtering, and comprehensive batch operations.

> IMPORTANT: Early prototype — only working and tested with macOS and Linux file paths. Windows paths are not yet supported/verified.


## 🆕 MadCap Flare → AsciiDoc (flare2adoc, December 2026)

AsciiDoc output is produced by a new, compact pipeline in [`src/flare2adoc/`](src/flare2adoc/). It replaces the
previous AsciiDoc converters for every `format: 'asciidoc'` conversion — in the web UI, the API routes and the
MCP server — and is also available as a command line tool.

### Command line

```bash
# whole project: every topic, images/videos, _variables.adoc, one book per TOC
npx tsx src/flare2adoc/cli.ts "/path/to/Flare Project" out --validate

# a single topic (snippets and variables are resolved when it lives in a Flare project)
npx tsx src/flare2adoc/cli.ts "/path/to/Flare Project/Content/02 Planung/01-01 CreatActivity.htm" out
```

| Option | Effect |
|--------|--------|
| `--exclude <Set.Tag>` | Exclude a condition tag (repeatable). Content is dropped when *all* of its conditions are excluded. |
| `--inline-variables` | Write variable values instead of `{attribute}` references. |
| `--rename` | Name output files after the topic title (`First Document` → `first-document.adoc`), links included. |
| `--collapsible` | Keep dropdowns collapsible (`[%collapsible]`). Default: the dropdown title becomes a real heading. |
| `--no-books` | Do not create `book-*.adoc` per TOC. |
| `--no-resources` | Do not copy images and videos. |
| `--validate` | Render every result with Asciidoctor and report its warnings. |

### Output

```
out/
├── _variables.adoc              # all Flare variables as AsciiDoc attributes
├── book-online-user.adoc        # one combined document per Flare TOC
├── 02 Planung/
│   └── 01-01 CreatActivity.adoc # one file per topic, same folder structure as Content/
└── Images/…                     # referenced images and videos
```

* Every topic is a **standalone document**: image, video and xref paths are plain paths relative to the file,
  without `imagesdir` or other attribute tricks, so topics render in any AsciiDoc editor.
* Every document header contains `:icons: font` and `:icon-set: apple`.
* The **books** are generated as complete documents (paths relative to the output root, internal cross
  references, level offset per TOC depth).

### What it handles

* **Malformed Flare lists** – `<ol>`/`<p>` directly inside `<ol>` belong to the preceding step (as Flare renders
  them); nested content after a sub-list is attached correctly.
* **Snippets** (`snippetBlock`, `snippetText`) with their own relative paths, recursively.
* **Variables** as attributes in `_variables.adoc`; DateTime variables are filled with the build date.
* **Conditions** (`--exclude`), also for whole topics, snippets and glossary entries.
* **Admonitions** from `div.note|tip|warning|important|caution|example` and label paragraphs
  (`<span class="noteInDiv">Note:</span>`, `<p class="importantInDiv">`, `<i>Note</i>`); meaningful labels such as
  „Attention! Data loss!" are kept as block title.
* **Dropdowns** become headings one level below the current heading (`[discrete]` inside lists and boxes), or
  collapsible blocks with `--collapsible`.
* **Cross references**: `MadCap:xref` text is regenerated from the target (title or anchor paragraph), as Flare
  does; anchors that exist in several topics are made unique; links to missing anchors are reported.
* **Images**: sizes from the HTML or from the project stylesheet (e.g. `p img.IconInline { height: 18px }`),
  written as `width` because Asciidoctor's CSS ignores a `height` attribute.
* **Tables** (col/row spans, header rows, column widths, nested tables), **code snippets**, videos (HTML5,
  YouTube, Vimeo), footnotes, keyboard keys, glossary proxy, Unicode file names (NFC).

### Web UI and API

`DocumentService` and `BatchService` use flare2adoc for every conversion; Word documents are turned into HTML
with mammoth first (pictures into `images/`). With *Copy images* the complete image folders are copied, used or not. With
`asciidocOptions.glossaryOptions.includeGlossary` a `glossary.adoc` (or `appendices/glossary.adoc` for
`glossaryFormat: 'book-appendix'`) is written from the project's `.flglo` files.

### Tests

`tests/flare2adoc.test.ts` (fixture project in `tests/fixtures/flare2adoc-project`) covers the cases above and
renders the results with Asciidoctor. The real-world reference is the CampaignPl EN project: 88 topics and two
books render without a single Asciidoctor warning, and the text matches Flare's own HTML5 output.

## 🆕 MadCap Flare → Writerside (December 2026)

The same pipeline writes a [Writerside](https://www.jetbrains.com/help/writerside/) help module
([`writerside.ts`](src/flare2adoc/writerside.ts), [`writerside-project.ts`](src/flare2adoc/writerside-project.ts)).
Both writers share the Flare rules in [`rules.ts`](src/flare2adoc/rules.ts), so AsciiDoc and Writerside output
contain the same text.

```bash
# whole project → Writerside module
npx tsx src/flare2adoc/cli.ts "/path/to/Flare Project" out --writerside
# a single topic (with v.list and images/ next to it)
npx tsx src/flare2adoc/cli.ts "/path/to/topic.htm" out --writerside
# dropdowns as plain chapters instead of collapsible ones
npx tsx src/flare2adoc/cli.ts "/path/to/Flare Project" out --writerside --no-collapsible
```

Output, as Writerside expects it:

| File | Content |
|------|---------|
| `writerside.cfg` | `<ihp>` with topics, images (`web-path`), `v.list` and the instances |
| `<id>.tree` | one instance per Flare TOC (`ou.tree` for "Online User" …), start page = first topic |
| `v.list` | all Flare variables (`%Set_Name%` in the topics; DateTime variables evaluated) |
| `topics/*.md` | one Markdown topic per Flare topic, file named after the title (`create-a-new-activity.md`) |
| `images/` | all images and videos, flat, referenced by file name |

Mapping (following the Writerside documentation):

- Notes/tips/warnings → `> …` blockquotes with `{style="note"|"warning"}`, label as bold title.
- Lists with 4-space nesting, `{type="alpha-lower"}` / `{type="none"}` / `{start="n"}` after an empty line
  (other Flare list styles fall back to numbers, with a warning).
- Dropdowns → `## Title {id="…" collapsible="true"}`; if normal content follows a dropdown,
  `<chapter title="…" collapsible="true">` so the content stays outside.
- Images `![alt](file.png){ width="…" }`, inline icons sized by the stylesheet (`style="inline"` above 32 px).
- Tables: Markdown tables when simple, otherwise `<table style="header-row">` with Markdown in the cells.
- Videos `<video src="…"/>`, keys `<shortcut>`, code with language, cross-references `[text](topic.md#id)`.
- `%…%` that is not a variable (URL encoding, code) gets `{ignore-vars="true"}`.

In the web UI choose *Writerside Markdown*: a project folder becomes the module as ZIP, a single topic the
Markdown file (plus `v.list`). Options: *Dropdowns as collapsible chapters*, *One instance per Flare TOC*.
Tests: `tests/flare2adoc-writerside.test.ts`.
Reference runs: CampaignPl EN (88 topics) and JM DE 7.5 (289 topics), text identical to the AsciiDoc output; the
only remaining findings are links and images that are already broken in the Flare sources.

---

## ⚠️ Known limitations / not yet supported (December 2026)

What the converter cannot do (yet), so you know where manual work remains.

### Flare projects
* **Targets (`.fltar`) are not read.** Conditions to exclude are chosen in the condition dialog (or with
  `--exclude`), not taken from a Flare target; target-specific variable overrides are ignored.
* **Dropped Flare elements:** index keywords (`MadCap:keyword`), concepts and concept/keyword links, related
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
  request; larger projects need a local run (`npm run dev`) or the CLI. Pictures stay in the browser and do not
  count.
* **Live progress** (SSE) is unreliable on hosted functions; the result is complete when the ZIP downloads.
* **Languages:** the interface is German and English; messages coming from the server (conversion errors,
  warnings in the progress view) are English only.
* **Word in the browser:** very large Word files are converted in the browser's memory and can be slow.

### General
* **Output formats:** AsciiDoc and Writerside Markdown only (no DITA, no plain Markdown/GFM flavour, no PDF/HTML
  rendering – use Asciidoctor or Writerside for that).

---


## 🌟 Features

### Multi-Format Input Support
- **HTML Documents** (.html, .htm) - Full HTML5 support with semantic preservation
- **Microsoft Word** (.docx, .doc) - Complete document structure with styles and images
- **MadCap Flare Source Project** - Specialized processing for technical documentation with full MadCap element support

### Multiple Output Formats
- **AsciiDoc** - clean, Asciidoctor-validated output via the flare2adoc pipeline (see above)
  - Correct nested and malformed Flare lists, snippets, variables, conditions, admonitions, dropdowns
  - Image sizes from HTML and project stylesheet, standalone topics plus one book per TOC
  - Glossary generation from MadCap .flglo files
- **Writerside Markdown** - CommonMark 0.31.2 compliant markdown optimized for JetBrains Writerside

**Note**: While the codebase contains additional converter implementations (enhanced-markdown, madcap-markdown, etc.), the current type system restricts output to these two primary formats.

### MCP Integration
- **Claude Desktop Compatible** - Seamless integration with AI workflows
- **Standardized API** - Works with any MCP-compatible client
- **Type-Safe Schema** - Zod validation ensures reliable data handling

### Advanced Processing Capabilities
- 🔧 **Structure Preservation** - Maintains heading hierarchy and document flow
- 🖼️ **Smart Image Handling** - Context-aware image classification with optimized inline icon detection for tables
- 🔗 **Cross-Reference Processing** - Converts MadCap xrefs and links intelligently with proper extension mapping
- 📊 **Metadata Extraction** - Title, word count, warnings, and document statistics
- ⚙️ **Unified MadCap Processing** - Consistent handling across all output formats via shared preprocessing service
- 🎨 **Formatting Options** - Configurable formatting preservation with Microsoft properties cleanup
- 📁 **Batch Processing** - Folder conversion with structure preservation and link rewriting
- 🔄 **Dynamic Variable Resolution** - Automatically discovers and loads all .flvar files with fallback support for Administration_ScreenCommands
- 📝 **Variable Extraction** - Extract MadCap variables to separate files in native formats (AsciiDoc attributes, Writerside XML) instead of flattening to text
- 📋 **TOC Extraction** - Generates master documents from MadCap .fltoc files
- 🗂️ **TOC-Based Structure Conversion** - Discover all TOCs (User Manual, Administration, etc.) and organize output folders by logical hierarchy instead of original file structure
- 📖 **Enhanced AsciiDoc Book Generation** - Creates professional book structure with linked title resolution, chapter breaks, and proper book attributes
- 🚫 **Smart Condition Filtering** - Automatically excludes deprecated, discontinued, and print-only content
- 📝 **List Continuation Support** - Proper handling of `madcap:continue="true"` for sequential numbering across all formats
- 🛡️ **macOS File Filtering** - Automatically excludes macOS metadata files (`._*` and `.DS_Store`) during batch processing

### Enhanced Quality & Validation Features ✨
- 🔍 **AsciiDoc Syntax Validation** - Comprehensive validation layer with orphaned continuation marker detection, broken list structure analysis, and invalid table syntax checking
- 📊 **Advanced Table Processing** - Smart column width calculation, cell formatting preservation, and support for complex table features (colspan, rowspan, alignment)
- 🛤️ **Intelligent Path Resolution** - Cross-platform path normalization, smart project structure detection, and alternative path searching with file existence validation
- 🔄 **Enhanced Variable Processing** - Multi-project support, missing variable detection with suggestions, and improved error handling with configurable fallback strategies
- ⚙️ **Configurable Validation Strictness** - Choose from strict, normal, or lenient validation modes with detailed error reporting and line-by-line suggestions
- 🏗️ **Robust Error Handling** - Graceful fallbacks to legacy methods ensure conversion always succeeds, even when enhanced features encounter issues

---

## 🚀 Quick Start

### Prerequisites
- Node.js 18+ 
- npm or yarn
- TypeScript knowledge (for development)

### Installation

```bash
# Clone the repository
git clone https://github.com/wombat-26/madcap-converter.git
cd madcap-converter

# Install dependencies
npm install

# Build the project
npm run build

# Test the installation
npm start
```

### Verify Installation
```bash
# Test the MCP server
echo '{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{}}' | node build/index.js
```

---

## 🔧 Configuration

### Claude Desktop Integration

1. **Locate your configuration file:**
   - **macOS**: `~/Library/Application Support/Claude/claude_desktop_config.json`
   - **Windows**: `%APPDATA%\Claude\claude_desktop_config.json`

2. **Add the document converter server:**
```json
{
  "mcpServers": {
    "madcap-converter": {
      "command": "node",
      "args": ["/absolute/path/to/madcap-converter/build/index.js"],
      "env": {
        "NODE_ENV": "production"
      }
    }
  }
}
```

3. **Restart Claude Desktop** and verify the tools are available

### Other MCP Clients

The server uses standard MCP protocol and can be integrated with any compatible client:

```bash
# Direct usage via stdio
node build/index.js

# Via MCP client libraries
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
```

---

## 🖥️ Web Interface

The MadCap Converter is now a **comprehensive Next.js web application** that provides both standalone functionality and MCP server capabilities for AI workflow integration.

### Features
- **🎛️ Comprehensive Configuration**: Full access to all conversion options through an intuitive interface
- **🎨 Modern UI**: Built with Radix UI primitives and Tailwind CSS for a polished, professional experience
- **🚀 Real-time Processing**: Live conversion status updates with progress feedback
- **📱 Responsive Design**: Works seamlessly on desktop and mobile devices  
- **🌙 Theme Support**: Built-in dark/light mode switching with system preference detection
- **🔄 Dual Mode Operation**: Functions as both standalone web app and MCP server
- **📁 Advanced File Handling**: Drag-and-drop support, folder uploads, and File System Access API integration
- **💾 Smart Downloads**: Direct file writing (where supported) or ZIP download fallback
- **🧪 Comprehensive Testing**: Full test suite with unit, integration, and E2E tests

### Quick Start
```bash
# Install dependencies and fix security vulnerabilities
npm install
npm audit fix --force

# Start development server
npm run dev

# Or build for production
npm run build
npm start
```

Open [http://localhost:3000](http://localhost:3000) to access the web interface.

### Interface Capabilities
- **📄 Single File Conversion**: Convert individual files with drag-and-drop support
- **📁 Project Folder Conversion**: Batch process entire directories with full configuration options
- **⚙️ Advanced Options**: Preserve structure, rename files, variable extraction, and more
- **📂 Output Folder Selection**: Choose target directories using File System Access API (modern browsers)
- **🔍 Real-time Validation**: Input validation and error handling with user feedback
- **💾 Multiple Output Formats**: AsciiDoc and Writerside Markdown

### Testing Infrastructure
The application includes a comprehensive testing suite:
- **Unit Tests**: API routes and React components
- **Integration Tests**: End-to-end conversion workflows  
- **E2E Tests**: Full user workflows with Playwright
- **Coverage**: Jest-based test coverage reporting

---

## 📚 API Reference

### 🔨 Available Tools

The MCP server provides 12 tools for document conversion and project management:

#### `convert_document`
Convert content directly from string input.

**Parameters:**
| Parameter | Type | Required | Description |
|-----------|------|----------|-------------|
| `input` | string | ✅ | Input content (HTML string or base64 for Word docs) |
| `inputType` | enum | ✅ | Type: `html`, `word`, `madcap` |
| `format` | enum | ✅ | Output: `asciidoc`, `writerside-markdown` |
| `preserveFormatting` | boolean | ❌ | Preserve original formatting (default: true) |
| `extractImages` | boolean | ❌ | Extract and reference images (default: false) |
| `outputPath` | string | ❌ | Save to file (returns content only if omitted) |
| `variableOptions` | object | ❌ | Variable extraction settings (see Variable Options below) |
| `asciidocOptions` | object | ❌ | AsciiDoc-specific settings (see AsciiDoc Options below) |
| `glossaryOptions` | object | ❌ | Glossary processing settings (see Glossary Options below) |

#### `convert_file`
Convert documents from file system paths with advanced MadCap processing.

**Parameters:**
| Parameter | Type | Required | Description |
|-----------|------|----------|-------------|
| `inputPath` | string | ✅ | Path to source file |
| `outputPath` | string | ✅ | Path for converted output |
| `format` | enum | ✅ | Output: `asciidoc`, `writerside-markdown` |
| `preserveFormatting` | boolean | ❌ | Preserve original formatting (default: true) |
| `extractImages` | boolean | ❌ | Extract images to files (default: false) |
| `variableOptions` | object | ❌ | Variable extraction settings (see Variable Options below) |
| `asciidocOptions` | object | ❌ | AsciiDoc-specific settings (see AsciiDoc Options below) |
| `glossaryOptions` | object | ❌ | Glossary processing settings (see Glossary Options below) |

#### `convert_folder`
Batch convert entire folder structures with link rewriting and structure preservation.

**Parameters:**
| Parameter | Type | Required | Description |
|-----------|------|----------|-------------|
| `inputDir` | string | ✅ | Source directory path |
| `outputDir` | string | ✅ | Destination directory path |
| `format` | enum | ✅ | Output: `asciidoc`, `writerside-markdown` |
| `includePattern` | string | ❌ | File pattern to include (default: all supported) |
| `excludePattern` | string | ❌ | File pattern to exclude |
| `preserveStructure` | boolean | ❌ | Maintain folder hierarchy (default: true) |
| `extractImages` | boolean | ❌ | Extract images to files (default: false) |
| `rewriteLinks` | boolean | ❌ | Convert .htm links to output format (default: true) |
| `useTOCStructure` | boolean | ❌ | Use TOC hierarchy instead of file structure (default: false) |
| `generateMasterDoc` | boolean | ❌ | Generate master document from TOCs (default: false) |
| `variableOptions` | object | ❌ | Variable extraction settings (see Variable Options below) |
| `asciidocOptions` | object | ❌ | AsciiDoc-specific settings (see AsciiDoc Options below) |
| `glossaryOptions` | object | ❌ | Glossary processing settings (see Glossary Options below) |

#### `convert_to_writerside_project`
Complete MadCap Flare to JetBrains Writerside project conversion with full project structure generation.

**Parameters:**
| Parameter | Type | Required | Description |
|-----------|------|----------|-------------|
| `inputDir` | string | ✅ | Path to MadCap Flare project directory |
| `outputDir` | string | ✅ | Destination directory for Writerside project |
| `projectName` | string | ❌ | Project name (default: auto-detected from TOC) |
| `generateInstances` | boolean | ❌ | Auto-generate instances from MadCap conditions (default: true) |
| `instanceMapping` | object | ❌ | Custom condition-to-instance mapping |
| `createProject` | boolean | ❌ | Generate complete project structure (default: true) |
| `enableProcedureBlocks` | boolean | ❌ | Convert steps to procedure blocks (default: true) |
| `enableCollapsibleBlocks` | boolean | ❌ | Transform expandable content (default: true) |
| `enableTabs` | boolean | ❌ | Convert tabbed content to tab groups (default: true) |
| `enableSummaryCards` | boolean | ❌ | Create card layouts (default: true) |
| `enableSemanticMarkup` | boolean | ❌ | Use Writerside semantic elements (default: true) |
| `themeOptions` | object | ❌ | Theme customization (primaryColor, headerLogo, favicon) |
| `generateStarterContent` | boolean | ❌ | Generate example content (default: false) |

#### `analyze_folder`
Analyze folder structure and conversion readiness.

**Parameters:**
| Parameter | Type | Required | Description |
|-----------|------|----------|-------------|
| `inputDir` | string | ✅ | Directory to analyze |

#### `extract_toc`
Extract table of contents from MadCap .fltoc files and generate master documents.

**Parameters:**
| Parameter | Type | Required | Description |
|-----------|------|----------|-------------|
| `fltocPath` | string | ✅ | Path to .fltoc file |
| `contentBasePath` | string | ✅ | Base path for content files |
| `outputPath` | string | ✅ | Path for generated master document |
| `format` | enum | ✅ | Output: `asciidoc`, `writerside-markdown` |

#### `discover_tocs`
Discover and analyze all Table of Contents (TOC) files in a MadCap Flare project.

**Parameters:**
| Parameter | Type | Required | Description |
|-----------|------|----------|-------------|
| `projectPath` | string | ✅ | Path to MadCap Flare project directory |

#### `convert_with_toc_structure`
Convert MadCap Flare project using TOC-based folder structure for all output formats.

**Parameters:**
| Parameter | Type | Required | Description |
|-----------|------|----------|-------------|
| `projectPath` | string | ✅ | Path to MadCap Flare project directory |
| `outputDir` | string | ✅ | Destination directory path |
| `format` | enum | ✅ | Output: `asciidoc`, `writerside-markdown` |
| `generateMasterDoc` | boolean | ❌ | Generate master document from TOCs (default: true) |
| `copyImages` | boolean | ❌ | Copy referenced images (default: true) |
| `preserveFormatting` | boolean | ❌ | Preserve formatting (default: true) |
| `extractImages` | boolean | ❌ | Extract images from documents (default: true) |
| `variableOptions` | object | ❌ | Variable extraction settings (see Variable Options below) |
| `asciidocOptions` | object | ❌ | AsciiDoc-specific settings (see AsciiDoc Options below) |

#### `get_supported_formats`
Returns list of supported input and output formats.

**No parameters required.**

#### `validate_links`
Validate cross-references and links in converted documents.

**Parameters:**
| Parameter | Type | Required | Description |
|-----------|------|----------|-------------|
| `outputDir` | string | ✅ | Directory containing converted files to validate |
| `format` | enum | ✅ | Format of converted files: `asciidoc`, `writerside-markdown` |

#### `validate_input`
Validate input paths and content before conversion.

**Parameters:**
| Parameter | Type | Required | Description |
|-----------|------|----------|-------------|
| `inputPath` | string | ❌ | File path to validate |
| `inputContent` | string | ❌ | Content to validate (HTML/Word) |
| `inputType` | enum | ❌ | Type of content: `html`, `word`, `madcap` |

### 📝 Variable Options

When using `variableOptions` with `convert_document`, `convert_file`, or `convert_folder`, you can configure how MadCap variables are handled:

| Parameter | Type | Default | Description |
|-----------|------|---------|-------------|
| `extractVariables` | boolean | `false` | Extract variables to separate file instead of flattening to text |
| `variableMode` | enum | `'flatten'` | Mode: `'flatten'` (replace with text), `'include'` (extract with include), `'reference'` (keep references) |
| `variableFormat` | enum | `'adoc'` | Format: `'adoc'` (AsciiDoc attributes) or `'writerside'` (XML) |
| `variablesOutputPath` | string | auto-generated | Custom path for variables file |
| `preserveVariableStructure` | boolean | `false` | Group variables by namespace with section headers |
| `autoDiscoverFLVAR` | boolean | `true` | Automatically discover and load FLVAR files |
| `nameConvention` | enum | `'kebab-case'` | Variable name format: `'camelCase'`, `'snake_case'`, `'kebab-case'`, `'PascalCase'` |
| `variablePrefix` | string | `''` | Prefix to add to all variable names |
| `instanceName` | string | `'default'` | Writerside instance name for conditional variables |
| `includePatterns` | string[] | `[]` | Regex patterns to include specific variables |
| `excludePatterns` | string[] | `[]` | Regex patterns to exclude specific variables |
| `flvarFiles` | string[] | `[]` | Explicit list of FLVAR files to process |

**Example Configuration:**
```json
{
  "variableOptions": {
    "extractVariables": true,
    "variableMode": "include",
    "variableFormat": "adoc",
    "preserveVariableStructure": true,
    "nameConvention": "snake_case",
    "variablePrefix": "mc_",
    "includePatterns": ["^General\\.", "^Version\\."],
    "variablesOutputPath": "/path/to/custom-variables.adoc"
  }
}
```

**Output Behavior:**
- **Without extraction**: `<MadCap:variable name="General.ProductName">` → `"Uptempo"` (flattened text)
- **With extraction**: `<MadCap:variable name="General.ProductName">` → `{general_productname}` + separate variables file

**Generated Files:**
- **AsciiDoc format**: Creates `.adoc` file with `:variable: value` attributes + `include::variables.adoc[]` directive
- **Writerside format**: Creates `.xml` file with `<var name="..." value="..."/>` elements + `%variable%` references

### 📝 AsciiDoc Options

When converting to AsciiDoc format, you can configure AsciiDoc-specific behavior using `asciidocOptions`:

| Parameter | Type | Default | Description |
|-----------|------|---------|-------------|
| `useCollapsibleBlocks` | boolean | `false` | Convert MadCap dropdowns to AsciiDoc collapsible blocks instead of regular sections |
| `tilesAsTable` | boolean | `false` | Convert tile/card grids to AsciiDoc tables instead of sequential blocks |
| `generateAsBook` | boolean | `false` | Generate complete AsciiDoc book structure with master document |
| `bookTitle` | string | auto-detected | Custom book title (auto-detected from TOC if empty) |
| `bookAuthor` | string | optional | Book author name |
| `useLinkedTitleFromTOC` | boolean | `false` | Extract chapter titles from H1 headings when TOC uses LinkedTitle |
| `includeChapterBreaks` | boolean | `false` | Add chapter breaks between major sections |
| `includeTOCLevels` | number | `3` | Number of heading levels to include in TOC (1-6) |
| `useBookDoctype` | boolean | `true` | Set doctype to "book" for multi-chapter documents |
| `enableValidation` | boolean | `true` | Enable AsciiDoc syntax validation |
| `validationStrictness` | enum | `'normal'` | Validation level: `'strict'`, `'normal'`, `'lenient'` |
| `autoColumnWidths` | boolean | `false` | Automatically calculate table column widths |
| `preserveTableFormatting` | boolean | `true` | Preserve cell formatting (bold, italic, code) |
| `tableFrame` | enum | `'all'` | Table border style: `'all'`, `'topbot'`, `'sides'`, `'none'` |
| `tableGrid` | enum | `'all'` | Table grid lines: `'all'`, `'rows'`, `'cols'`, `'none'` |
| `enableSmartPathResolution` | boolean | `true` | Use intelligent path detection for images and includes |
| `validateImagePaths` | boolean | `true` | Verify image file existence during conversion |
| `customImagePaths` | string[] | `[]` | Additional directories to search for images |

**Example Configuration:**
```json
{
  "asciidocOptions": {
    "useCollapsibleBlocks": true,
    "generateAsBook": true,
    "bookTitle": "User Manual",
    "bookAuthor": "Company Name",
    "useLinkedTitleFromTOC": true,
    "includeChapterBreaks": true,
    "includeTOCLevels": 6,
    "enableValidation": true,
    "validationStrictness": "normal",
    "autoColumnWidths": true,
    "preserveTableFormatting": true,
    "enableSmartPathResolution": true,
    "validateImagePaths": true
  }
}
```

**Output Behavior:**
- **Without collapsible blocks**: `<MadCap:dropDown>` → `=== Section Title` (regular section)
- **With collapsible blocks**: `<MadCap:dropDown>` → `.Section Title\n[%collapsible]\n====\ncontent\n====` (interactive collapsible block)
- **With book generation**: Creates proper AsciiDoc book structure with chapter breaks, author, and TOC levels

**Generated Collapsible Blocks:**
```asciidoc
.Understanding Activity Roll-Up
[%collapsible]
====
Both activities and investments can exist within a multi-level hierarchy...
====

.How To Activate Display
[%collapsible]
=====
To activate the correct display of the spend data...
=====
```

**Key Features:**
- **Interactive Navigation**: Readers can expand/collapse sections for better readability
- **Reduced Document Length**: Long sections are collapsed by default
- **Smart Nesting**: Automatically adjusts delimiter levels (====, =====, ======) based on depth
- **Title Extraction**: Uses dropdown hotspot text as collapsible block title
- **Content Preservation**: All formatting, images, lists, and links maintained within blocks

### 📝 Glossary Options

When converting to AsciiDoc format with glossary support, you can configure glossary-specific behavior using `glossaryOptions`:

| Parameter | Type | Default | Description |
|-----------|------|---------|-------------|
| `includeGlossary` | boolean | `false` | Include glossary in conversion |
| `glossaryPath` | string | auto-detected | Path to specific glossary file (.flglo) |
| `glossaryFormat` | enum | `'separate'` | Format: `'inline'`, `'separate'`, `'book-appendix'` |
| `glossaryTitle` | string | `'Glossary'` | Title for glossary section |
| `generateAnchors` | boolean | `true` | Generate anchors for glossary terms |
| `includeIndex` | boolean | `true` | Include alphabetical index |
| `filterConditions` | string[] or boolean | `false` | Conditions to filter glossary terms or false to disable filtering |

**Example Configuration:**
```json
{
  "glossaryOptions": {
    "includeGlossary": true,
    "glossaryFormat": "separate",
    "glossaryTitle": "Technical Terms",
    "generateAnchors": true,
    "includeIndex": true,
    "filterConditions": ["General", "UserGuide"]
  }
}
```

**Output Behavior:**
- **Without glossary**: No glossary processing or output
- **With `'separate'` format**: Creates `glossary.adoc` file in output directory
- **With `'inline'` format**: Appends glossary to end of each converted document
- **With `'book-appendix'` format**: Adds glossary as appendix in AsciiDoc book generation

**Generated Glossary Example:**
```asciidoc
= Technical Terms

[glossary]
== A

API:: Application Programming Interface - A set of rules and protocols for building software applications.

== B

Budget:: The financial planning and allocation system within the application.
```

---

## 💡 Usage Examples

### Basic HTML Conversion

**Claude Desktop:**
```
Please convert this HTML to Markdown using Writerside format:
<h1>Getting Started</h1>
<p>This is a <strong>sample</strong> document with <em>formatting</em>.</p>
<ul>
  <li>Item one</li>
  <li>Item two</li>
</ul>

Format: writerside-markdown
```

### Writerside Markdown Converter Features

The Writerside markdown converter provides CommonMark 0.31.2 compliant output optimized for JetBrains Writerside:

- ✅ Full CommonMark specification compliance
- ✅ Writerside admonitions with `{style="note"}` syntax
- ✅ Smart inline/block image detection (≤32px = inline)
- ✅ Proper tight/loose list formatting
- ✅ Table generation with required headers
- ✅ Eliminates broken italics and formatting issues
- ✅ Proper HTML entity decoding
- ✅ Clean emphasis and strong formatting
- ✅ MadCap-specific element handling

### MadCap Flare Folder Conversion

**Claude Desktop:**
```
Convert the entire MadCap Flare Content folder to AsciiDoc format:
Input: /path/to/madcap/project/Content
Output: /path/to/output/directory
Format: asciidoc
```

This will:
- Convert all .htm files to .adoc
- Rewrite internal links (.htm → .adoc)
- Process MadCap variables, snippets, and cross-references
- Maintain folder structure
- Extract and copy images

### AsciiDoc Collapsible Blocks Conversion

**Claude Desktop:**
```
Convert MadCap dropdowns to collapsible blocks for better navigation:
Input: /path/to/madcap/file.htm
Output: /path/to/output.adoc
Format: asciidoc
AsciiDoc Options: useCollapsibleBlocks = true
```

**Advanced Configuration:**
```json
{
  "name": "convert_file",
  "arguments": {
    "inputPath": "/content/user-guide.htm",
    "outputPath": "/output/user-guide.adoc",
    "format": "asciidoc",
    "asciidocOptions": {
      "useCollapsibleBlocks": true
    },
    "variableOptions": {
      "extractVariables": true,
      "variableFormat": "adoc"
    }
  }
}
```

This creates interactive AsciiDoc with:
- Collapsible sections for MadCap dropdowns
- Extracted variables for dynamic content
- Proper nesting and delimiter levels
- Enhanced readability for long documents

### Word Document Processing

```json
{
  "name": "convert_file",
  "arguments": {
    "inputPath": "/documents/report.docx",
    "outputPath": "/output/report.md",
    "format": "markdown",
    "extractImages": true,
    "preserveFormatting": true
  }
}
```

### Variable Extraction Examples

**AsciiDoc Variable Extraction:**
```json
{
  "name": "convert_file",
  "arguments": {
    "inputPath": "/content/getting-started.htm",
    "outputPath": "/output/getting-started.adoc", 
    "format": "asciidoc",
    "variableOptions": {
      "extractVariables": true,
      "variableFormat": "adoc",
      "preserveVariableStructure": true
    }
  }
}
```

**Generated Output:**
```asciidoc
= Getting Started
:toc:
:icons: font

// Include variables file
include::variables.adoc[]

Welcome to {general_productname} version {version_number}!
```

**Variables File (getting-started-variables.adoc):**
```asciidoc
// Generated AsciiDoc variables from MadCap conversion

// General Variables
:general_productname: Uptempo
:general_companyname: Uptempo GmbH

// Version Variables  
:version_number: 2024.1
```

**Writerside Variable Extraction:**
```json
{
  "name": "convert_document",
  "arguments": {
    "input": "<h1>Product Guide</h1><p>Welcome to <MadCap:variable name=\"General.ProductName\">Uptempo</MadCap:variable>!</p>",
    "inputType": "html",
    "format": "markdown",
    "outputPath": "/output/guide.md",
    "variableOptions": {
      "extractVariables": true,
      "variableFormat": "writerside"
    }
  }
}
```

**Generated Markdown:**
```markdown
# Product Guide

Welcome to %General.ProductName%!
```

**Variables File (guide-variables.xml):**
```xml
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE vars SYSTEM "https://resources.jetbrains.com/writerside/1.0/vars.dtd">

<!-- Generated Writerside variables from MadCap conversion -->
<vars>
    <var name="General.ProductName" value="Uptempo"/>
</vars>
```

### TOC Extraction from MadCap

```json
{
  "name": "extract_toc",
  "arguments": {
    "fltocPath": "/path/to/project/TOCs/Main.fltoc",
    "contentBasePath": "/path/to/project/Content",
    "outputPath": "/path/to/output/master.adoc",
    "format": "asciidoc"
  }
}
```

### Enhanced AsciiDoc Book Generation

Convert MadCap Flare projects to professional AsciiDoc books with proper structure and linked title resolution:

**Claude Desktop:**
```
Convert my MadCap Flare project to an AsciiDoc book:
Project: /path/to/madcap/project
Output: /path/to/book/output
Format: asciidoc

Book Options:
- Title: "Uptempo Plan Manual"
- Author: "Uptempo"  
- Generate as book: true
- Use linked titles from TOC: true
- Include chapter breaks: true
- TOC levels: 6
```

**Advanced Book Configuration:**
```json
{
  "name": "convert_folder",
  "arguments": {
    "inputDir": "/path/to/madcap/project/",
    "outputDir": "/path/to/book/output",
    "format": "asciidoc",
    "useTOCStructure": true,
    "generateMasterDoc": true,
    "asciidocOptions": {
      "generateAsBook": true,
      "bookTitle": "Uptempo Plan Manual",
      "bookAuthor": "Uptempo",
      "useLinkedTitleFromTOC": true,
      "includeChapterBreaks": true,
      "includeTOCLevels": 6,
      "useBookDoctype": true
    }
  }
}
```

**Generated Book Structure:**
```asciidoc
= Uptempo Plan Manual
Uptempo
:doctype: book
:toc: left
:toclevels: 6
:sectnums:
:sectlinks:
:icons: font
:experimental:
:partnums:
:chapter-signifier: Chapter
:appendix-caption: Appendix

include::user/knowledge-base-home.adoc[]

[chapter]
== Getting Started

include::user/00-00-structure/index.adoc[]
include::user/00-00-structure/00-01-actihierarch.adoc[]

[chapter]
== Planning Activities

include::user/01-00-activities/index.adoc[]
include::user/01-00-activities/01-01-creatactivity.adoc[]

=== Advanced Features

include::user/01-00-activities/01-04-filtergroup/index.adoc[]
```

**Key Features:**
- **Professional book format** with proper AsciiDoc book doctype
- **Linked title resolution** extracts real H1 headings from MadCap `[%=System.LinkedTitle%]` entries
- **Chapter breaks** for major sections with proper book attributes
- **Hierarchical structure** with proper section nesting (==, ===, ====)
- **Correct file paths** using TOC-based output structure
- **Variables filtering** excludes variables.adoc files from book structure
- **Custom book metadata** with title, author, and table of contents settings

### TOC-Based Structure Conversion

**Claude Desktop:**
```
Convert my MadCap Flare project using TOC structure instead of file structure:
Project: /path/to/madcap/project
Output: /path/to/structured/output
Format: asciidoc

Use TOC hierarchy to organize folders - I have User Manual and Administration TOCs that should become separate sections.
```

**Advanced TOC-Based Configuration:**
```json
{
  "name": "convert_with_toc_structure", 
  "arguments": {
    "projectPath": "/path/to/madcap/project",
    "outputDir": "/path/to/structured/output",
    "format": "asciidoc",
    "generateMasterDoc": true,
    "copyImages": true,
    "variableOptions": {
      "extractVariables": true,
      "variableFormat": "adoc",
      "preserveVariableStructure": true
    }
  }
}
```

**What this does:**
- 🗂️ **Discovers all TOCs**: Finds User Manual, Administration, API Reference, etc.
- 📁 **Creates logical folders**: `/user-manual/`, `/administration/`, `/api-reference/`
- 🏗️ **Hierarchical organization**: Files placed by content hierarchy, not file location
- 📖 **Master document**: Unified entry point including all TOC sections
- 🔗 **Preserved relationships**: Cross-references work across the new structure

**Example Output Structure:**
```
/StructuredOutput/
├── master.adoc                     # Master document with all TOCs
├── user-manual/
│   ├── getting-started/
│   │   ├── installation.adoc
│   │   └── quick-start.adoc
│   └── advanced-features/
│       └── customization.adoc
├── administration/
│   ├── user-management/
│   │   ├── index.adoc              # Parent topic with children
│   │   ├── creating-users.adoc
│   │   └── permissions.adoc
│   └── system-settings/
│       └── configuration.adoc
└── variables.adoc                  # Extracted variables (if enabled)
```

**First discover TOCs in your project:**
```json
{
  "name": "discover_tocs",
  "arguments": {
    "projectPath": "/path/to/madcap/project"
  }
}
```

---

## 🎯 Advanced Features

### MadCap Flare Specialization

The converter provides sophisticated handling for MadCap Flare's unique elements with **unified preprocessing** ensuring consistent behavior across all output formats (Markdown, AsciiDoc):

#### Dynamic Variable Resolution
Automatically discovers and loads all `.flvar` files in the project, with intelligent fallback support:
```html
<!-- Input -->
<MadCap:variable name="Administration_ScreenCommands.admin.permission.admin_manage-user.name" />

<!-- Conversion Result -->
Manage Users (resolved from Administration_ScreenCommands.flvar)
```

**Features:**
- Auto-discovery of all `.flvar` files in Project/VariableSets
- Parallel loading for performance
- Fallback variables for common Administration screen commands
- Prefix stripping for Administration_ScreenCommands variables
- Graceful handling of missing variable files

#### Variable Extraction for Modern Documentation Systems
Convert MadCap variables to native documentation platform formats instead of flattening to plain text:

**AsciiDoc Integration:**
```html
<!-- Input -->
<p>Welcome to <MadCap:variable name="General.ProductName">Uptempo</MadCap:variable>!</p>

<!-- Traditional Output (flattened) -->
Welcome to Uptempo!

<!-- Variable Extraction Output -->
Welcome to {general_productname}!

<!-- Generated Variables File (variables.adoc) -->
:general_productname: Uptempo
```

**Writerside Integration:**
```html
<!-- Input -->
<p>Version <MadCap:variable name="Version.Number">2024.1</MadCap:variable></p>

<!-- Variable Extraction Output (Markdown) -->
Version %Version.Number%

<!-- Generated Variables File (variables.xml) -->
<var name="Version.Number" value="2024.1"/>
```

**Key Benefits:**
- **Native Platform Support**: Use AsciiDoc attributes or Writerside variables directly
- **Dynamic Content**: Variables can be updated without regenerating content
- **Modular Documentation**: Separate content from variable definitions
- **Build System Integration**: Variables can be overridden during build process
- **Namespace Preservation**: Optional grouping maintains variable organization

**Supported Formats:**
- **AsciiDoc**: `:variable: value` syntax with automatic `include::variables.adoc[]`
- **Writerside**: `<var name="..." value="..."/>` XML format with `%variable%` references

#### Cross-Reference Processing
Converts MadCap cross-references with proper extension mapping:
```html
<!-- Input -->
<MadCap:xref href="installation.htm">Installing the Software</MadCap:xref>

<!-- Markdown Result -->
[Installing the Software](installation.md)

<!-- AsciiDoc Result -->
link:installation.adoc[Installing the Software]
```

#### Snippet Integration
Loads and processes snippet content:
```html
<!-- Input -->
<MadCap:snippetBlock src="Snippets/CommonWarning.flsnp" />

<!-- Result -->
Content from snippet is loaded and processed inline
```

#### List Continuation Support
Properly handles MadCap's `madcap:continue="true"` attribute for sequential numbering:
```html
<!-- Input -->
<ol>
    <li>First item</li>
</ol>
<p>Some content between lists</p>
<ol madcap:continue="true">
    <li>Second item</li>
</ol>
<ol madcap:continue="true">
    <li>Third item</li>
</ol>

<!-- Result (all formats) -->
1. First item
(content)
2. Second item
3. Third item
```

**Cross-Format Consistency:**
- **Markdown**: Uses proper numbering with continuation
- **AsciiDoc**: Maintains sequential numbering across separated lists

#### DropDown Section Conversion
Converts MadCap dropDowns to proper sections with optional collapsible blocks:
```html
<!-- Input -->
<MadCap:dropDown>
    <MadCap:dropDownHead>
        <MadCap:dropDownHotspot>Advanced Settings</MadCap:dropDownHotspot>
    </MadCap:dropDownHead>
    <MadCap:dropDownBody>
        <p>Configuration details...</p>
    </MadCap:dropDownBody>
</MadCap:dropDown>

<!-- AsciiDoc Result (Regular Sections) -->
=== Advanced Settings

Configuration details...

<!-- AsciiDoc Result (Collapsible Blocks - when useCollapsibleBlocks: true) -->
.Advanced Settings
[%collapsible]
====
Configuration details...
====
```

**Collapsible Blocks Feature:**
- **Interactive Content**: Readers can expand/collapse sections as needed
- **Reduced Clutter**: Long documents become more navigable
- **AsciiDoc Native**: Uses standard AsciiDoc collapsible block syntax
- **Optional**: Disabled by default, enable via `asciidocOptions.useCollapsibleBlocks: true`
- **Smart Nesting**: Automatically adjusts delimiter levels (====, =====, etc.) based on depth

#### Microsoft Properties Cleanup
Automatically removes Microsoft Office metadata and contamination:
- Strips `<head>` sections completely
- Removes `<!--[if gte mso 9]><xml>` blocks
- Cleans namespace declarations
- Eliminates custom document properties

#### Smart Condition Filtering
Automatically excludes content based on MadCap conditions:
```html
<!-- Content with these conditions is automatically excluded -->
<p madcap:conditions="Status.Black">This content is excluded</p>
<div data-mc-conditions="deprecated">This content is excluded</div>
```

**Excluded Conditions:**
- **Color-based**: Black, Red, Gray, Grey
- **Status**: deprecated, obsolete, legacy, old, discontinued, retired
- **Development**: paused, halted, stopped, cancelled, abandoned
- **Visibility**: hidden, internal, private, draft
- **Print**: print-only, printonly

### File Handling and Filtering
The converter intelligently handles various file types and automatically filters out system files:

**Automatic Exclusions:**
- **macOS metadata files**: Files starting with `._` (e.g., `._General.flvar`, `._index.htm`)
- **macOS system files**: `.DS_Store` files
- **Files with excluded conditions**: Documents marked with deprecated, internal, or print-only conditions

**Why This Matters:**
- Prevents parsing errors from corrupt macOS metadata files
- Ensures clean conversions without system file artifacts
- Maintains cross-platform compatibility
- Reduces conversion errors and warnings

#### Style Conversion Mapping
| MadCap Class | Markdown | AsciiDoc |
|--------------|----------|----------|
| `mc-heading-1` | `# Title` | `= Title` |
| `mc-note` | `> **📝 NOTE:** Content` | `NOTE: Content` |
| `mc-warning` | `> **⚠️ WARNING:** Content` | `WARNING: Content` |
| `mc-procedure` | Numbered list | Numbered list |

### Comprehensive Writerside Project Conversion

The `convert_to_writerside_project` tool provides complete MadCap Flare to JetBrains Writerside project conversion with advanced features:

#### Project Structure Generation
- **Complete project setup**: Generates `writerside.cfg`, `buildprofiles.xml`, and directory structure
- **Multiple instances**: Auto-generates instances based on MadCap conditions (web, mobile, admin, etc.)
- **Tree files**: Converts MadCap TOC files to Writerside `.tree` format with hierarchical structure
- **Variable integration**: Converts FLVAR files to Writerside `v.list` format with instance-specific variables

#### Advanced Content Processing
- **Semantic markup**: Converts MadCap elements to Writerside semantic elements (`<procedure>`, `<note>`, `<tip>`)
- **Conditional content**: Maps MadCap conditions to Writerside instance filters and conditional markup
- **Snippet conversion**: Transforms MadCap snippets (.flsnp) to Writerside includes
- **Cross-reference handling**: Converts MadCap cross-references to standard Writerside links

#### Writerside-Specific Features
- **Procedure blocks**: Converts step-by-step content to `<procedure>` elements with proper numbering
- **Collapsible blocks**: Transforms expandable content to collapsible elements
- **Tab groups**: Converts tabbed content to Writerside tab syntax
- **Summary cards**: Transforms summary content to card layouts
- **Admonition blocks**: Converts notes, tips, warnings to Writerside blockquote format with `{style="note"}`

#### Example Usage
```bash
# Convert complete MadCap project to Writerside
convert_to_writerside_project \
  --inputDir "/path/to/madcap/project" \
  --outputDir "/path/to/writerside/project" \
  --projectName "My Documentation" \
  --generateInstances true
```

#### Generated Project Structure
```
writerside-project/
├── writerside.cfg              # Main configuration
├── v.list                      # Global variables
├── cfg/
│   └── buildprofiles.xml       # Build configuration
├── topics/                     # Converted content files
│   ├── overview.md
│   ├── getting-started.md
│   └── ...
├── images/                     # Copied image assets
├── snippets/                   # Converted snippet files
├── default.tree                # Main instance TOC
├── mobile.tree                 # Mobile instance TOC
└── admin.tree                  # Admin instance TOC
```

### Batch Processing Features

#### Link Rewriting
When `rewriteLinks: true`:
- Internal `.htm` links → `.md` or `.adoc`
- External links preserved
- Fragment identifiers maintained
- Relative paths resolved correctly

#### Structure Preservation
- Maintains folder hierarchy
- Copies related assets
- Preserves relative relationships
- Handles nested directories

#### Image Processing
```json
{
  "extractImages": true,
  "outputDir": "/output/images"
}
```

**Results in:**
- Images extracted to dedicated folder
- References updated in converted documents
- Base64 images converted to files
- Metadata includes image inventory

### AsciiDoc Quality Improvements

#### Syntax Validation & Formatting
- **Document Structure**: Ensures single document title with proper heading hierarchy
- **Block Elements**: Correct NOTE/WARNING/TIP syntax with proper spacing and line breaks
- **Table Formatting**: Valid AsciiDoc table syntax with proper column definitions
- **Link/Image Syntax**: Uses `xref:` for internal documents, `link:` for external URLs
- **Image Syntax**: Block images use `image::` (double colon) with proper blank line spacing, inline images use `image:` (single colon)
- **Alt Text Generation**: Automatically generates descriptive alt text from filenames when missing
- **Block Image Spacing**: Ensures proper blank lines before and after block images for AsciiDoc compliance

#### Content Enhancement
- **Smart Emphasis**: Intelligently converts UI elements and technical terms from `_italic_` to `*bold*` for better AsciiDoc formatting
- **Punctuation Cleanup**: Removes extra spaces before commas, periods, and other punctuation marks including apostrophe formatting fixes
- **List Formatting**: Ensures list items stay on single lines with proper spacing before lists and maintains cross-reference formatting
- **Paragraph Separation**: Proper line breaks between paragraphs, images, and block elements with special handling for MadCap dropdown content
- **Heading Levels**: Converts MadCap dropdowns to appropriate heading levels (h3 for subsections instead of h4)

#### MadCap-Specific Formatting
- **Variable References**: Maintains proper spacing around variable references with enhanced punctuation handling
- **Cross-References**: Uses `xref:` syntax for internal document links instead of generic `link:` for better AsciiDoc compliance
- **Dropdown Sections**: Converts MadCap dropdowns to proper AsciiDoc section hierarchy with correct paragraph spacing
- **Technical Terms**: Smart detection of UI elements (Activity Roll-Up, Budget, Settings, etc.) for consistent bold formatting
- **Image Processing**: Intelligent detection of block vs inline images with enhanced alt text generation and proper AsciiDoc spacing
- **Content Structure**: Preserves paragraph boundaries within complex MadCap dropdown structures with proper line break handling
- **Spacing Fixes**: Resolves paragraph trimming issues that removed essential line breaks around block images

## 📋 AsciiDoc Formatting Guide

The MadCap Converter follows strict AsciiDoc formatting standards to ensure high-quality, compliant output. Here's what gets automatically applied:

### Heading Structure
```asciidoc
= Document Title (Level 0)
:toc:
:icons: font
:experimental:

== Main Section (Level 1)
=== Subsection (Level 2)  
==== Sub-subsection (Level 3)
```

**Applied Rules:**
- MadCap dropdowns → Level 2 headings (`===`)
- Proper hierarchy maintained
- Document attributes added automatically

### Image Formatting
```asciidoc
// Block images (standalone)
Previous paragraph content.

image::../Images/screenshot.png[Screenshot Description]

Next paragraph content.

// Inline images (within text)
Click the image:icon.png[Save Icon] button to save.
```

**Applied Rules:**
- **Block images**: `image::` (double colon) with blank lines before/after
- **Inline images**: `image:` (single colon) within text
- **Alt text**: Auto-generated from filenames when missing
- **Spacing**: Proper blank line preservation

### Text Formatting
```asciidoc
// Bold for UI elements and technical terms
Click *Budget* in the navigation menu.
The *Activity Roll-Up* shows spending details.
Configure *Master Settings* for your project.

// Italic for emphasis (limited use)
This is _emphasized text_ for clarity.

// Cross-references
See xref:installation.adoc[Installation Guide] for details.
Visit link:https://example.com[External Website] for more info.
```

**Applied Rules:**
- **Smart emphasis**: UI terms automatically converted to bold
- **Technical terms**: Activity Roll-Up, Budget, Settings, etc. → bold
- **Cross-references**: `xref:` for internal docs, `link:` for external URLs
- **Punctuation**: Automatic cleanup of extra spaces

### List Formatting
```asciidoc
Previous paragraph content.

* First item with proper spacing
* Second item stays on single line
* Third item with xref:guide.adoc[cross-reference]

Next paragraph content.
```

**Applied Rules:**
- **Line breaks**: Blank line before lists
- **Single lines**: List items don't wrap unnecessarily
- **Cross-references**: Maintained within list items

### Admonition Blocks
```asciidoc
NOTE: Important information about the process.

WARNING: This action cannot be undone.

TIP: Use keyboard shortcuts to save time.
```

**Applied Rules:**
- **Standard syntax**: Uses AsciiDoc admonition format
- **Spacing**: Proper line breaks before/after
- **Content**: Clean text without label duplication

### Code and Technical Content
```asciidoc
Use the `configuration` parameter for setup.

[source]
----
code block content here
multiple lines preserved
----
```

**Applied Rules:**
- **Inline code**: Backticks for single terms
- **Code blocks**: Proper AsciiDoc source syntax
- **Preservation**: Original formatting maintained

### Variable References (When Extracted)
```asciidoc
// Include variables file
include::variables.adoc[]

Welcome to {product_name} version {version_number}!
```

**When variable extraction enabled:**
- **Include directive**: Added automatically
- **Variable format**: `{variable_name}` syntax
- **Separate file**: `variables.adoc` with definitions

---

## 🛠️ Development

### Project Architecture

```
madcap-converter/
├── src/
│   ├── flare2adoc/                     # the conversion pipeline
│   │   ├── preprocess.ts               # conditions, snippets, URLs, code blocks
│   │   ├── rules.ts                    # Flare rules shared by both writers
│   │   ├── converter.ts                # AsciiDoc writer
│   │   ├── writerside.ts               # Writerside Markdown writer
│   │   ├── index.ts                    # AsciiDoc project batch, books, glossary
│   │   ├── writerside-project.ts       # Writerside module (cfg, trees, v.list)
│   │   ├── project.ts, files.ts, util.ts, validate.ts
│   │   └── cli.ts                      # command line
│   └── core/
│       ├── services/
│       │   ├── document-service.ts     # single files (HTML, Word)
│       │   ├── batch-service.ts        # folders / Flare projects
│       │   ├── condition-analyzer.ts   # conditions of an upload
│       │   └── flvar-parser.ts         # used by /api/debug-flvar
│       └── types/index.ts
├── app/                                # Next.js app and API routes
├── components/                         # React UI (madcap-converter-web-ui-refactored.tsx)
├── hooks/, lib/, services/, stores/    # progress (SSE), upload helpers, state
├── tests/                              # Jest (api, components, flare2adoc, integration), e2e (Playwright)
├── CLAUDE.md                           # Claude Code guidance
└── README.md                           # This file
```

### Development Scripts

```bash
# Main application commands
npm run dev           # Start Next.js development server (port 3000)
npm run build         # Build Next.js application for production
npm start             # Start production Next.js server

# Testing commands
npm test              # Run complete test suite (Jest + Playwright)
npm run test:api      # Run API route tests only
npm run test:components # Run React component tests only
npm run test:e2e      # Run end-to-end tests with Playwright
npm run test:coverage # Generate test coverage report
npm run test:watch    # Run tests in watch mode

# Quality and maintenance
npm run lint          # ESLint code quality checks
npm audit fix --force # Fix security vulnerabilities
npm run clean         # Clean Next.js build artifacts

# Legacy MCP server commands (still available)
npm run build:server  # Build TypeScript MCP server to build/
npm run dev:server    # Build and run standalone MCP server
```

### Testing the Server

```bash
# Test tools list
echo '{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{}}' | node build/index.js

# Test conversion
echo '{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"convert_document","arguments":{"input":"<h1>Test</h1>","inputType":"html","format":"markdown"}}}' | node build/index.js

# Test with MCP inspector
npx @modelcontextprotocol/inspector node build/index.js
```

---

## 🔍 Troubleshooting

### Common Issues

#### Server Won't Start
```bash
# Check Node.js version
node --version  # Should be 18+

# Verify build
npm run build

# Check for missing dependencies
npm install
```

#### Claude Desktop Integration Issues
1. **Verify config path** - Use absolute paths in configuration
2. **Check permissions** - Ensure Claude can execute the script
3. **Restart Claude** - Configuration changes require restart
4. **Check logs** - Look for error messages in Claude's developer console

#### MadCap Conversion Issues
- **Variable resolution fails**: Check Project/VariableSets folder exists
- **Snippets not loading**: Verify snippet paths are relative to source file
- **Cross-references broken**: Ensure target files exist in output
- **Microsoft contamination**: Automatic cleanup should handle this

#### Conversion Errors
- **Word documents**: Ensure file is valid .docx/.doc format
- **Large files**: Consider breaking into smaller chunks
- **Special characters**: Check encoding (UTF-8 recommended)
- **Images**: Verify image paths and permissions for extraction

---

## 📖 Technical Specifications

### Dependencies

#### Core Dependencies
- **@modelcontextprotocol/sdk** (^1.12.1) - MCP protocol implementation
- **turndown** (^7.2.0) - HTML to Markdown conversion engine
- **mammoth** (^1.9.1) - Word document (.docx) processing
- **jsdom** (^26.1.0) - HTML parsing and DOM manipulation
- **zod** (^3.25.56) - Runtime schema validation

#### Development Dependencies
- **typescript** (^5.8.3) - TypeScript compiler
- **@types/node** (^22.15.30) - Node.js type definitions
- **@types/jsdom** (^21.1.7) - JSDOM type definitions
- **@types/turndown** (^5.0.5) - Turndown type definitions

### System Requirements
- **Node.js**: 18.0.0 or higher
- **Memory**: 512MB minimum (2GB+ for large documents)
- **Storage**: 100MB for installation + space for converted files
 - **Platform**: macOS and Linux only (Windows file paths currently untested/unsupported)

### Performance Benchmarks
| Document Type | Size | Conversion Time | Memory Usage | Notes |
|---------------|------|-----------------|--------------|-------|
| Simple HTML | 50KB | <100ms | ~30MB | Basic HTML conversion |
| Complex Word Doc | 5MB | ~2s | ~150MB | With image extraction |
| MadCap to Markdown | 20MB | ~8s | ~400MB | Full project processing |

---

## 🚀 Recent Improvements

### Performance & Reliability
- **macOS File Filtering**: Automatic exclusion of `._*` metadata files prevents parsing errors
- **Enhanced Variable Extraction**: Improved handling of malformed `.flvar` files with better error recovery
- **Test Coverage**: Added comprehensive AsciiDoc converter tests for image handling
- **Web UI Integration**: Full-featured Next.js interface now included in main project

### Quality Enhancements
- **AsciiDoc Formatting**: Improved spacing, image handling, and syntax compliance
- **Cross-Reference Processing**: Better handling of relative paths and fragment identifiers
- **List Continuation**: Proper support for `madcap:continue="true"` across all formats
- **Variable Resolution**: More robust fallback handling for missing variable files

### August 2025 Updates
- **Complete Web Application Transformation**: Converted from MCP-only server to full Next.js web application with modern UI
- **Comprehensive Testing Suite**: Added Jest-based unit tests, React Testing Library component tests, and Playwright E2E tests
- **Advanced File Handling**: Implemented File System Access API with ZIP fallback for browser-based file operations
- **Security Updates**: Updated Next.js to 14.2.30 and fixed all critical security vulnerabilities
- **Enhanced User Experience**: Added drag-and-drop support, real-time conversion status, and theme switching
- **API Route Architecture**: Created REST API endpoints replacing MCP-only functionality for web integration
- **Dual Mode Operation**: Maintains MCP server compatibility while adding standalone web application capabilities
- **Professional UI Components**: Built with Radix UI primitives and Tailwind CSS for modern, accessible interface
- **Output Folder Selection**: Advanced folder selection with browser File System API support
- **Comprehensive Error Handling**: Enhanced error reporting and user feedback throughout the application

## 🤝 Contributing

We welcome contributions! Please see our [Contributing Guidelines](CONTRIBUTING.md) for details.

### Quick Contribution Steps
1. Fork the repository
2. Create a feature branch: `git checkout -b feature/amazing-feature`
3. Make your changes and add tests
4. Commit with conventional commits: `git commit -m "feat: add amazing feature"`
5. Push and create a Pull Request

### Areas for Contribution
- **Additional input formats**: PDF, RTF, EPUB support
- **Enhanced MadCap features**: Advanced condition processing, topic templates
- **Performance optimizations**: Caching strategies, parallel processing
- **Variable resolution**: Support for additional MadCap variable types
- **Test coverage**: Unit tests, integration tests, end-to-end scenarios
- **Documentation**: Usage examples, troubleshooting guides

---

## 📄 License

This project is licensed under the ISC License - see the [LICENSE](LICENSE) file for details.

---

## 🙏 Acknowledgments

- **Model Context Protocol Team** - For the excellent MCP framework
- **Turndown Contributors** - For the robust HTML to Markdown conversion
- **Mammoth.js Team** - For Word document processing capabilities
- **Community Contributors** - For feedback and improvements

---

## 📞 Support

- **Issues**: [GitHub Issues](https://github.com/wombat-26/madcap-converter/issues)
- **Discussions**: [GitHub Discussions](https://github.com/wombat-26/madcap-converter/discussions)
- **Documentation**: [Wiki](https://github.com/wombat-26/madcap-converter/wiki)

---

*Built with ❤️ for the AI and documentation community*

/**
 * Word documents are turned into HTML in the browser (mammoth), so that only
 * text goes to the server: hosted functions take only a few MB per request,
 * and Word files with pictures are often larger. The pictures stay in the
 * browser (lib/upload-bundle.ts).
 *
 * A Word upload becomes a small Flare project: one topic per chapter
 * (the two highest heading levels), a TOC (Project/TOCs/<name>.fltoc) with the
 * chapter hierarchy, pictures in images/. The converter then writes topics plus
 * a book (AsciiDoc) or an instance tree (Writerside), as for a Flare project.
 */

export const WORD_RX = /\.docx$/i

const STYLE_MAP = [
  "p[style-name='Code'] => pre:separator('\\n')",
  "p[style-name='HTML Preformatted'] => pre:separator('\\n')",
  "p[style-name='Source Code'] => pre:separator('\\n')",
  "r[style-name='Code Char'] => code",
  "r[style-name='HTML Code'] => code",
  "p[style-name='Quote'] => blockquote:fresh",
  "p[style-name='Title'] => p.doc-title:fresh",
]

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

function escapeAttr(s: string): string {
  return escapeHtml(s).replace(/"/g, '&quot;')
}

function decodeEntities(s: string): string {
  return s
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&amp;/g, '&')
}

/** Text of an HTML fragment. */
function textOf(html: string): string {
  return decodeEntities(html.replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, '')).trim()
}

function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

function slugify(s: string): string {
  return (
    s
      .normalize('NFKD')
      .replace(/[̀-ͯ]/g, '')
      .replace(/ß/g, 'ss')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 60) || 'topic'
  )
}

// ---------------------------------------------------------------------------
// Code that Word only has as normal paragraphs (API documentation)

const HTTP_METHOD = /^(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\s+\S+$/
const PATH = /^\/[^\s/][^\s]*$/ // /UserDisable/{orderer}/{orderedFor}
const URL_WITH_PATH = /^https?:\/\/[^\s/]+\/[^\s]+$/
const COMMAND = /^(curl|wget|Invoke-RestMethod|Invoke-WebRequest)\s/i

/** Language of a paragraph that is code, '' for code without a language, null for text. */
function codeLanguage(text: string): string | null {
  const t = text.trim()
  if (!t || t.length > 20000) return null
  if (HTTP_METHOD.test(t)) return 'http'
  if (COMMAND.test(t)) return 'shell'
  if (PATH.test(t) || URL_WITH_PATH.test(t)) return ''
  // JSON or XML payload
  if (/^[{[][\s\S]*[}\]]$/.test(t) && /"\s*:/.test(t)) return 'json'
  if (/^<[\w?!][\s\S]*>$/.test(t) && /<\/?[\w:-]+[^>]*>/.test(t)) return 'xml'
  return null
}

/** JSON is shown indented when it is valid. */
function prettyJson(text: string): string {
  try {
    return JSON.stringify(JSON.parse(text), null, 2)
  } catch {
    return text
  }
}

/** Paragraphs that are API calls, URLs, paths or JSON/XML become <pre>. */
export function markCodeParagraphs(html: string): string {
  return html.replace(/<p(?:\s[^>]*)?>([\s\S]*?)<\/p>/g, (whole, inner: string) => {
    const text = textOf(inner)
    const lang = codeLanguage(text)
    if (lang === null) return whole
    const code = lang === 'json' ? prettyJson(text) : text
    return lang ? `<pre class="language-${lang}">${escapeHtml(code)}</pre>` : `<pre>${escapeHtml(code)}</pre>`
  })
}

/** The paragraph in Word's "Title" style is the document title (mapped to p.doc-title). */
function takeDocTitle(html: string): { title: string; html: string } {
  const m = html.match(/<p class="doc-title">([\s\S]*?)<\/p>/)
  if (!m) return { title: '', html }
  return { title: textOf(m[1]), html: html.replace(m[0], '') }
}

/**
 * Documents without heading styles (direct formatting only): a paragraph that is entirely bold
 * and starts with a chapter number ("1. Parties", "2.3 Fees") becomes a heading of that depth.
 * Only outside tables, and only when the document has no real headings.
 */
export function promoteNumberedHeadings(html: string): string {
  if (/<h[1-6][\s>]/.test(html)) return html
  let tables = 0
  return html.replace(/<(\/?)table\b|<p(?:\s[^>]*)?>\s*<strong>([\s\S]*?)<\/strong>\s*<\/p>/g, (whole, close, inner) => {
    if (inner === undefined) {
      tables += close ? -1 : 1
      return whole
    }
    if (tables > 0 || /<(?!\/?(a|span)\b)[^>]+>/.test(inner)) return whole
    const text = textOf(inner)
    const m = text.match(/^(\d+(?:\.\d+)*)\.?\s+\S/)
    if (!m || text.length > 120) return whole
    const level = Math.min(6, m[1].split('.').length)
    return `<h${level}>${inner}</h${level}>`
  })
}

/** Word's own table of contents (links to _Toc bookmarks): the TOC comes from the topics now. */
function removeWordToc(html: string): string {
  return html.replace(/<p(?:\s[^>]*)?>\s*<a href="#_Toc[^"]*">[\s\S]*?<\/a>\s*<\/p>/g, '')
}

// ---------------------------------------------------------------------------
// Template placeholders ({{ name }}, e.g. docxtpl, Jinja, Mustache) → Flare variables

/** Variable set that holds the placeholders: AsciiDoc {template_name}, Writerside %Template_name%. */
export const PLACEHOLDER_SET = 'Template'

const PLACEHOLDER = /\{\{\s*([A-Za-z_][A-Za-z0-9_]*)\s*\}\}/g

/**
 * Simple placeholders become <MadCap:variable>; loops, conditions and dotted names
 * ({% for %}, {{ item.name }}) stay text. Code blocks are left alone.
 */
export function placeholderVariables(html: string, names: Set<string>): string {
  return html
    .split(/(<pre\b[\s\S]*?<\/pre>|<[^>]+>)/)
    .map((part) => {
      if (part.startsWith('<')) return part
      return part.replace(PLACEHOLDER, (_, name: string) => {
        names.add(name)
        return `<MadCap:variable name="${PLACEHOLDER_SET}.${name}" />`
      })
    })
    .join('')
}

function flvar(names: Iterable<string>): string {
  const vars = [...names].sort().map((n) => {
    const value = escapeAttr(`{{${n}}}`)
    return `  <Variable Name="${n}" EvaluatedDefinition="${value}">${value}</Variable>`
  })
  return ['<?xml version="1.0" encoding="utf-8"?>', '<CatapultVariableSet>', ...vars, '</CatapultVariableSet>', ''].join('\n')
}

// ---------------------------------------------------------------------------
// Chapters → topics

export interface WordTopic {
  title: string
  /** 1 = chapter, 2 = section of the chapter before it */
  depth: number
  /** File name of the topic, e.g. "benutzer-anlegen.htm" */
  file: string
  html: string
  /** true when the chapter has only its heading (then only a TOC heading, no topic) */
  empty: boolean
  /** the text before the first chapter, titled with the document title */
  intro?: boolean
}

interface Heading {
  start: number
  end: number
  level: number
  inner: string
}

/** Headings outside tables. */
function topLevelHeadings(html: string): Heading[] {
  const out: Heading[] = []
  const rx = /<(\/?)table\b|<h([1-6])(?:\s[^>]*)?>([\s\S]*?)<\/h\2>/g
  let tables = 0
  let m: RegExpExecArray | null
  while ((m = rx.exec(html))) {
    if (m[2] === undefined) {
      tables += m[1] ? -1 : 1
      continue
    }
    if (tables === 0) out.push({ start: m.index, end: m.index + m[0].length, level: Number(m[2]), inner: m[3] })
  }
  return out
}

function shiftHeadings(html: string, by: number): string {
  if (!by) return html
  return html.replace(/<(\/?)h([1-6])(\s[^>]*)?>/g, (_, close, n, attrs = '') => {
    const level = Math.min(6, Math.max(1, Number(n) - by))
    return `<${close}h${level}${close ? '' : attrs}>`
  })
}

/** Splits the document at its two highest heading levels. */
export function splitIntoTopics(html: string, docTitle: string): WordTopic[] {
  const named = takeDocTitle(html)
  html = named.html
  let headings = topLevelHeadings(html)
  let title = named.title || docTitle
  let body = html

  // A single top heading is the document title; the chapters are one level below.
  if (headings.length) {
    const top = Math.min(...headings.map((h) => h.level))
    const tops = headings.filter((h) => h.level === top)
    if (tops.length === 1 && headings.some((h) => h.level > top) && !textOf(html.slice(0, tops[0].start))) {
      title = textOf(tops[0].inner) || docTitle
      body = html.slice(tops[0].end)
      headings = topLevelHeadings(body)
    }
  }

  const levels = [...new Set(headings.map((h) => h.level))].sort((a, b) => a - b).slice(0, 2)
  const splits = headings.filter((h) => levels.includes(h.level))
  const used = new Set<string>()
  const fileFor = (t: string) => {
    const base = slugify(t)
    let name = base
    for (let i = 2; used.has(name); i++) name = `${base}-${i}`
    used.add(name)
    return `${name}.htm`
  }

  const topics: WordTopic[] = []
  const intro = (splits.length ? body.slice(0, splits[0].start) : body).trim()
  if (textOf(intro) || /<img\b/.test(intro) || !splits.length) {
    topics.push({ title, depth: 1, file: fileFor(title), html: `<h1>${escapeHtml(title)}</h1>\n${intro}`, empty: false, intro: true })
  }
  splits.forEach((h, i) => {
    const content = body.slice(h.start, i + 1 < splits.length ? splits[i + 1].start : body.length)
    const depth = levels.indexOf(h.level) + 1
    const headingTitle = textOf(h.inner) || `Kapitel ${i + 1}`
    const rest = content.slice(h.end - h.start)
    topics.push({
      title: headingTitle,
      depth,
      file: fileFor(headingTitle),
      html: shiftHeadings(content, h.level - 1),
      empty: !textOf(rest) && !/<img\b/.test(rest),
    })
  })
  return relinkAnchors(topics)
}

/** Links to bookmarks (#_Toc…, #_Ref…) point to the topic that now holds the bookmark. */
function relinkAnchors(topics: WordTopic[]): WordTopic[] {
  const where = new Map<string, string>()
  for (const t of topics) {
    for (const m of t.html.matchAll(/\sid="([^"]+)"/g)) where.set(m[1], t.file)
  }
  return topics.map((t) => ({
    ...t,
    html: t.html.replace(/href="#([^"]+)"/g, (whole, id: string) => {
      const file = where.get(id)
      return file && file !== t.file ? `href="${file}#${id}"` : whole
    }),
  }))
}

function fltoc(topics: WordTopic[], contentDir: string): string {
  const lines = ['<?xml version="1.0" encoding="utf-8"?>', '<CatapultToc Version="1">']
  let open = false
  for (const t of topics) {
    const entry = t.empty
      ? `<TocEntry Title="${escapeAttr(t.title)}"`
      : `<TocEntry Title="${escapeAttr(t.title)}" Link="/Content/${contentDir}${encodeURI(t.file)}"`
    if (t.depth === 1 || !open) {
      if (open) lines.push('  </TocEntry>')
      lines.push(`  ${entry}>`)
      open = true
    } else lines.push(`    ${entry} />`)
  }
  if (open) lines.push('  </TocEntry>')
  lines.push('</CatapultToc>', '')
  return lines.join('\n')
}

// ---------------------------------------------------------------------------

interface WordHtml {
  html: string
  images: File[]
  warnings: string[]
}

async function wordToHtml(file: File, imagePrefix: string): Promise<WordHtml> {
  const mod: any = await import('mammoth')
  const mammoth = mod.default ?? mod
  const images: File[] = []
  let n = 0
  const arrayBuffer = await file.arrayBuffer()
  const result = await mammoth.convertToHtml(
    // the browser build reads arrayBuffer; buffer only for tests in Node
    typeof window === 'undefined' ? { buffer: (globalThis as any).Buffer.from(arrayBuffer) } : { arrayBuffer },
    {
      styleMap: STYLE_MAP,
      convertImage: mammoth.images.imgElement(async (image: any) => {
        const ext = String(image.contentType || 'image/png').split('/')[1].replace('jpeg', 'jpg').replace(/\+.*$/, '')
        const name = `${imagePrefix}-${++n}.${ext}`
        const bytes = base64ToBytes(await image.read('base64'))
        images.push(new File([bytes as BlobPart], name, { type: image.contentType || 'image/png' }))
        return { src: `images/${name}` }
      }),
    },
  )
  const html = markCodeParagraphs(promoteNumberedHeadings(removeWordToc(result.value)))
  return { html, images, warnings: (result.messages || []).map((m: any) => m.message) }
}

function page(title: string, body: string): string {
  return `<html><head><title>${escapeHtml(title)}</title></head><body>${body}</body></html>`
}

/**
 * One .docx → `<dir><name>.htm` plus `<dir>images/<name>-N.<ext>` (one topic, used inside a Flare upload).
 */
export async function wordToTopicFiles(file: File, dir = ''): Promise<{ files: File[]; paths: string[]; warnings: string[] }> {
  const base = file.name.replace(WORD_RX, '')
  const word = await wordToHtml(file, slugify(base))
  return {
    files: [new File([page(base, word.html.replace('<p class="doc-title">', '<p>'))], `${base}.htm`, { type: 'text/html' }), ...word.images],
    paths: [`${dir}${base}.htm`, ...word.images.map((f) => `${dir}images/${f.name}`)],
    warnings: word.warnings,
  }
}

/**
 * One .docx → topics per chapter in `<root>Content/<sub>`, pictures in `<root>Content/<sub>images/`,
 * TOC `<root>Project/TOCs/<name>.fltoc`.
 */
export async function wordToProjectFiles(
  file: File,
  root: string,
  sub = '',
  variables?: Set<string>,
): Promise<{ files: File[]; paths: string[]; warnings: string[]; topics: number }> {
  const base = file.name.replace(WORD_RX, '')
  const word = await wordToHtml(file, slugify(base))
  const fallbackTitle = base.replace(/_+/g, ' ').trim() || base
  const topics = splitIntoTopics(variables ? placeholderVariables(word.html, variables) : word.html, fallbackTitle)
  const files: File[] = []
  const paths: string[] = []
  for (const t of topics) {
    if (t.empty) continue
    files.push(new File([page(t.title, t.html)], t.file, { type: 'text/html' }))
    paths.push(`${root}Content/${sub}${t.file}`)
  }
  for (const img of word.images) {
    files.push(img)
    paths.push(`${root}Content/${sub}images/${img.name}`)
  }
  // the TOC (book / instance) is named after the document title, else after the file
  const docTitle = topics[0]?.intro ? topics[0].title : base
  const tocName = `${docTitle.replace(/[\\/:*?"<>|]+/g, '-').trim() || base}.fltoc`
  files.push(new File([fltoc(topics, sub)], tocName, { type: 'application/xml' }))
  paths.push(`${root}Project/TOCs/${tocName}`)
  return { files, paths, warnings: word.warnings, topics: topics.filter((t) => !t.empty).length }
}

/**
 * Replaces every .docx in an upload. An upload of Word files only becomes one small
 * Flare project with a TOC per document; Word files inside a Flare project stay one topic each.
 */
export async function expandWordFiles(files: File[], paths: string[]): Promise<{ files: File[]; paths: string[]; converted: number }> {
  const all = files.map((f, i) => ({ file: f, path: paths[i] || f.name }))
  const isWord = (p: string) => WORD_RX.test(p) && !/(^|\/)~\$/.test(p)
  const words = all.filter((x) => isWord(x.path))
  if (!words.length) return { files, paths, converted: 0 }

  if (words.length === all.length) {
    const outFiles: File[] = []
    const outPaths: string[] = []
    const subs = new Set<string>()
    const variables = new Set<string>()
    for (const w of words) {
      let sub = ''
      if (words.length > 1) {
        const base = slugify(w.file.name.replace(WORD_RX, ''))
        sub = base
        for (let i = 2; subs.has(sub); i++) sub = `${base}-${i}`
        subs.add(sub)
        sub += '/'
      }
      const res = await wordToProjectFiles(w.file, 'Word/', sub, variables)
      outFiles.push(...res.files)
      outPaths.push(...res.paths)
    }
    if (variables.size) {
      outFiles.push(new File([flvar(variables)], `${PLACEHOLDER_SET}.flvar`, { type: 'application/xml' }))
      outPaths.push(`Word/Project/VariableSets/${PLACEHOLDER_SET}.flvar`)
    }
    return { files: outFiles, paths: outPaths, converted: words.length }
  }

  const outFiles: File[] = []
  const outPaths: string[] = []
  for (const x of all) {
    if (!isWord(x.path)) {
      outFiles.push(x.file)
      outPaths.push(x.path)
      continue
    }
    const dir = x.path.includes('/') ? x.path.slice(0, x.path.lastIndexOf('/') + 1) : ''
    const res = await wordToTopicFiles(x.file, dir)
    outFiles.push(...res.files)
    outPaths.push(...res.paths)
  }
  return { files: outFiles, paths: outPaths, converted: words.length }
}

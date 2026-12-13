/**
 * Public API of the Flare → AsciiDoc pipeline.
 *
 *   convertProject(projectDir, outDir, options)   whole project (topics, resources, variables, books)
 *   convertTopicFile(file, options)               a single topic on disk (snippets/variables resolved
 *                                                 when it lives inside a Flare project)
 *   convertTopicHtml(html, options)               an uploaded topic without project context
 */
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'fs';
import { basename, dirname, extname, join, relative, resolve } from 'path';
import { FlareAsciiDocConverter, standardHeader, type ConvertEnv } from './converter';
import { anchorTexts, clearCache, conditionFilter, isTopicFile, loadDoc, loadHtml, type ConditionOptions, type LoadedDoc } from './preprocess';
import { conditionAttribute } from './conditions';
import { loadConditionTags, loadGlossary, loadImageClassSizes, loadProject, parseToc, selectTocs, tocTopicLinks, type FlareProject, type GlossaryEntry, type TocEntry } from './project';
import { attrNameFor, fsPath, isEl, nfc, relPosix, sanitizeId, slug, toPosix } from './util';
import { walkMedia, walkTopics } from './files';
import { loadTargets, optionsForTarget, selectTargets, targetFolders, targetToc, type FlareTarget } from './targets';

const INDEX_SECTION = ['ifdef::backend-pdf[]', '[index]', '== Index', 'endif::backend-pdf[]', ''];

export { FlareAsciiDocConverter } from './converter';

export interface GlossaryFileOptions {
  /** 'separate' → glossary.adoc (own document), 'book-appendix' → appendices/glossary.adoc ([appendix] section). */
  format?: 'separate' | 'book-appendix';
  title?: string;
}
export { loadProject, findProjectRoot } from './project';
export { loadTargets, parseTarget, selectTargets, type FlareTarget } from './targets';
export {
  convertProjectToWriterside,
  convertProjectTargetsToWriterside,
  type WritersideTargetRun,
  convertTopicFileToWriterside,
  convertTopicHtmlToWriterside,
  renderVList,
  type WritersideProjectOptions,
  type WritersideReport,
  type WritersideTopicResult,
} from './writerside-project';

export interface Flare2AdocOptions {
  /** Condition tags to exclude, e.g. ["Status.XX Deprecated"]. */
  excludeConditions?: string[];
  /** Condition tags to include (Flare rules, see conditions.ts). */
  includeConditions?: string[];
  /** Flare condition expression (a target's ConditionTagExpression), on top of the lists. */
  conditionExpression?: string;
  /** Tags defined in the project's tag sets; other tags are ignored (set from the project when converting one). */
  knownConditions?: string[];
  /** Write variable values into the text instead of {attribute} references. */
  inlineVariables?: boolean;
  /** Admonition icons from the Apple SF Symbols set (`:icon-set: apple`), which renders only on macOS. Default false. */
  appleIcons?: boolean;
  /** Name output files after the topic title (h1), e.g. "first-document.adoc" (default false). */
  renameFiles?: boolean;
  /** Keep dropdowns collapsible instead of turning their titles into headings (default false). */
  collapsible?: boolean;
  /** Create one master document per Flare TOC (default true). */
  books?: boolean;
  /** Build books only from these TOC files (absolute paths); default: all TOCs of the project. */
  tocs?: string[];
  /** Variable values that replace the project's ("Set.Name" → value), e.g. from a target. */
  variableOverrides?: Map<string, string>;
  /**
   * Keep conditions instead of resolving them: every topic is written once, conditional content is
   * wrapped in ifndef/endif, and each book includes the topics and sets the attributes of its
   * target. Without bookTargets there is one book per TOC with this run's conditions.
   */
  keepConditions?: boolean;
  /** With keepConditions: the books to write, e.g. one per Flare target. */
  bookTargets?: BookTarget[];
  /**
   * Write snippet blocks (MadCap:snippetBlock) as files in _snippets/ and include them with
   * include::…[] instead of repeating the content in every topic. Snippets that contain headings,
   * anchors, dropdowns or links to other topics, snippets used inside lists, tables or boxes and inline
   * snippets (snippetText) are still inserted in place.
   */
  snippetFiles?: boolean;
  /** Copy referenced images/videos/files into the output (default true). */
  copyResources?: boolean;
  /** Additionally copy every image/media file below the content root, used or not (default false). */
  copyAllMedia?: boolean;
  /** Top-level folders below the content root to skip (default: Resources, plus Output etc. when there is no Content folder). */
  skipFolders?: string[];
  /** Also write a glossary document built from the project's .flglo files. */
  glossaryFile?: GlossaryFileOptions;
  onProgress?: (done: number, total: number, file: string) => void;
}

export interface TopicReport {
  source: string;
  output: string;
  title: string;
  warnings: string[];
}

export interface ProjectReport {
  projectRoot: string;
  outDir: string;
  topics: TopicReport[];
  skipped: string[];
  books: string[];
  /** Path of the written glossary document (glossaryFile option). */
  glossary?: string;
  /** Source path → output path (both relative, posix) for every renamed topic (renameFiles). */
  renamed: Map<string, string>;
  resourcesCopied: number;
  missingResources: string[];
  warnings: string[];
}

// ---------------------------------------------------------------------------

function topicIdFor(project: FlareProject, abs: string): string {
  const rel = relPosix(project.contentRoot, abs).replace(/\.html?$/i, '');
  return 'topic-' + slug(rel.startsWith('..') ? basename(rel) : rel);
}


function variablesFile(vars: Map<string, string>): string {
  const lines = ['// Flare variables (generated)', ''];
  const seen = new Set<string>();
  for (const [name, value] of [...vars.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    const attr = attrNameFor(name);
    if (seen.has(attr)) continue;
    seen.add(attr);
    // "{EN}" or "{items}" in a value is text, not an attribute reference
    lines.push(`:${attr}: ${value.replace(/\r?\n/g, ' ').trim().replace(/\{(?=[\p{L}\p{N}_-]+\})/gu, '\\{')}`);
  }
  return lines.join('\n') + '\n';
}

// ---------------------------------------------------------------------------

/** A book written with kept conditions: its TOC, conditions and variable values. */
export interface BookTarget {
  name: string;
  toc: string;
  conditions: ConditionOptions;
  variables?: Map<string, string>;
}

export function convertProject(input: string, outDir: string, options: Flare2AdocOptions = {}): ProjectReport {
  clearCache();
  const project = loadProject(input);
  options = { ...options, knownConditions: options.knownConditions ?? loadConditionTags(project.root) };
  options.variableOverrides?.forEach((v, k) => project.variables.set(k, v));
  outDir = resolve(outDir);
  const skip = new Set(
    options.skipFolders ??
      (project.contentRoot === project.root
        ? ['Resources', 'Output', 'Project', 'Analyzer', 'FileSync', 'Temporary']
        : ['Resources']),
  );
  const inDir = nfc(resolve(input));
  const startDir = statSync(input).isDirectory() && inDir.startsWith(project.contentRoot) ? inDir : project.contentRoot;
  const files = walkTopics(fsPath(startDir), skip, fsPath(project.contentRoot)).map((f) =>
    nfc(f).replace(nfc(fsPath(project.contentRoot)), project.contentRoot),
  );
  const report: ProjectReport = {
    projectRoot: project.root,
    outDir,
    topics: [],
    skipped: [],
    books: [],
    renamed: new Map(),
    resourcesCopied: 0,
    missingResources: [],
    warnings: [],
  };
  // kept conditions: content that some book drops gets an attribute; books set the ones of their target
  const keep = !!options.keepConditions;
  const bookTargets: BookTarget[] = keep
    ? options.bookTargets ??
      selectTocs(project, options.tocs).map((toc) => ({
        name: basename(toc, extname(toc)),
        toc,
        conditions: { excludeConditions: options.excludeConditions, includeConditions: options.includeConditions, conditionExpression: options.conditionExpression },
      }))
    : [];
  const bookFilters = bookTargets.map((t) => conditionFilter({ ...t.conditions, knownConditions: options.knownConditions }));
  const combos = new Map<string, string>();
  const markCondition = (value: string | undefined): string | undefined => {
    if (!value?.trim() || !bookFilters.some((f) => f(value))) return undefined;
    const name = conditionAttribute(value);
    combos.set(name, value);
    return name;
  };
  const topicConditions = new Map<string, string | undefined>();
  const loadOpts = keep
    ? { knownConditions: options.knownConditions, markCondition, snippetFiles: options.snippetFiles, warn: (m: string) => report.warnings.push(m) }
    : { snippetFiles: options.snippetFiles, excludeConditions: options.excludeConditions, includeConditions: options.includeConditions, conditionExpression: options.conditionExpression, knownConditions: options.knownConditions,
    warn: (m: string) => report.warnings.push(m) };

  // pass 1: titles and anchors (anchor ids must be unique when topics are combined into a book)
  const titles = new Map<string, string>();
  const anchorTextOf = new Map<string, Map<string, string>>();
  const anchorsOf = new Map<string, string[]>();
  const anchorCount = new Map<string, number>();
  const active: string[] = [];
  for (const f of files) {
    let doc: LoadedDoc;
    try {
      doc = loadDoc(f, loadOpts);
    } catch (e) {
      report.warnings.push(`${f}: ${(e as Error).message}`);
      continue;
    }
    if (doc.excluded) {
      report.skipped.push(f);
      continue;
    }
    active.push(f);
    topicConditions.set(f, doc.topicConditions);
    titles.set(f, doc.title || basename(f, extname(f)));
    const texts = anchorTexts(doc);
    anchorTextOf.set(f, texts);
    const names = [...texts.keys()];
    anchorsOf.set(f, names);
    for (const n of names) anchorCount.set(n, (anchorCount.get(n) || 0) + 1);
  }
  const baseCount = new Map<string, number>();
  for (const f of active) {
    const b = slug(basename(f, extname(f)));
    baseCount.set(b, (baseCount.get(b) || 0) + 1);
  }
  const brokenSeen = new Set<string>();
  let current = '';
  const anchorFor = (topic: string, name: string) => {
    const known = anchorsOf.get(topic);
    if (known && !known.includes(name)) {
      const key = `${current}|${topic}#${name}`;
      if (!brokenSeen.has(key)) {
        brokenSeen.add(key);
        report.warnings.push(
          `${relPosix(project.root, current)}: link to anchor "${name}" that does not exist in ${relPosix(project.root, topic)} (broken in the Flare source)`,
        );
      }
    }
    if (!((anchorCount.get(name) || 0) > 1 && known?.includes(name))) return sanitizeId(name);
    // the same anchor name exists in several topics: prefix with the (unique) file name
    const short = slug(basename(topic, extname(topic)));
    const prefix = (baseCount.get(short) || 0) > 1 ? topicIdFor(project, topic).replace(/^topic-/, '') : short;
    return sanitizeId(`${prefix}-${name}`);
  };

  // output names: mirror the source, or (renameFiles) use the topic title
  const outRelOf = new Map<string, string>();
  const taken = new Set<string>();
  for (const f of active) {
    const srcRel = relPosix(project.contentRoot, f);
    let outRel = srcRel.replace(/\.html?$/i, '.adoc');
    if (options.renameFiles) {
      const base = slug(titles.get(f) || '') || slug(basename(f, extname(f))) || 'topic';
      const dir = srcRel.includes('/') ? srcRel.slice(0, srcRel.lastIndexOf('/') + 1) : '';
      let name = `${dir}${base}.adoc`;
      for (let n = 2; taken.has(name.toLowerCase()); n++) name = `${dir}${base}-${n}.adoc`;
      outRel = name;
      report.renamed.set(srcRel, outRel);
    }
    taken.add(outRel.toLowerCase());
    outRelOf.set(f, outRel);
  }

  // pass 2: convert
  const glossary = loadGlossary(project.root);
  const imageClassSizes = loadImageClassSizes(project.contentRoot);
  const resources = new Set<string>();
  let usesVars = false;
  const envFor = (f: string): ConvertEnv => ({
    docPath: f,
    contentRoot: project.contentRoot,
    outDocRel: outRelOf.get(f) ?? relPosix(project.contentRoot, f).replace(/\.html?$/i, '.adoc'),
    outRelFor: options.renameFiles ? (p) => outRelOf.get(p) : undefined,
    variables: project.variables,
    inlineVariables: options.inlineVariables,
    appleIcons: options.appleIcons,
    topicIdFor: (p) => topicIdFor(project, p),
    anchorFor,
    titleFor: (p) => titles.get(p),
    xrefTextFor: (p, a) => (a ? anchorTextOf.get(p)?.get(a) || undefined : titles.get(p)),
    fallbackTitle: titles.get(f),
    imageClassSizes,
    collapsible: options.collapsible,
    glossary,
    excludeConditions: options.excludeConditions,
    includeConditions: options.includeConditions,
    conditionExpression: options.conditionExpression, knownConditions: options.knownConditions,
    ...(keep ? { sharedTopic: true, conditionMark: markCondition } : {}),
    snippetRef,
  });
  // snippet files: converted when a topic first includes them
  const snippetOut = new Map<string, { rel: string; used: Set<string> }>();
  const snippetRef = options.snippetFiles
    ? (abs: string) => {
        const hit = snippetOut.get(abs);
        if (hit) return hit;
        let rel = relPosix(project.contentRoot, abs);
        if (rel.startsWith('..')) rel = basename(abs);
        rel = '_snippets/' + rel.replace(/\.[^./]+$/, '') + '.adoc';
        const entry = { rel, used: new Set<string>() };
        snippetOut.set(abs, entry);
        const prev = current;
        current = abs;
        const res = new FlareAsciiDocConverter({
          ...envFor(abs),
          docPath: abs,
          outDocRel: rel,
          snippetFile: true,
          snippetRef,
          fallbackTitle: basename(abs),
        }).convert(loadDoc(abs, loadOpts).body);
        current = prev;
        res.usedVariables.forEach((v) => entry.used.add(v));
        res.resources.forEach((r) => resources.add(r));
        const file = join(outDir, rel);
        mkdirSync(dirname(file), { recursive: true });
        writeFileSync(file, res.adoc, 'utf8');
        return entry;
      }
    : undefined;
  active.forEach((f, idx) => {
    options.onProgress?.(idx, active.length, f);
    current = f;
    const doc = loadDoc(f, loadOpts);
    const outRel = outRelOf.get(f)!;
    const res = new FlareAsciiDocConverter(envFor(f)).convert(doc.body);
    if (res.usedVariables.size) usesVars = true;
    res.resources.forEach((r) => resources.add(r));
    const outFile = join(outDir, outRel);
    mkdirSync(dirname(outFile), { recursive: true });
    writeFileSync(outFile, res.adoc, 'utf8');
    report.topics.push({ source: f, output: outFile, title: res.title, warnings: res.warnings });
  });

  if (usesVars || (options.books !== false && project.variables.size)) {
    writeFileSync(join(outDir, '_variables.adoc'), variablesFile(project.variables), 'utf8');
  }

  if (options.copyResources !== false) {
    for (const r of resources) {
      const rel = relative(project.contentRoot, r);
      if (rel.startsWith('..')) {
        report.missingResources.push(r + ' (outside Content folder)');
        continue;
      }
      const real = fsPath(r);
      if (!existsSync(real)) {
        report.missingResources.push(r);
        continue;
      }
      const dest = join(outDir, nfc(rel));
      mkdirSync(dirname(dest), { recursive: true });
      copyFileSync(real, dest);
      report.resourcesCopied++;
    }
  }

  if (options.copyResources !== false && options.copyAllMedia) {
    const copied = new Set([...resources].map((r) => nfc(relative(project.contentRoot, r))));
    for (const file of walkMedia(fsPath(project.contentRoot), skip, fsPath(project.contentRoot))) {
      const rel = nfc(relative(fsPath(project.contentRoot), file));
      if (copied.has(rel)) continue;
      const dest = join(outDir, rel);
      mkdirSync(dirname(dest), { recursive: true });
      copyFileSync(file, dest);
      report.resourcesCopied++;
    }
  }

  if (options.glossaryFile) {
    const rel = options.glossaryFile.format === 'book-appendix' ? 'appendices/glossary.adoc' : 'glossary.adoc';
    const adoc = renderGlossaryDocument(project, join(project.contentRoot, rel), rel, options.glossaryFile, options);
    if (adoc) {
      const file = join(outDir, rel);
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, adoc, 'utf8');
      report.glossary = file;
    }
  }

  if (keep && options.books !== false) {
    bookTargets.forEach((t, i) => {
      const book = buildSharedBook(t, project, titles, outRelOf, topicConditions, bookFilters[i], combos, outDir, usesVars, options.appleIcons);
      if (book) report.books.push(book);
      else report.warnings.push(`book "${t.name}": no topics in its TOC`);
    });
  } else if (options.books !== false) {
    for (const toc of selectTocs(project, options.tocs)) {
      const book = buildBook(toc, project, titles, outDir, usesVars, (f, inBook) => {
        current = f;
        const env: ConvertEnv = {
          ...envFor(f),
          book: true,
          inBook,
        };
        return new FlareAsciiDocConverter(env).convert(loadDoc(f, loadOpts).body).adoc;
      }, conditionFilter(options), snippetOut.size > 0, options.appleIcons);
      if (book) report.books.push(book);
    }
  }
  return report;
}

/**
 * One combined document per Flare TOC. Topics are converted again in book mode
 * (paths relative to the output root, internal cross references) and placed with
 * the level offset that matches their TOC depth.
 */
function buildBook(
  tocFile: string,
  project: FlareProject,
  titles: Map<string, string>,
  outDir: string,
  usesVars: boolean,
  convertForBook: (file: string, inBook: (p: string) => boolean) => string,
  dropped?: (conditions: string | undefined) => boolean,
  flareRoot = false,
  appleIcons = false,
): string | null {
  const name = basename(tocFile, extname(tocFile));
  const resolveTitle = (t: string | undefined) =>
    (t || '').replace(/\[%=([\w.]+)%\]/g, (_, v) => project.variables.get(v) ?? '').trim();

  // 1. flatten the TOC
  type Item = { kind: 'topic'; file: string; depth: number } | { kind: 'heading'; title: string; depth: number };
  const items: Item[] = [];
  const members = new Set<string>();
  const seenTocs = new Set<string>([tocFile]);
  const walk = (entries: TocEntry[], depth: number) => {
    for (const e of entries) {
      const link = e.link;
      if (link && extname(link).toLowerCase() === '.fltoc' && existsSync(link) && !seenTocs.has(link)) {
        seenTocs.add(link);
        walk(parseToc(link, project, dropped), depth);
        walk(e.children, depth + 1);
      } else if (link && isTopicFile(link) && titles.has(link) && !members.has(link)) {
        members.add(link);
        items.push({ kind: 'topic', file: link, depth });
        walk(e.children, depth + 1);
      } else {
        const title = /System\.LinkedTitle/.test(e.title || '') ? '' : resolveTitle(e.title);
        if (title && e.children.length) {
          items.push({ kind: 'heading', title, depth });
          walk(e.children, depth + 1);
        } else walk(e.children, depth);
      }
    }
  };
  walk(parseToc(tocFile, project, dropped), 1);
  if (!members.size) return null;

  // 2. write the book
  const lines: string[] = [`= ${name}`, ...standardHeader(appleIcons), ':doctype: book', ':toc: left', ':toclevels: 3', ':experimental:'];
  if (flareRoot) lines.push(':flare-root:'); // snippet files refer to images from the output root
  if (usesVars) lines.push('include::_variables.adoc[]');
  lines.push('');
  const inBook = (p: string) => members.has(p);
  for (const it of items) {
    if (it.kind === 'heading') {
      lines.push(':leveloffset: 0', '', `${'='.repeat(Math.min(it.depth + 1, 6))} ${it.title}`, '');
      continue;
    }
    lines.push(`:leveloffset: ${it.depth}`, '', convertForBook(it.file, inBook).trimEnd(), '');
  }
  lines.push(':leveloffset: 0', '');
  // index terms: Asciidoctor PDF builds the index (HTML has none, so only for PDF)
  if (lines.some((l) => l.includes('indexterm:['))) lines.push(...INDEX_SECTION);
  if (lines.some((l) => /latexmath(:\[|\])/.test(l))) lines.splice(lines.indexOf(':experimental:') + 1, 0, ':stem: latexmath');
  const file = join(outDir, `book-${slug(name)}.adoc`);
  writeFileSync(file, lines.join('\n'), 'utf8');
  return file;
}

// ---------------------------------------------------------------------------

export interface SingleResult {
  adoc: string;
  title: string;
  warnings: string[];
  resources: string[];
  /** Variables file content, when the topic uses variables (and they are not inlined). */
  variablesAdoc?: string;
}

/** Convert one topic file. Snippets and variables are resolved if it lives in a Flare project. */
export function convertTopicFile(file: string, options: Flare2AdocOptions = {}): SingleResult {
  const abs = resolve(file);
  const project = loadProject(abs);
  options = { ...options, knownConditions: options.knownConditions ?? loadConditionTags(project.root) };
  const warnings: string[] = [];
  const doc = loadDoc(abs, { excludeConditions: options.excludeConditions, includeConditions: options.includeConditions, conditionExpression: options.conditionExpression, knownConditions: options.knownConditions,
    warn: (m) => warnings.push(m) });
  return convertLoaded(doc, project, options, warnings, true);
}

/** Convert topic HTML without a project on disk (e.g. an upload). */
export function convertTopicHtml(
  html: string,
  options: Flare2AdocOptions & { fileName?: string; variables?: Map<string, string> } = {},
): SingleResult {
  const fake = resolve('/flare-upload', options.fileName || 'topic.htm');
  const warnings: string[] = [];
  const doc = loadHtml(html, fake, { excludeConditions: options.excludeConditions, includeConditions: options.includeConditions, conditionExpression: options.conditionExpression, knownConditions: options.knownConditions,
    warn: (m) => warnings.push(m) });
  const project: FlareProject = {
    root: dirname(fake),
    contentRoot: dirname(fake),
    variables: options.variables ?? new Map(),
    tocs: [],
    language: 'en-us',
  };
  return convertLoaded(doc, project, options, warnings, false);
}

function convertLoaded(
  doc: LoadedDoc,
  project: FlareProject,
  options: Flare2AdocOptions,
  warnings: string[],
  inProject: boolean,
): SingleResult {
  const cache = new Map<string, { title: string | null; anchors: Map<string, string> } | null>();
  const info = (p: string) => {
    if (p === doc.path) return { title: doc.title, anchors: anchorTexts(doc) };
    if (!inProject) return null;
    if (!cache.has(p)) {
      try {
        const d = loadDoc(p, { excludeConditions: options.excludeConditions, includeConditions: options.includeConditions, conditionExpression: options.conditionExpression, knownConditions: options.knownConditions });
        cache.set(p, { title: d.title, anchors: anchorTexts(d) });
      } catch {
        cache.set(p, null);
      }
    }
    return cache.get(p) ?? null;
  };
  const glossary: GlossaryEntry[] = inProject ? loadGlossary(project.root) : [];
  // Standalone output: paths relative to the topic itself.
  const env: ConvertEnv = {
    docPath: doc.path,
    contentRoot: dirname(doc.path),
    outDocRel: basename(doc.path).replace(/\.html?$/i, '.adoc'),
    variables: project.variables,
    inlineVariables: options.inlineVariables ?? !inProject,
    appleIcons: options.appleIcons,
    topicIdFor: (p) => 'topic-' + slug(basename(p, extname(p))),
    anchorFor: (_t, n) => sanitizeId(n),
    titleFor: (p) => info(p)?.title ?? undefined,
    xrefTextFor: (p, a) => {
      const i = info(p);
      return (a ? i?.anchors.get(a) : i?.title) || undefined;
    },
    fallbackTitle: doc.title ?? undefined,
    imageClassSizes: inProject ? loadImageClassSizes(project.contentRoot) : undefined,
    collapsible: options.collapsible,
    glossary,
    excludeConditions: options.excludeConditions,
    includeConditions: options.includeConditions,
    conditionExpression: options.conditionExpression, knownConditions: options.knownConditions,
  };
  const res = new FlareAsciiDocConverter(env).convert(doc.body);
  return {
    adoc: res.adoc,
    title: res.title,
    warnings: [...warnings, ...res.warnings],
    resources: [...res.resources].map((r) => toPosix(relative(dirname(doc.path), r))),
    variablesAdoc: res.usedVariables.size ? variablesFile(project.variables) : undefined,
  };
}

/**
 * A glossary document from the project's .flglo files, rendered like a
 * MadCap:glossaryProxy (alphabetical, letter headings, definitions converted).
 * `docPath`/`outDocRel`: where the document is placed, for relative links.
 */
export function renderGlossaryDocument(
  project: FlareProject,
  docPath: string,
  outDocRel: string,
  glossary: GlossaryFileOptions = {},
  conditions: { excludeConditions?: string[]; includeConditions?: string[]; conditionExpression?: string; knownConditions?: string[]; appleIcons?: boolean } = {},
): string | null {
  const { excludeConditions, includeConditions, conditionExpression, knownConditions } = conditions;
  const entries = loadGlossary(project.root);
  if (!entries.length) return null;
  const html = '<html><body><MadCap:glossaryProxy style="mc-glossary-headings: true;" /></body></html>';
  const doc = loadHtml(html, docPath, { excludeConditions, includeConditions, conditionExpression, knownConditions });
  const title = glossary.title || 'Glossary';
  const res = new FlareAsciiDocConverter({
    docPath,
    contentRoot: project.contentRoot,
    outDocRel,
    variables: project.variables,
    inlineVariables: true,
    appleIcons: conditions.appleIcons,
    topicIdFor: (p) => topicIdFor(project, p),
    anchorFor: (_t, n) => sanitizeId(n),
    fallbackTitle: title,
    glossary: entries,
    excludeConditions,
    includeConditions,
    conditionExpression,
    knownConditions,
  }).convert(doc.body);
  if (!res.adoc.includes('::')) return null;
  // as a book appendix the glossary is a level-1 section of the including book
  return glossary.format === 'book-appendix' ? res.adoc.replace(/^= (.*)$/m, '[appendix]\n== $1') : res.adoc;
}

/**
 * Book for kept conditions: includes the shared topic files and sets the attributes of the
 * conditions its target drops (plus its variable values), so `ifndef::…[]` in the topics hides
 * exactly what Flare leaves out of that target.
 */
function buildSharedBook(
  target: BookTarget,
  project: FlareProject,
  titles: Map<string, string>,
  outRelOf: Map<string, string>,
  topicConditions: Map<string, string | undefined>,
  dropped: (conditions: string | undefined) => boolean,
  combos: Map<string, string>,
  outDir: string,
  usesVars: boolean,
  appleIcons = false,
): string | null {
  const resolveTitle = (t: string | undefined) =>
    (t || '').replace(/\[%=([\w.]+)%\]/g, (_, v) => target.variables?.get(v) ?? project.variables.get(v) ?? '').trim();
  type Item = { kind: 'topic'; file: string; depth: number } | { kind: 'heading'; title: string; depth: number };
  const items: Item[] = [];
  const members = new Set<string>();
  const seenTocs = new Set<string>([target.toc]);
  const walk = (entries: TocEntry[], depth: number) => {
    for (const e of entries) {
      const link = e.link;
      if (link && extname(link).toLowerCase() === '.fltoc' && existsSync(link) && !seenTocs.has(link)) {
        seenTocs.add(link);
        walk(parseToc(link, project, dropped), depth);
        walk(e.children, depth + 1);
      } else if (link && isTopicFile(link) && titles.has(link) && !members.has(link) && !dropped(topicConditions.get(link))) {
        members.add(link);
        items.push({ kind: 'topic', file: link, depth });
        walk(e.children, depth + 1);
      } else {
        const title = /System\.LinkedTitle/.test(e.title || '') ? '' : resolveTitle(e.title);
        if (title && e.children.length) {
          items.push({ kind: 'heading', title, depth });
          walk(e.children, depth + 1);
        } else walk(e.children, depth);
      }
    }
  };
  walk(parseToc(target.toc, project, dropped), 1);
  if (!members.size) return null;

  const lines: string[] = [`= ${target.name}`, ...standardHeader(appleIcons), ':doctype: book', ':toc: left', ':toclevels: 3', ':experimental:'];
  lines.push('// the topics are included: paths start here, variables come from this book', ':flare-book:', ':flare-root:');
  if (usesVars) lines.push('include::_variables.adoc[]');
  if (target.variables?.size) {
    lines.push('// variable values of this target');
    for (const line of variablesFile(target.variables).split('\n').slice(2)) if (line) lines.push(line);
  }
  const drops = [...combos.entries()].filter(([, value]) => dropped(value)).map(([name]) => name).sort();
  if (drops.length) {
    lines.push('// conditional content this target leaves out (ifndef::…[] in the topics)');
    for (const name of drops) lines.push(`:${name}: ${combos.get(name)!.replace(/\s+/g, ' ').trim()}`);
  }
  lines.push('');
  for (const it of items) {
    if (it.kind === 'heading') {
      lines.push(`${'='.repeat(Math.min(it.depth + 1, 6))} ${it.title}`, '');
      continue;
    }
    lines.push(`include::${outRelOf.get(it.file)}[leveloffset=+${it.depth}]`, '');
  }
  const hasIndex = items.some((it) => {
    if (it.kind === 'heading') return false;
    const rel = outRelOf.get(it.file);
    return !!rel && existsSync(join(outDir, rel)) && readFileSync(join(outDir, rel), 'utf8').includes('indexterm:[');
  });
  if (hasIndex) lines.push(...INDEX_SECTION);
  const file = join(outDir, `book-${slug(target.name)}.adoc`);
  writeFileSync(file, lines.join('\n'), 'utf8');
  return file;
}

// ---------------------------------------------------------------------------
// Targets

export interface TargetRun {
  target: FlareTarget;
  /** Folder of this target's output (below the output folder). */
  outDir: string;
  report?: ProjectReport;
  /** Kept conditions: this target's book (all targets share one report and folder). */
  book?: string;
  /** Why nothing was written for this target. */
  skippedReason?: string;
}

export interface TargetsReport {
  projectRoot: string;
  targets: TargetRun[];
  warnings: string[];
}

/**
 * One conversion per Flare target: its condition expression, master TOC and variable overrides
 * apply, the result lands in `<out>/<target>/` with the target's TOC as the only book.
 * `options.targetNames` limits the run to some targets (default: all).
 */
export function convertProjectTargets(
  input: string,
  outDir: string,
  options: Flare2AdocOptions & { targetNames?: string[] } = {},
): TargetsReport {
  const project = loadProject(input);
  const all = loadTargets(project);
  const chosen = selectTargets(all, options.targetNames);
  const report: TargetsReport = { projectRoot: project.root, targets: [], warnings: [] };
  if (!all.length) report.warnings.push('The project has no targets (Project/Targets/*.fltar).');
  if (options.targetNames?.length && chosen.length < options.targetNames.length) {
    report.warnings.push(`Not all requested targets exist; available: ${all.map((t) => t.name).join(', ') || '(none)'}`);
  }
  if (options.keepConditions) return convertTargetsKeepingConditions(input, outDir, options, project, chosen, report);
  const folders = targetFolders(chosen);
  for (const target of chosen) {
    report.warnings.push(...target.warnings);
    const run: TargetRun = { target, outDir: join(resolve(outDir), folders.get(target)!) };
    report.targets.push(run);
    const { toc, note } = targetToc(target, project);
    if (note) report.warnings.push(note);
    if (!toc) {
      run.skippedReason = 'no TOC';
      continue;
    }
    const opts = optionsForTarget(target, { ...options, books: true, knownConditions: options.knownConditions ?? loadConditionTags(project.root) }, toc);
    const dropped = conditionFilter(opts);
    if (!tocTopicLinks(toc, project, dropped).length) {
      run.skippedReason = 'master TOC has no topics';
      continue;
    }
    run.report = convertProject(input, run.outDir, opts);
  }
  return report;
}

/**
 * Kept conditions: one conversion, topics written once with ifndef/endif, one book per target
 * (`book-<target>.adoc`) that includes them and sets the target's attributes and variables.
 */
function convertTargetsKeepingConditions(
  input: string,
  outDir: string,
  options: Flare2AdocOptions,
  project: FlareProject,
  chosen: FlareTarget[],
  report: TargetsReport,
): TargetsReport {
  const knownConditions = options.knownConditions ?? loadConditionTags(project.root);
  const out = resolve(outDir);
  const books: BookTarget[] = [];
  const runOf = new Map<string, TargetRun>();
  for (const target of chosen) {
    report.warnings.push(...target.warnings);
    const run: TargetRun = { target, outDir: out };
    report.targets.push(run);
    const { toc, note } = targetToc(target, project);
    if (note) report.warnings.push(note);
    if (!toc) {
      run.skippedReason = 'no TOC';
      continue;
    }
    const opts = optionsForTarget(target, { ...options, knownConditions }, toc);
    const conditions: ConditionOptions = {
      excludeConditions: opts.excludeConditions,
      includeConditions: opts.includeConditions,
      conditionExpression: opts.conditionExpression,
    };
    if (!tocTopicLinks(toc, project, conditionFilter({ ...conditions, knownConditions })).length) {
      run.skippedReason = 'master TOC has no topics';
      continue;
    }
    books.push({ name: target.name, toc, conditions, variables: target.variables });
    runOf.set(target.name, run);
  }
  if (!books.length) return report;
  const shared = convertProject(input, out, {
    ...options,
    knownConditions,
    keepConditions: true,
    bookTargets: books,
    books: true,
    excludeConditions: undefined,
    includeConditions: undefined,
    conditionExpression: undefined,
    variableOverrides: undefined,
  });
  for (const b of books) {
    const run = runOf.get(b.name)!;
    run.report = shared;
    run.book = shared.books.find((f) => basename(f) === `book-${slug(b.name)}.adoc`);
    if (!run.book) run.skippedReason = 'no topics in its TOC';
  }
  return report;
}


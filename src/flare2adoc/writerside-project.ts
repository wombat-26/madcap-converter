/**
 * Flare project → Writerside help module:
 *
 *   writerside.cfg        topics/images directories, v.list, one instance per Flare TOC
 *   <id>.tree             instance table of contents (from the Flare .fltoc)
 *   v.list                Flare variables as Writerside variables
 *   topics/*.md           one Markdown topic per Flare topic (file names from the titles)
 *   images/*              images and videos, flat, with safe file names
 */
import { copyFileSync, existsSync, mkdirSync, statSync, writeFileSync } from 'fs';
import { basename, dirname, extname, join, resolve } from 'path';
import { walkMedia, walkTopics } from './files';
import { anchorTexts, clearCache, conditionFilter, isTopicFile, loadDoc, loadHtml, type ConditionOptions, type LoadedDoc } from './preprocess';
import { conditionAttribute } from './conditions';
import type { BookTarget } from './index';
import { loadConditionTags, loadGlossary, loadImageClassSizes, loadProject, parseToc, selectTocs, tocTopicLinks, type FlareProject, type TocEntry } from './project';
import { fsPath, nfc, relPosix, slug, writersideId } from './util';
import { loadTargets, optionsForTarget, selectTargets, targetFolders, targetToc, type FlareTarget } from './targets';
import { FlareWritersideConverter, type WritersideEnv } from './writerside';

export interface WritersideProjectOptions {
  excludeConditions?: string[];
  /** Condition tags to include (Flare rules, see conditions.ts). */
  includeConditions?: string[];
  /** Flare condition expression (a target's ConditionTagExpression), on top of the lists. */
  conditionExpression?: string;
  /** Tags defined in the project's tag sets; other tags are ignored (set from the project when converting one). */
  knownConditions?: string[];
  /** Dropdowns as collapsible chapters (default true). */
  collapsible?: boolean;
  /** One instance (.tree) per Flare TOC (default true). */
  instances?: boolean;
  /** Instances only from these TOC files (absolute paths); default: all TOCs. */
  tocs?: string[];
  /** Variable values that replace the project's ("Set.Name" → value), e.g. from a target. */
  variableOverrides?: Map<string, string>;
  /**
   * Keep conditions as instance filters: every topic is written once, content that an instance leaves
   * out gets `<if instance="!…">` (or `instance="!…"` on list items and table rows), and each
   * instance lists only its topics. Without bookTargets there is one instance per TOC.
   */
  keepConditions?: boolean;
  /** With keepConditions: the instances to write, e.g. one per Flare target. */
  bookTargets?: BookTarget[];
  /**
   * Write snippet blocks (MadCap:snippetBlock) as <snippet> in their own topic files and include them
   * with <include from=… element-id=…/> (see Flare2AdocOptions.snippetFiles for what stays in place).
   */
  snippetFiles?: boolean;
  /** Copy referenced images/videos (default true). */
  copyResources?: boolean;
  /** Also copy every image/media file of the project, used or not (default false). */
  copyAllMedia?: boolean;
  skipFolders?: string[];
  onProgress?: (done: number, total: number, file: string) => void;
}

export interface WritersideReport {
  projectRoot: string;
  outDir: string;
  topics: { source: string; output: string; title: string; warnings: string[] }[];
  skipped: string[];
  instances: string[];
  /** Source topic (absolute) → topic file name. */
  topicFiles: Map<string, string>;
  mediaCopied: number;
  missingMedia: string[];
  warnings: string[];
}

const xml = (v: string) => v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** Writerside variable names: letters, digits, underscores. */
export function writersideVarNames(variables: Map<string, string>): Map<string, string> {
  const sets = new Set([...variables.keys()].map((k) => k.split('.')[0]));
  const out = new Map<string, string>();
  const taken = new Set<string>();
  for (const k of variables.keys()) {
    const [set, ...rest] = k.split('.');
    let name = (sets.size > 1 ? `${set}_${rest.join('.')}` : rest.join('.')).replace(/[^A-Za-z0-9_]+/g, '_').replace(/^_+|_+$/g, '');
    if (!/^[A-Za-z_]/.test(name)) name = 'v_' + name;
    let n = name;
    for (let i = 2; taken.has(n.toLowerCase()); i++) n = `${name}_${i}`;
    taken.add(n.toLowerCase());
    out.set(k, n);
  }
  return out;
}

/** v.list document (all variables, or only those in `only`, by Flare name). */
export function renderVList(
  variables: Map<string, string>,
  varNames: Map<string, string>,
  only?: Set<string>,
  /** instance id → values that differ in that instance */
  perInstance?: Map<string, Map<string, string>>,
): string {
  const vars = [...variables.entries()].filter(([k]) => !only || only.has(k)).sort(([a], [b]) => a.localeCompare(b));
  const line = (k: string, v: string, instance?: string) =>
    `    <var name="${xml(varNames.get(k) ?? k)}" value="${xml(v.replace(/\r?\n/g, ' ').trim())}"${instance ? ` instance="${xml(instance)}"` : ''}/>`;
  const extra: string[] = [];
  for (const [id, values] of perInstance ?? []) {
    for (const [k, v] of [...values.entries()].sort(([a], [b]) => a.localeCompare(b)))
      if (variables.get(k) !== v && (!only || only.has(k))) extra.push(line(k, v, id));
  }
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!DOCTYPE vars SYSTEM "https://resources.jetbrains.com/writerside/1.0/vars.dtd">',
    '<vars>',
    ...vars.map(([k, v]) => line(k, v)),
    ...extra,
    '</vars>',
    '',
  ].join('\n');
}

export function convertProjectToWriterside(input: string, outDir: string, options: WritersideProjectOptions = {}): WritersideReport {
  clearCache();
  const project = loadProject(input);
  options = { ...options, knownConditions: options.knownConditions ?? loadConditionTags(project.root) };
  options.variableOverrides?.forEach((v, k) => project.variables.set(k, v));
  outDir = resolve(outDir);
  const skip = new Set(
    options.skipFolders ??
      (project.contentRoot === project.root ? ['Resources', 'Output', 'Project', 'Analyzer', 'FileSync', 'Temporary'] : ['Resources']),
  );
  const inDir = nfc(resolve(input));
  const startDir = statSync(input).isDirectory() && inDir.startsWith(project.contentRoot) ? inDir : project.contentRoot;
  const files = walkTopics(fsPath(startDir), skip, fsPath(project.contentRoot)).map((f) =>
    nfc(f).replace(nfc(fsPath(project.contentRoot)), project.contentRoot),
  );
  const report: WritersideReport = {
    projectRoot: project.root,
    outDir,
    topics: [],
    skipped: [],
    instances: [],
    topicFiles: new Map(),
    mediaCopied: 0,
    missingMedia: [],
    warnings: [],
  };
  // instance ids (also needed up front for kept conditions)
  const instanceIds = new Set<string>();
  const instanceId = (name: string) => {
    const words = name.split(/[^A-Za-z0-9]+/).filter(Boolean);
    let id = (words.length > 1 ? words.map((w) => w[0]).join('') : slug(name).replace(/-/g, '')).toLowerCase() || 'help';
    if (id.length < 2) id = slug(name).replace(/-/g, '') || 'help';
    let n = id;
    for (let i = 2; instanceIds.has(n); i++) n = `${id}${i}`;
    instanceIds.add(n);
    return n;
  };

  // kept conditions: content that some instance drops is marked; the filter names those instances
  const keep = !!options.keepConditions && options.instances !== false;
  const bookTargets: BookTarget[] = keep
    ? options.bookTargets ??
      selectTocs(project, options.tocs).map((toc) => ({
        name: basename(toc, extname(toc)),
        toc,
        conditions: { excludeConditions: options.excludeConditions, includeConditions: options.includeConditions, conditionExpression: options.conditionExpression },
      }))
    : [];
  const targetIds = bookTargets.map((t) => instanceId(t.name));
  const targetFilters = bookTargets.map((t) => conditionFilter({ ...t.conditions, knownConditions: options.knownConditions }));
  const combos = new Map<string, string>();
  const markCondition = (value: string | undefined): string | undefined => {
    if (!value?.trim() || !targetFilters.some((f) => f(value))) return undefined;
    const name = conditionAttribute(value);
    combos.set(name, value);
    return name;
  };
  /** instance="…" for content with this mark: the instances that leave it out, negated. */
  const instanceFilter = (name: string): string | undefined => {
    const value = combos.get(name);
    const ids = targetIds.filter((_, i) => targetFilters[i](value));
    return ids.length ? '!' + ids.join(',') : undefined;
  };
  const topicConditions = new Map<string, string | undefined>();
  const loadOpts = keep
    ? { knownConditions: options.knownConditions, markCondition, snippetFiles: options.snippetFiles, warn: (m: string) => report.warnings.push(m) }
    : { snippetFiles: options.snippetFiles, excludeConditions: options.excludeConditions, includeConditions: options.includeConditions, conditionExpression: options.conditionExpression, knownConditions: options.knownConditions, warn: (m: string) => report.warnings.push(m) };

  // pass 1: titles and anchors
  const titles = new Map<string, string>();
  const anchorTextOf = new Map<string, Map<string, string>>();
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
    anchorTextOf.set(f, anchorTexts(doc));
  }

  // topic file names from the titles (flat topics directory, unique)
  const taken = new Set<string>();
  for (const f of active) {
    const base = slug(titles.get(f) || '') || slug(basename(f, extname(f))) || 'topic';
    let name = `${base}.md`;
    for (let n = 2; taken.has(name); n++) name = `${base}-${n}.md`;
    taken.add(name);
    report.topicFiles.set(f, name);
  }

  // media: flat images directory with safe, unique names
  const mediaName = new Map<string, string>();
  const mediaTaken = new Map<string, string>();
  const mediaNameFor = (abs: string): string => {
    let name = mediaName.get(abs);
    if (name) return name;
    const ext = extname(abs).toLowerCase();
    const stem = basename(abs, extname(abs)).normalize('NFC').replace(/[^\p{L}\p{N}._-]+/gu, '-').replace(/^-+|-+$/g, '') || 'file';
    name = stem + ext;
    if (mediaTaken.has(name.toLowerCase()) && mediaTaken.get(name.toLowerCase()) !== abs) {
      const dir = slug(basename(dirname(abs)));
      name = `${dir}-${stem}${ext}`;
      for (let n = 2; mediaTaken.has(name.toLowerCase()); n++) name = `${dir}-${stem}-${n}${ext}`;
    }
    mediaTaken.set(name.toLowerCase(), abs);
    mediaName.set(abs, name);
    return name;
  };

  const varNames = writersideVarNames(project.variables);
  const glossary = loadGlossary(project.root);
  const imageClassSizes = loadImageClassSizes(project.contentRoot);
  let current = '';
  const anchorFor = (topic: string, name: string) => {
    const known = anchorTextOf.get(topic);
    if (known && !known.has(name))
      report.warnings.push(`${relPosix(project.root, current)}: link to anchor "${name}" that does not exist in ${relPosix(project.root, topic)} (broken in the Flare source)`);
    return writersideId(name);
  };

  mkdirSync(join(outDir, 'topics'), { recursive: true });
  const envFor = (f: string): WritersideEnv => ({
      docPath: f,
      variables: project.variables,
      varName: (n) => varNames.get(n) ?? n.replace(/[^A-Za-z0-9_]+/g, '_'),
      topicFileFor: (p) => report.topicFiles.get(p),
      checkMedia: options.copyResources !== false,
      mediaNameFor,
      anchorFor,
      titleFor: (p) => titles.get(p),
      xrefTextFor: (p, a) => (a ? anchorTextOf.get(p)?.get(a) || undefined : titles.get(p)),
      fallbackTitle: titles.get(f),
      imageClassSizes,
      glossary,
      excludeConditions: options.excludeConditions,
      includeConditions: options.includeConditions,
      conditionExpression: options.conditionExpression, knownConditions: options.knownConditions,
      collapsible: options.collapsible,
      ...(keep ? { instanceFilter, conditionMark: markCondition } : {}),
      snippetRef,
  });
  // snippet files: converted when a topic first includes them
  const snippetOut = new Map<string, { file: string; id: string; used: Set<string> }>();
  const snippetRef: WritersideEnv['snippetRef'] = options.snippetFiles
    ? (abs) => {
        const hit = snippetOut.get(abs);
        if (hit) return hit;
        const stem = slug(basename(abs, extname(abs))) || 'snippet';
        let file = `snippet-${stem}.md`;
        for (let n = 2; taken.has(file); n++) file = `snippet-${stem}-${n}.md`;
        taken.add(file);
        const entry = { file, id: writersideId('snippet-' + stem), used: new Set<string>() };
        snippetOut.set(abs, entry);
        const prev = current;
        current = abs;
        const res = new FlareWritersideConverter({ ...envFor(abs), snippetFile: { id: entry.id }, fallbackTitle: basename(abs, extname(abs)) }).convert(loadDoc(abs, loadOpts).body);
        current = prev;
        res.usedVariables.forEach((v) => entry.used.add(v));
        writeFileSync(join(outDir, 'topics', file), res.md, 'utf8');
        return entry;
      }
    : undefined;
  active.forEach((f, idx) => {
    options.onProgress?.(idx, active.length, f);
    current = f;
    const res = new FlareWritersideConverter(envFor(f)).convert(loadDoc(f, loadOpts).body);
    const out = join(outDir, 'topics', report.topicFiles.get(f)!);
    writeFileSync(out, res.md, 'utf8');
    report.topics.push({ source: f, output: out, title: res.title, warnings: res.warnings });
  });

  // media
  if (options.copyResources !== false) {
    if (options.copyAllMedia) for (const m of walkMedia(fsPath(project.contentRoot), skip, fsPath(project.contentRoot))) mediaNameFor(nfc(m));
    mkdirSync(join(outDir, 'images'), { recursive: true });
    for (const [abs, name] of mediaName) {
      const real = fsPath(abs);
      if (!existsSync(real)) {
        report.missingMedia.push(abs);
        continue;
      }
      copyFileSync(real, join(outDir, 'images', name));
      report.mediaCopied++;
    }
  }

  // variables (kept conditions: values that differ per instance as instance="…" entries)
  const perInstance = new Map<string, Map<string, string>>();
  bookTargets.forEach((t, i) => t.variables?.size && perInstance.set(targetIds[i], t.variables));
  writeFileSync(join(outDir, 'v.list'), renderVList(project.variables, varNames, undefined, perInstance), 'utf8');

  // instances: one per Flare TOC (or target), or one with all topics
  const trees: { id: string; file: string }[] = [];
  const writeTree = (name: string, body: string[], start: string, fixedId?: string) => {
    const id = fixedId ?? instanceId(name);
    const file = `${id}.tree`;
    writeFileSync(
      join(outDir, file),
      [
        '<?xml version="1.0" encoding="UTF-8"?>',
        '<!DOCTYPE instance-profile',
        '        SYSTEM "https://resources.jetbrains.com/writerside/1.0/product-profile.dtd">',
        '',
        `<instance-profile id="${id}"`,
        `                  name="${xml(name)}"`,
        `                  start-page="${xml(start)}">`,
        '',
        ...body,
        '</instance-profile>',
        '',
      ].join('\n'),
      'utf8',
    );
    trees.push({ id, file });
    report.instances.push(join(outDir, file));
  };

  const runs: { name: string; toc: string; dropped: (c: string | undefined) => boolean; id?: string }[] = keep
    ? bookTargets.map((t, i) => ({ name: t.name, toc: t.toc, dropped: targetFilters[i], id: targetIds[i] }))
    : selectTocs(project, options.tocs).map((toc) => ({ name: basename(toc, extname(toc)), toc, dropped: conditionFilter(options) }));
  if (options.instances !== false && project.tocs.length) {
    for (const { name, toc, dropped, id } of runs) {
      const used = new Set<string>();
      let start = '';
      const resolveTitle = (t: string | undefined) =>
        (t || '').replace(/\[%=([\w.]+)%\]/g, (_, v) => project.variables.get(v) ?? '').trim();
      const seenTocs = new Set<string>([toc]);
      const walk = (entries: TocEntry[], depth: number): string[] => {
        const pad = '    '.repeat(depth);
        const lines: string[] = [];
        for (const e of entries) {
          const link = e.link;
          if (link && extname(link).toLowerCase() === '.fltoc' && existsSync(link) && !seenTocs.has(link)) {
            seenTocs.add(link);
            lines.push(...walk(parseToc(link, project, dropped), depth), ...walk(e.children, depth));
            continue;
          }
          const file =
            link && isTopicFile(link) && !(keep && dropped(topicConditions.get(link))) ? report.topicFiles.get(link) : undefined;
          if (file && !used.has(file)) {
            used.add(file);
            if (!start) start = file;
            const kids = walk(e.children, depth + 1);
            lines.push(kids.length ? `${pad}<toc-element topic="${xml(file)}">` : `${pad}<toc-element topic="${xml(file)}"/>`);
            if (kids.length) lines.push(...kids, `${pad}</toc-element>`);
          } else {
            const title = /System\.LinkedTitle/.test(e.title || '') ? '' : resolveTitle(e.title);
            if (title) {
              const kids = walk(e.children, depth + 1);
              if (kids.length) lines.push(`${pad}<toc-element toc-title="${xml(title)}">`, ...kids, `${pad}</toc-element>`);
            } else {
              // no title: the children move up one level (walked once, so `used` stays right)
              lines.push(...walk(e.children, depth));
            }
          }
        }
        return lines;
      };
      const body = walk(parseToc(toc, project, dropped), 1);
      if (start) writeTree(name, body, start, id);
      else if (keep) report.warnings.push(`instance "${name}": no topics in its TOC`);
    }
  }
  if (!trees.length && report.topicFiles.size) {
    const all = [...report.topicFiles.values()];
    writeTree('Help', all.map((f) => `    <toc-element topic="${xml(f)}"/>`), all[0]);
  }

  writeFileSync(
    join(outDir, 'writerside.cfg'),
    [
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<!DOCTYPE ihp SYSTEM "https://resources.jetbrains.com/writerside/1.0/ihp.dtd">',
      '',
      '<ihp version="2.0">',
      '    <topics dir="topics"/>',
      '    <images dir="images" web-path="images"/>',
      '    <vars src="v.list"/>',
      ...trees.map((t) => `    <instance src="${t.file}"/>`),
      '</ihp>',
      '',
    ].join('\n'),
    'utf8',
  );
  return report;
}

export interface WritersideTopicResult {
  md: string;
  title: string;
  warnings: string[];
  /** absolute paths of the images/videos the topic references (file names in the Markdown) */
  media: string[];
  /** v.list with the variables the topic uses ('' if none) */
  vlist: string;
}

/** A single topic as Writerside Markdown (images referenced by file name). */
export function convertTopicFileToWriterside(file: string, options: WritersideProjectOptions = {}): WritersideTopicResult {
  const abs = nfc(resolve(file));
  const project: FlareProject = loadProject(abs);
  options = { ...options, knownConditions: options.knownConditions ?? loadConditionTags(project.root) };
  const warnings: string[] = [];
  const doc = loadDoc(abs, { excludeConditions: options.excludeConditions, includeConditions: options.includeConditions, conditionExpression: options.conditionExpression, knownConditions: options.knownConditions, warn: (m) => warnings.push(m) });
  return convertSingle(doc, project, options, warnings, true);
}

/** A single topic given as HTML text (uploads without project context). */
export function convertTopicHtmlToWriterside(
  html: string,
  options: WritersideProjectOptions & { fileName?: string; variables?: Map<string, string> } = {},
): WritersideTopicResult {
  const fake = resolve('/flare-upload', options.fileName || 'topic.htm');
  const warnings: string[] = [];
  const doc = loadHtml(html, fake, { excludeConditions: options.excludeConditions, includeConditions: options.includeConditions, conditionExpression: options.conditionExpression, knownConditions: options.knownConditions, warn: (m) => warnings.push(m) });
  const project: FlareProject = {
    root: dirname(fake),
    contentRoot: dirname(fake),
    variables: options.variables ?? new Map(),
    tocs: [],
    language: 'en-us',
  };
  return convertSingle(doc, project, options, warnings, false);
}

function convertSingle(
  doc: LoadedDoc,
  project: FlareProject,
  options: WritersideProjectOptions,
  warnings: string[],
  inProject: boolean,
): WritersideTopicResult {
  const varNames = writersideVarNames(project.variables);
  const media: string[] = [];
  const res = new FlareWritersideConverter({
    docPath: doc.path,
    variables: project.variables,
    varName: (n) => varNames.get(n) ?? n.replace(/[^A-Za-z0-9_]+/g, '_'),
    topicFileFor: (p) => slug(basename(p, extname(p))) + '.md',
    mediaNameFor: (p) => {
      if (!media.includes(p)) media.push(p);
      return basename(p).normalize('NFC').replace(/[^\p{L}\p{N}._-]+/gu, '-');
    },
    anchorFor: (_t, n) => writersideId(n),
    titleFor: (p) => (p === doc.path ? doc.title ?? undefined : undefined),
    fallbackTitle: doc.title ?? undefined,
    imageClassSizes: inProject ? loadImageClassSizes(project.contentRoot) : undefined,
    glossary: inProject ? loadGlossary(project.root) : undefined,
    excludeConditions: options.excludeConditions,
    includeConditions: options.includeConditions,
    conditionExpression: options.conditionExpression, knownConditions: options.knownConditions,
    collapsible: options.collapsible,
  }).convert(doc.body);
  return {
    md: res.md,
    title: res.title,
    warnings: [...warnings, ...res.warnings],
    media,
    vlist: res.usedVariables.size ? renderVList(project.variables, varNames, res.usedVariables) : '',
  };
}

export interface WritersideTargetRun {
  target: FlareTarget;
  outDir: string;
  report?: WritersideReport;
  skippedReason?: string;
}

/** One Writerside module per Flare target (see convertProjectTargets): `<out>/<target>/`. */
export function convertProjectTargetsToWriterside(
  input: string,
  outDir: string,
  options: WritersideProjectOptions & { targetNames?: string[] } = {},
): { projectRoot: string; targets: WritersideTargetRun[]; warnings: string[] } {
  const project = loadProject(input);
  const all = loadTargets(project);
  const chosen = selectTargets(all, options.targetNames);
  const warnings: string[] = [];
  const targets: WritersideTargetRun[] = [];
  if (!all.length) warnings.push('The project has no targets (Project/Targets/*.fltar).');
  if (options.targetNames?.length && chosen.length < options.targetNames.length) {
    warnings.push(`Not all requested targets exist; available: ${all.map((t) => t.name).join(', ') || '(none)'}`);
  }
  if (options.keepConditions) {
    // one module: shared topics, one instance per target
    const knownConditions = options.knownConditions ?? loadConditionTags(project.root);
    const out = resolve(outDir);
    const books: BookTarget[] = [];
    const runOf = new Map<string, WritersideTargetRun>();
    for (const target of chosen) {
      warnings.push(...target.warnings);
      const run: WritersideTargetRun = { target, outDir: out };
      targets.push(run);
      const { toc, note } = targetToc(target, project);
      if (note) warnings.push(note);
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
    if (books.length) {
      const shared = convertProjectToWriterside(input, out, {
        ...options,
        knownConditions,
        keepConditions: true,
        bookTargets: books,
        instances: true,
        excludeConditions: undefined,
        includeConditions: undefined,
        conditionExpression: undefined,
        variableOverrides: undefined,
      });
      for (const b of books) runOf.get(b.name)!.report = shared;
    }
    return { projectRoot: project.root, targets, warnings };
  }
  const folders = targetFolders(chosen);
  for (const target of chosen) {
    warnings.push(...target.warnings);
    const run: WritersideTargetRun = { target, outDir: join(resolve(outDir), folders.get(target)!) };
    targets.push(run);
    const { toc, note } = targetToc(target, project);
    if (note) warnings.push(note);
    if (!toc) {
      run.skippedReason = 'no TOC';
      continue;
    }
    const opts = optionsForTarget(target, { ...options, instances: true, knownConditions: options.knownConditions ?? loadConditionTags(project.root) }, toc);
    if (!tocTopicLinks(toc, project, conditionFilter(opts)).length) {
      run.skippedReason = 'master TOC has no topics';
      continue;
    }
    run.report = convertProjectToWriterside(input, run.outDir, opts);
  }
  return { projectRoot: project.root, targets, warnings };
}

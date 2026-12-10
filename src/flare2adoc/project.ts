/**
 * Flare project discovery: project root, Content folder, variables, TOCs.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'fs';
import { basename, dirname, extname, join, resolve } from 'path';
import * as cheerio from 'cheerio';
import { decodeText, nfc, safeDecodeUri } from './util';

export interface FlareProject {
  /** Folder containing the .flprj file (or the best guess). */
  root: string;
  /** Root folder that topics and resources are mapped from (usually <root>/Content). */
  contentRoot: string;
  /** "SetName.VariableName" → evaluated value. */
  variables: Map<string, string>;
  /** Absolute paths of all .fltoc files in Project/TOCs. */
  tocs: string[];
  /** Project language from the .flprj (e.g. "en-us"). */
  language: string;
}

export interface GlossaryEntry {
  terms: string[];
  /** Definition as HTML (as stored in the .flglo). */
  definitionHtml: string;
  conditions?: string;
}

export interface TocEntry {
  title?: string;
  /** Conditions of the TOC entry (Flare: Conditions="Set.Tag, ..."). */
  conditions?: string;
  /** Absolute path of the linked file (topic or nested .fltoc). */
  link?: string;
  children: TocEntry[];
}

/** Walk up from `start` until a folder looks like a Flare project. */
export function findProjectRoot(start: string): string | null {
  let dir = resolve(start);
  try {
    if (statSync(dir).isFile()) dir = dirname(dir);
  } catch {
    return null;
  }
  for (let i = 0; i < 30; i++) {
    try {
      const entries = readdirSync(dir);
      if (entries.some((e) => e.toLowerCase().endsWith('.flprj'))) return dir;
      if (entries.includes('Content') && entries.includes('Project')) return dir;
    } catch {
      /* unreadable – keep walking */
    }
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return null;
}

/** Look below `dir` (a few levels) for a Flare project, e.g. in an uploaded folder. */
export function findProjectBelow(dir: string, depth = 3): string | null {
  let entries: string[];
  try {
    entries = readdirSync(dir);
  } catch {
    return null;
  }
  if (entries.some((e) => e.toLowerCase().endsWith('.flprj'))) return dir;
  if (entries.includes('Content') && entries.includes('Project')) return dir;
  if (depth <= 0) return null;
  for (const e of entries) {
    if (e.startsWith('.') || e === 'Output' || e === 'node_modules') continue;
    const p = join(dir, e);
    try {
      if (!statSync(p).isDirectory()) continue;
    } catch {
      continue;
    }
    const hit = findProjectBelow(p, depth - 1);
    if (hit) return hit;
  }
  return null;
}

/** A "Content" folder at or below `dir` (a few levels), for uploads without project files. */
function findContentBelow(dir: string, depth = 3): string | null {
  let entries: string[];
  try {
    entries = readdirSync(dir);
  } catch {
    return null;
  }
  if (entries.includes('Content')) {
    const c = join(dir, 'Content');
    try {
      if (statSync(c).isDirectory()) return c;
    } catch {
      /* ignore */
    }
  }
  if (depth <= 0) return null;
  for (const e of entries) {
    if (e.startsWith('.') || e === 'Output' || e === 'node_modules') continue;
    const p = join(dir, e);
    try {
      if (!statSync(p).isDirectory()) continue;
    } catch {
      continue;
    }
    const hit = findContentBelow(p, depth - 1);
    if (hit) return hit;
  }
  return null;
}

export function loadProject(pathInside: string): FlareProject {
  const isDir = (() => {
    try {
      return statSync(pathInside).isDirectory();
    } catch {
      return false;
    }
  })();
  const root = findProjectRoot(pathInside) ?? (isDir ? findProjectBelow(resolve(pathInside)) : null);
  if (!root) {
    const dir = isDir ? resolve(pathInside) : dirname(resolve(pathInside));
    // No .flprj/Project folder (e.g. only "Content" was uploaded): mirror from Content.
    const content = isDir ? findContentBelow(dir) : null;
    const base = content ? dirname(content) : dir;
    return { root: nfc(base), contentRoot: nfc(content ?? dir), variables: new Map(), tocs: [], language: 'en-us' };
  }
  const language = projectLanguage(root);
  const content = join(root, 'Content');
  const tocDir = join(root, 'Project', 'TOCs');
  const tocs = existsSync(tocDir)
    ? readdirSync(tocDir)
        .filter((f) => f.toLowerCase().endsWith('.fltoc'))
        .sort((a, b) => a.localeCompare(b))
        .map((f) => join(tocDir, f))
    : [];
  return {
    root: nfc(root),
    contentRoot: nfc(existsSync(content) ? content : root),
    variables: loadVariables(root, language),
    tocs,
    language,
  };
}

function projectLanguage(root: string): string {
  try {
    const prj = readdirSync(root).find((e) => e.toLowerCase().endsWith('.flprj'));
    if (prj) {
      const m = decodeText(readFileSync(join(root, prj))).match(/xml:lang="([^"]+)"/);
      if (m) return m[1];
    }
  } catch {
    /* ignore */
  }
  return 'en-us';
}

/** Format a date with a .NET-style pattern as used by Flare DateTime variables. */
export function formatFlareDate(pattern: string, date: Date, lang = 'en-us'): string {
  const month = (style: 'long' | 'short') => new Intl.DateTimeFormat(lang, { month: style }).format(date);
  const weekday = (style: 'long' | 'short') => new Intl.DateTimeFormat(lang, { weekday: style }).format(date);
  const pad = (n: number, w = 2) => String(n).padStart(w, '0');
  const h12 = date.getHours() % 12 || 12;
  const tokens: Record<string, () => string> = {
    yyyy: () => String(date.getFullYear()),
    yy: () => pad(date.getFullYear() % 100),
    MMMM: () => month('long'),
    MMM: () => month('short'),
    MM: () => pad(date.getMonth() + 1),
    M: () => String(date.getMonth() + 1),
    dddd: () => weekday('long'),
    ddd: () => weekday('short'),
    dd: () => pad(date.getDate()),
    d: () => String(date.getDate()),
    HH: () => pad(date.getHours()),
    H: () => String(date.getHours()),
    hh: () => pad(h12),
    h: () => String(h12),
    mm: () => pad(date.getMinutes()),
    m: () => String(date.getMinutes()),
    ss: () => pad(date.getSeconds()),
    s: () => String(date.getSeconds()),
    tt: () => (date.getHours() < 12 ? 'AM' : 'PM'),
  };
  return pattern.replace(/'[^']*'|yyyy|yy|MMMM|MMM|MM|M|dddd|ddd|dd|d|HH|H|hh|h|mm|m|ss|s|tt/g, (t) =>
    t.startsWith("'") ? t.slice(1, -1) : tokens[t](),
  );
}

export function loadGlossary(root: string): GlossaryEntry[] {
  const dir = join(root, 'Project', 'Glossaries');
  if (!existsSync(dir)) return [];
  const out: GlossaryEntry[] = [];
  for (const f of readdirSync(dir)) {
    if (extname(f).toLowerCase() !== '.flglo') continue;
    const $ = cheerio.load(decodeText(readFileSync(join(dir, f))), { xml: true });
    $('GlossaryEntry').each((_, el) => {
      const terms = $(el)
        .find('Terms > Term')
        .toArray()
        .map((t) => $(t).text().replace(/\s+/g, ' ').trim())
        .filter(Boolean);
      if (!terms.length) return;
      out.push({
        terms,
        definitionHtml: $(el).find('Definition').first().html() ?? '',
        conditions: $(el).attr('conditions') || undefined,
      });
    });
  }
  return out;
}

export function loadVariables(root: string, lang = 'en-us', now = new Date()): Map<string, string> {
  const vars = new Map<string, string>();
  const dir = join(root, 'Project', 'VariableSets');
  if (!existsSync(dir)) return vars;
  for (const f of readdirSync(dir)) {
    if (extname(f).toLowerCase() !== '.flvar') continue;
    const set = basename(f, extname(f));
    for (const [name, value] of parseFlvar(decodeText(readFileSync(join(dir, f))), lang, now)) {
      vars.set(`${set}.${name}`, value);
    }
  }
  return vars;
}

export function parseFlvar(xml: string, lang = 'en-us', now = new Date()): Map<string, string> {
  const out = new Map<string, string>();
  const $ = cheerio.load(xml, { xml: true });
  $('Variable').each((_, el) => {
    const name = $(el).attr('Name');
    if (!name) return;
    const evaluated = ($(el).attr('EvaluatedDefinition') ?? $(el).text()).replace(/\u00a0/g, ' ');
    const type = $(el).attr('Type') || '';
    // DateTime variables store a format pattern; Flare fills in the build date.
    out.set(name, /^DateTime/i.test(type) ? formatFlareDate(evaluated, now, lang) : evaluated);
  });
  return out;
}

/** Parse a .fltoc file. Links are resolved to absolute paths. */
/**
 * Entries of a .fltoc. With `dropped`, entries whose conditions are filtered out are left
 * out together with their children (as Flare does for a target).
 */
export function parseToc(tocFile: string, project: FlareProject, dropped?: (conditions: string | undefined) => boolean): TocEntry[] {
  const $ = cheerio.load(decodeText(readFileSync(tocFile)), { xml: true });
  const walk = (parent: any): TocEntry[] =>
    $(parent)
      .children('TocEntry')
      .toArray()
      .filter((el) => !dropped?.($(el).attr('Conditions') ?? $(el).attr('conditions')))
      .map((el) => {
        const title = $(el).attr('Title');
        let link = $(el).attr('Link');
        if (link) {
          link = safeDecodeUri(link.split('#')[0]).replace(/\\/g, '/');
          link = nfc(link.startsWith('/') ? join(project.root, link) : resolve(dirname(tocFile), link));
        }
        const conditions = $(el).attr('Conditions') ?? $(el).attr('conditions') ?? undefined;
        return { title, link, conditions, children: walk(el) };
      });
  return walk($('CatapultToc').get(0));
}

export interface ImageSize {
  width?: string;
  height?: string;
}

/**
 * Sizes that the project's stylesheets give to image classes, e.g.
 * `p img.IconInline { height: 18px }`. Flare topics often rely on these instead
 * of sizing the <img> itself.
 */
export function loadImageClassSizes(contentRoot: string): Map<string, ImageSize> {
  const out = new Map<string, ImageSize>();
  const files: string[] = [];
  const walk = (dir: string, depth: number) => {
    let entries: string[];
    try {
      entries = readdirSync(dir);
    } catch {
      return;
    }
    for (const e of entries) {
      const p = join(dir, e);
      let st;
      try {
        st = statSync(p);
      } catch {
        continue;
      }
      if (st.isDirectory() && depth > 0) walk(p, depth - 1);
      else if (e.toLowerCase().endsWith('.css')) files.push(p);
    }
  };
  walk(join(contentRoot, 'Resources'), 3);
  for (const f of files.sort()) {
    const css = decodeText(readFileSync(f)).replace(/\/\*[\s\S]*?\*\//g, '');
    for (const m of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      const px = (prop: string) => {
        const v = m[2].match(new RegExp(`(?:^|;|\\s)${prop}\\s*:\\s*(\\d+(?:\\.\\d+)?)px`, 'i'));
        return v ? String(Math.round(parseFloat(v[1]))) : undefined;
      };
      const width = px('width');
      const height = px('height');
      if (!width && !height) continue;
      for (const sel of m[1].split(',')) {
        const c = sel.trim().match(/img\.([\w-]+)$/i);
        if (c) out.set(c[1].toLowerCase(), { ...out.get(c[1].toLowerCase()), ...(width && { width }), ...(height && { height }) });
      }
    }
  }
  return out;
}

/** Topic files linked from a TOC (nested .fltoc files followed), entries dropped by `dropped` left out. */
export function tocTopicLinks(tocFile: string, project: FlareProject, dropped?: (conditions: string | undefined) => boolean): string[] {
  const out: string[] = [];
  const seen = new Set<string>([tocFile]);
  const walk = (entries: TocEntry[]) => {
    for (const e of entries) {
      if (e.link && extname(e.link).toLowerCase() === '.fltoc') {
        if (!seen.has(e.link) && existsSync(e.link)) {
          seen.add(e.link);
          walk(parseToc(e.link, project, dropped));
        }
      } else if (e.link) out.push(e.link);
      walk(e.children);
    }
  };
  walk(parseToc(tocFile, project, dropped));
  return out;
}

/** The TOCs to build books from: `only` (when given) or all TOCs of the project. */
export function selectTocs(project: FlareProject, only?: string[]): string[] {
  if (!only) return project.tocs;
  const wanted = new Set(only.map(nfc));
  return project.tocs.filter((t) => wanted.has(nfc(t)));
}

/**
 * The project's primary TOC (Project Properties > Defaults > Primary TOC), stored in the .flprj
 * as MasterToc="/Project/TOCs/…". Undefined when none is set or the file does not exist.
 */
export function projectPrimaryToc(root: string): string | undefined {
  try {
    const prj = readdirSync(root).find((e) => e.toLowerCase().endsWith('.flprj'));
    if (!prj) return undefined;
    const m = decodeText(readFileSync(join(root, prj))).match(/\b(?:MasterToc|PrimaryToc)="([^"]+)"/);
    if (!m) return undefined;
    const abs = nfc(join(root, safeDecodeUri(m[1]).replace(/\\/g, '/').replace(/^\/+/, '')));
    return existsSync(abs) ? abs : undefined;
  } catch {
    return undefined;
  }
}

/**
 * All condition tags defined in the project's tag sets (Project/ConditionTagSets/*.flcts) as
 * "Set.Tag". Flare ignores tags on content that no tag set defines. Undefined when the project has
 * no tag sets (e.g. only Content was uploaded): then every tag counts.
 */
export function loadConditionTags(root: string): string[] | undefined {
  const dir = join(root, 'Project', 'ConditionTagSets');
  if (!existsSync(dir)) return undefined;
  const out: string[] = [];
  for (const f of readdirSync(dir)) {
    if (extname(f).toLowerCase() !== '.flcts') continue;
    const set = basename(f, extname(f));
    const xml = decodeText(readFileSync(join(dir, f)));
    for (const m of xml.matchAll(/<ConditionTag\b[^>]*?\bName="([^"]*)"/g)) out.push(`${set}.${m[1]}`);
  }
  return out.length ? out : undefined;
}

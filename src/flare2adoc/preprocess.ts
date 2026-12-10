/**
 * Loads a Flare topic or snippet into a DOM and applies the Flare-specific
 * preprocessing that must happen before conversion:
 *
 *  1. condition filtering (MadCap:conditions)
 *  2. all relative URLs are made absolute, so content pulled in from snippets
 *     keeps pointing at the right files
 *  3. MadCap:snippetBlock / MadCap:snippetText are replaced by the snippet body
 *     (recursively, with cycle protection)
 */
import { readFileSync } from 'fs';
import { basename, dirname, extname, resolve } from 'path';
import * as cheerio from 'cheerio';
import type { CheerioAPI } from 'cheerio';
import type { AnyNode, Element } from 'domhandler';
import { decodeText, fsPath, isEl, isExternalUrl, isText, nfc, rawText, safeDecodeUri } from './util';

export interface LoadOptions {
  /** Condition tags ("Set.Tag") to exclude. Content is dropped when ALL of its conditions are excluded. */
  excludeConditions?: string[];
  /**
   * Condition tags to include ("include only"). When given, every other tag counts as excluded;
   * an included tag wins over the same tag in excludeConditions. Content without conditions stays.
   */
  includeConditions?: string[];
  warn?: (msg: string) => void;
}

export interface LoadedDoc {
  path: string;
  $: CheerioAPI;
  body: Element;
  /** Topic-level conditions are excluded → the whole topic should be skipped. */
  excluded: boolean;
  /** <title> or first <h1> text, if any. */
  title: string | null;
}

const URL_ATTRS: Record<string, string[]> = {
  img: ['src'],
  a: ['href'],
  'madcap:xref': ['href'],
  object: ['src', 'data'],
  video: ['src', 'poster'],
  audio: ['src'],
  source: ['src'],
  embed: ['src'],
  iframe: ['src'],
  'madcap:snippetblock': ['src'],
  'madcap:snippettext': ['src'],
};

const textCache = new Map<string, string>();

export function clearCache() {
  textCache.clear();
}

function readCached(path: string): string {
  let t = textCache.get(path);
  if (t === undefined) {
    t = decodeText(readFileSync(fsPath(path)));
    textCache.set(path, t);
  }
  return t;
}

export function parseHtml(html: string): CheerioAPI {
  return cheerio.load(html, {
    xml: {
      xmlMode: false,
      recognizeSelfClosing: true,
      lowerCaseTags: true,
      lowerCaseAttributeNames: true,
      decodeEntities: true,
    },
  } as any);
}

export function conditionList(value: string | undefined): string[] {
  if (!value) return [];
  return value
    .replace(/\u00a0|&#160;/g, ' ')
    .split(',')
    .map((s) => s.trim().replace(/\s+/g, ' '))
    .filter(Boolean);
}

/** Normalised condition tag: no-break spaces and runs of spaces become one space. */
export function normalizeCondition(tag: string): string {
  return tag.replace(/\u00a0|&#160;/g, ' ').trim().replace(/\s+/g, ' ');
}

export function conditionSet(tags: string[] | undefined): Set<string> {
  return new Set((tags ?? []).map(normalizeCondition).filter(Boolean));
}

/**
 * Whether content with the given madcap:conditions value is dropped.
 *
 * A tag is "off" when it is excluded, or when an include list is given and the tag is not in it;
 * an included tag is always "on". Content is dropped only when ALL of its tags are off, so
 * `Print, Internal` with only `Internal` off stays (as in Flare, a single kept tag keeps the content).
 * Content without conditions always stays.
 */
export function isExcludedBy(value: string | undefined, exclude: Set<string>, include?: Set<string>): boolean {
  const including = !!include && include.size > 0;
  if (!exclude.size && !including) return false;
  const conds = conditionList(value);
  if (!conds.length) return false;
  const off = (c: string) => (include?.has(c) ? false : including || exclude.has(c));
  return conds.every(off);
}

/** Condition test for a run: true when content with this madcap:conditions value is dropped. */
export function conditionFilter(opts: { excludeConditions?: string[]; includeConditions?: string[] }): (value: string | undefined) => boolean {
  const exclude = conditionSet(opts.excludeConditions);
  const include = conditionSet(opts.includeConditions);
  return (value) => isExcludedBy(value, exclude, include);
}

export function loadDoc(path: string, opts: LoadOptions = {}, stack: string[] = []): LoadedDoc {
  const abs = nfc(resolve(path));
  return loadHtml(readCached(abs), abs, opts, stack);
}

export function loadHtml(html: string, abs: string, opts: LoadOptions = {}, stack: string[] = []): LoadedDoc {
  const warn = opts.warn ?? (() => {});
  const dropped = conditionFilter(opts);
  const filtering = !!(opts.excludeConditions?.length || opts.includeConditions?.length);
  const $ = parseHtml(html);
  const all = $('*').toArray() as Element[];
  const htmlEl = all.find((e) => e.tagName === 'html');
  const excluded = dropped(htmlEl?.attribs['madcap:conditions']);

  // 1. conditions
  if (filtering) {
    for (const el of all) {
      if (el.tagName === 'html' || !el.parent) continue;
      if (dropped(el.attribs['madcap:conditions'])) $(el).remove();
    }
  }

  // 2. absolute URLs
  const dir = dirname(abs);
  for (const el of $('*').toArray() as Element[]) {
    const attrs = URL_ATTRS[el.tagName];
    if (!attrs) continue;
    for (const a of attrs) {
      const v = el.attribs[a];
      if (!v || v.startsWith('#') || isExternalUrl(v) || v.startsWith('data:')) continue;
      const hashAt = v.indexOf('#');
      const p = hashAt >= 0 ? v.slice(0, hashAt) : v;
      const frag = hashAt >= 0 ? v.slice(hashAt) : '';
      if (!p) continue;
      el.attribs[a] = nfc(resolve(dir, safeDecodeUri(p).replace(/\\/g, '/'))) + nfc(frag);
    }
  }

  // 3. snippets
  const snippets = ($('*').toArray() as Element[]).filter(
    (e) => e.tagName === 'madcap:snippetblock' || e.tagName === 'madcap:snippettext',
  );
  for (const el of snippets) {
    if (!el.parent) continue;
    const src = (el.attribs.src || '').split('#')[0];
    if (!src) {
      $(el).remove();
      continue;
    }
    if (stack.includes(src) || stack.length > 12) {
      warn(`Snippet recursion stopped at ${basename(src)}`);
      $(el).remove();
      continue;
    }
    let snip: LoadedDoc;
    try {
      snip = loadDoc(src, opts, [...stack, abs]);
    } catch {
      warn(`Snippet not found: ${src}`);
      $(el).remove();
      continue;
    }
    if (snip.excluded) {
      $(el).remove();
      continue;
    }
    let kids: AnyNode[] = [...snip.body.children];
    if (el.tagName === 'madcap:snippettext') {
      const elems = kids.filter(isEl);
      if (elems.length === 1 && elems[0].tagName === 'p') kids = [...elems[0].children];
    }
    $(el).replaceWith(kids as any);
  }

  // 4. code written as one <pre> per line (Word imports): one block
  for (const el of $('pre').toArray() as Element[]) {
    if (!el.parent) continue;
    const cls = el.attribs.class || '';
    let next = el.next;
    while (next) {
      while (next && isText(next) && !next.data.trim()) next = next.next;
      if (!next || !isEl(next) || next.tagName !== 'pre' || (next.attribs.class || '') !== cls) break;
      const following: AnyNode | null = next.next;
      $(el).append('\n').append(next.children as any);
      $(next).remove();
      next = following;
    }
  }

  const body = (($('body').get(0) as Element | undefined) ?? htmlEl ?? ($.root().get(0) as unknown as Element));
  const titleEl = $('head > title').first();
  const h1 = $('h1').first();
  const title =
    (h1.length && rawText(h1.toArray()).replace(/[\s\u00a0]+/g, ' ').trim()) ||
    (titleEl.length && titleEl.text().replace(/[\s\u00a0]+/g, ' ').trim()) ||
    null;
  return { path: abs, $, body, excluded, title };
}

export function isTopicFile(p: string): boolean {
  const e = extname(p).toLowerCase();
  return e === '.htm' || e === '.html';
}

const PARA_TAGS = new Set(['p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'li', 'td', 'th', 'dt', 'dd', 'madcap:dropdownhotspot', 'caption', 'figcaption']);

/** Anchor names of a topic with the text Flare uses as {paratext} for each. */
export function anchorTexts(doc: LoadedDoc): Map<string, string> {
  const out = new Map<string, string>();
  for (const el of doc.$('*').toArray() as Element[]) {
    const name = el.tagName === 'a' && el.attribs.name ? el.attribs.name : el.attribs.id;
    if (!name || out.has(name)) continue;
    let p: Element | null = el;
    while (p && !PARA_TAGS.has(p.tagName)) p = p.parent as Element | null;
    const text = p ? rawText(p.children).replace(/[\s\u00a0]+/g, ' ').trim() : '';
    out.set(name, text);
  }
  return out;
}

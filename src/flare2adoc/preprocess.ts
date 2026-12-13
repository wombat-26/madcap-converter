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
import { conditionList, conditionSet, isContentExcluded, isContentExcludedByRule, isEmptyRule, mergeRules, parseConditionExpression, ruleFromLists } from './conditions';
import { isBlock } from './rules';
import { decodeText, fsPath, isEl, isExternalUrl, isText, nfc, rawText, safeDecodeUri } from './util';

export interface LoadOptions {
  /** Condition tags ("Set.Tag") to exclude, by Flare's rules (conditions.ts). */
  excludeConditions?: string[];
  /** Condition tags to include: they override exclusions; without exclusions every other tag is excluded. */
  includeConditions?: string[];
  /** A Flare condition expression (a target's ConditionTagExpression); applies on top of the lists. */
  conditionExpression?: string;
  /** Tags defined in the project's tag sets; other tags on content are ignored, as in Flare. */
  knownConditions?: string[];
  /**
   * Keep conditions instead of resolving them: nothing is removed; elements whose conditions get an
   * attribute name here are marked with `data-flare-cond` (the writer emits ifndef/endif).
   */
  markCondition?: (value: string | undefined) => string | undefined;
  /**
   * Keep snippet blocks as references: a MadCap:snippetBlock whose content is self-contained becomes
   * `<flare:snippet data-src="…">` (the content stays inside as fallback), so a writer can include a
   * snippet file instead of repeating the content.
   */
  snippetFiles?: boolean;
  warn?: (msg: string) => void;
}

export interface LoadedDoc {
  path: string;
  $: CheerioAPI;
  body: Element;
  /** Topic-level conditions are excluded → the whole topic should be skipped. */
  excluded: boolean;
  /** madcap:conditions of the topic itself (on <html>). */
  topicConditions?: string;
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

export { conditionList, conditionSet, normalizeCondition } from './conditions';

/**
 * Whether content with the given madcap:conditions value is dropped, by Flare's rules
 * (see conditions.ts): an explicitly included tag keeps the content, otherwise one excluded tag
 * drops it; with only included tags and no exclusions, every other tag counts as excluded.
 */
export function isExcludedBy(value: string | undefined, exclude: Set<string>, include: Set<string> = new Set()): boolean {
  if (!exclude.size && !include.size) return false;
  return isContentExcluded(conditionList(value), exclude, include);
}

export interface ConditionOptions {
  excludeConditions?: string[];
  includeConditions?: string[];
  conditionExpression?: string;
  /** Tags defined in the project's tag sets (loadConditionTags); undefined → every tag counts. */
  knownConditions?: string[];
}

/** Condition test for a run: true when content with this madcap:conditions value is dropped. */
export function conditionFilter(opts: ConditionOptions): (value: string | undefined) => boolean {
  const parsed = parseConditionExpression(opts.conditionExpression);
  const rule = mergeRules(ruleFromLists(opts.excludeConditions, opts.includeConditions), parsed.rule);
  if (isEmptyRule(rule)) return () => false;
  // Flare ignores tags that no tag set defines; tags the user or the target names still count
  const known = opts.knownConditions?.length
    ? conditionSet([...opts.knownConditions, ...(opts.excludeConditions ?? []), ...(opts.includeConditions ?? []), ...parsed.include, ...parsed.exclude])
    : undefined;
  return (value) => isContentExcludedByRule(conditionList(value).filter((t) => !known || known.has(t)), rule);
}

/** Whether any condition setting is active. */
export function hasConditions(opts: ConditionOptions): boolean {
  return !!(opts.excludeConditions?.length || opts.includeConditions?.length || opts.conditionExpression?.trim());
}

export function loadDoc(path: string, opts: LoadOptions = {}, stack: string[] = []): LoadedDoc {
  const abs = nfc(resolve(path));
  return loadHtml(readCached(abs), abs, opts, stack);
}

export function loadHtml(html: string, abs: string, opts: LoadOptions = {}, stack: string[] = []): LoadedDoc {
  const warn = opts.warn ?? (() => {});
  const dropped = conditionFilter(opts);
  const filtering = hasConditions(opts);
  const $ = parseHtml(html);
  const all = $('*').toArray() as Element[];
  const htmlEl = all.find((e) => e.tagName === 'html');
  // conditions written as CSS in a style attribute (style="mc-conditions: 'Set.Tag'") count like madcap:conditions
  for (const el of all) {
    const st = el.attribs.style;
    if (!st || !/mc-conditions/i.test(st) || el.attribs['madcap:conditions']) continue;
    const m = st.match(/mc-conditions\s*:\s*([^;]+)/i);
    const tags = m ? [...m[1].matchAll(/'([^']*)'|"([^"]*)"|([^,\s'"][^,'"]*)/g)].map((x) => (x[1] ?? x[2] ?? x[3] ?? '').trim()).filter(Boolean) : [];
    if (tags.length) el.attribs['madcap:conditions'] = tags.join(',');
  }
  const topicConditions = htmlEl?.attribs['madcap:conditions'];
  const keep = !!opts.markCondition;
  const excluded = keep ? false : dropped(topicConditions);

  // 1. conditions
  if (keep) {
    for (const el of all) {
      if (el.tagName === 'html' || el.tagName === 'col' || !el.parent) continue;
      const name = opts.markCondition!(el.attribs['madcap:conditions']);
      if (name) el.attribs['data-flare-cond'] = name;
    }
  } else if (filtering) {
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
    if (opts.snippetFiles && el.tagName === 'madcap:snippetblock' && snippetIsSelfContained(snip)) {
      const ref = $('<flare:snippet></flare:snippet>');
      ref.attr('data-src', src).append(kids as any);
      kids = ref.toArray();
    }
    // kept conditions: of the snippet element and of the snippet file itself
    const marks = [el.attribs['data-flare-cond'], opts.markCondition?.(snip.topicConditions)].filter(Boolean) as string[];
    if (marks.length) {
      let wrapped: AnyNode[] = kids;
      for (const m of marks) {
        const w = $(el.tagName === 'madcap:snippettext' ? '<flare:cond></flare:cond>' : '<flare:condblock></flare:condblock>');
        w.attr('data-flare-cond', m).append(wrapped as any);
        wrapped = w.toArray();
      }
      kids = wrapped;
    }
    $(el).replaceWith(kids as any);
  }

  // index keywords standing alone between blocks: into the next block (else an empty paragraph remains)
  // backwards: prepending one after the other keeps their order
  for (const el of ($('*').toArray() as Element[]).reverse()) {
    if (el.tagName === 'madcap:keyword' && el.parent) moveLooseKeyword($, el);
  }

  // micro content only feeds Flare's search results: keep its content, drop the wrapper and its id
  for (const el of $('*').toArray() as Element[]) {
    if (el.tagName === 'madcap:microcontent' && el.parent) $(el).replaceWith($(el).contents() as any);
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
  return { path: abs, $, body, excluded, title, topicConditions };
}

const KEYWORD_CONTAINERS = new Set([
  'body', 'div', 'li', 'td', 'th', 'dd', 'blockquote', 'section', 'madcap:dropdownbody', 'madcap:expandingbody',
  'flare:snippet', 'flare:condblock',
]);
const KEYWORD_DESCEND = new Set([
  'div', 'ul', 'ol', 'li', 'dl', 'dt', 'dd', 'table', 'thead', 'tbody', 'tr', 'td', 'th', 'blockquote', 'section',
  'madcap:dropdown', 'madcap:dropdownhead', 'flare:snippet', 'flare:condblock',
]);

function moveLooseKeyword($: CheerioAPI, kw: Element): void {
  const onlyKeywords = (e: Element) =>
    !e.children.some((c) => (isText(c) && c.data.trim()) || (isEl(c) && c.tagName !== 'madcap:keyword' && !isBlock(c) && c.tagName !== 'br'));
  let anchor: Element = kw;
  // a paragraph that holds nothing but keywords counts as loose too
  if (kw.parent && isEl(kw.parent) && kw.parent.tagName === 'p' && onlyKeywords(kw.parent)) anchor = kw.parent;
  const parent = anchor.parent as Element | null;
  if (!parent || !isEl(parent) || !KEYWORD_CONTAINERS.has(parent.tagName)) return;
  // text next to it: it is part of a paragraph-like run
  if (!onlyKeywords(parent)) return;
  let target: Element | null = null;
  for (let n = anchor.next; n; n = n.next) {
    if (isEl(n) && n.tagName !== 'madcap:keyword' && !(n.tagName === 'p' && onlyKeywords(n))) {
      target = n;
      break;
    }
  }
  if (target) {
    let into: Element = target;
    while (KEYWORD_DESCEND.has(into.tagName)) {
      const first: Element | undefined = into.children.find((c): c is Element => isEl(c) && c.tagName !== 'madcap:keyword');
      if (!first) break;
      into = first;
    }
    $(into).prepend($(kw));
    return;
  }
  // last thing in its container: to the end of the block before it
  let prev: Element | null = null;
  for (let n = anchor.prev; n; n = n.prev) {
    if (isEl(n) && n.tagName !== 'madcap:keyword' && !(n.tagName === 'p' && onlyKeywords(n))) {
      prev = n;
      break;
    }
  }
  if (!prev) return;
  let into: Element = prev;
  while (KEYWORD_DESCEND.has(into.tagName)) {
    const els = into.children.filter((c): c is Element => isEl(c) && c.tagName !== 'madcap:keyword');
    if (!els.length) break;
    into = els[els.length - 1];
  }
  $(into).append($(kw));
}

/**
 * A snippet can live in its own file when its content does not depend on where it is used: no headings,
 * anchors or dropdowns (their ids and levels belong to the topic) and no links to other topics (those
 * are written relative to the including document).
 */
export function snippetIsSelfContained(snip: LoadedDoc): boolean {
  for (const e of snip.$('*').toArray() as Element[]) {
    if (!snip.body || !isInside(e, snip.body)) continue;
    const t = e.tagName;
    if (/^h[1-6]$/.test(t) || t === 'madcap:dropdown' || t === 'madcap:expanding' || t === 'madcap:xref') return false;
    if (e.attribs.id || (t === 'a' && e.attribs.name)) return false;
    const href = t === 'a' ? e.attribs.href : undefined;
    if (href && !isExternalUrl(href) && /\.html?(#|$)/i.test(href)) return false;
  }
  return true;
}

function isInside(el: Element, root: Element): boolean {
  for (let p: Element | null = el; p; p = p.parent as Element | null) if (p === root) return true;
  return false;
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

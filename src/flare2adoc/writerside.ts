/**
 * Flare topic DOM → Writerside Markdown topic.
 *
 * Follows the JetBrains Writerside markup (CommonMark + Writerside attributes):
 *  - admonitions: blockquote + {style="note"|"warning"} (tip is the default)
 *  - nested lists indented by four spaces, list styles as {type="alpha-lower"} after the list
 *  - dropdowns: chapters `## Title {collapsible="true" id="…"}`
 *  - images by file name from the images directory: ![alt](name.png){ width="22" }
 *  - variables %name% (defined in v.list), keyboard keys <shortcut>, videos <video src=…/>
 *  - complex tables as <table> with Markdown cell content
 * The Flare-specific reading rules (labels, malformed lists, …) are shared with
 * the AsciiDoc writer (rules.ts).
 */
import type { AnyNode, Element } from 'domhandler';
import { existsSync } from 'fs';
import { dirname, extname } from 'path';
import { conditionFilter, parseHtml } from './preprocess';
import type { GlossaryEntry, ImageSize } from './project';
import {
  admonOf,
  codeSnippetInfo,
  findChild,
  isBlock,
  isDropped,
  isVideo,
  imageAlt,
  imageSize,
  labelTitle,
  listItems,
  listStyleType,
  paragraphLabel,
  span,
  splitLabel,
  tableModel,
  takeContainerLabel,
  videoSource,
  equationTex,
} from './rules';
import { classes, fsPath, imageDimensions, isEl, isExternalUrl, isText, isWsText, rawText, relPosix, safeDecodeUri, slug } from './util';

export interface WritersideEnv {
  docPath: string;
  variables: Map<string, string>;
  /** Writerside variable name for a Flare variable "Set.Name". */
  varName(flareName: string): string;
  /** Topic file name (e.g. "create-a-new-activity.md") of another topic, if it is converted. */
  topicFileFor(absTopic: string): string | undefined;
  /** File name of an image/video in the images directory (registers it for copying). */
  mediaNameFor(absFile: string): string;
  /** Leave pictures/videos that do not exist as comments (project conversion with copied media). */
  checkMedia?: boolean;
  anchorFor(absTopic: string, name: string): string;
  titleFor?(absTopic: string): string | undefined;
  xrefTextFor?(absTopic: string, anchor?: string): string | undefined;
  fallbackTitle?: string;
  imageClassSizes?: Map<string, ImageSize>;
  glossary?: GlossaryEntry[];
  excludeConditions?: string[];
  /** Condition tags to include (Flare rules, see conditions.ts). */
  includeConditions?: string[];
  /** Flare condition expression of a target (see conditions.ts). */
  conditionExpression?: string;
  /** Tags defined in the project's tag sets; other tags are ignored (set from the project when converting one). */
  knownConditions?: string[];
  /** Dropdowns become collapsible chapters (default true). */
  collapsible?: boolean;
  /**
   * Kept conditions: instance filter ("!web,pdf") for content marked with data-flare-cond by
   * preprocessing; undefined → the content is not conditional.
   */
  instanceFilter?(mark: string): string | undefined;
  /** Kept conditions: mark for content with these madcap:conditions (glossary entries). */
  conditionMark?(value: string | undefined): string | undefined;
  /** Snippet files: topic file name and element id of a snippet block; undefined → written in place. */
  snippetRef?(absSnippet: string): { file: string; id: string; used: Set<string> } | undefined;
  /** This document is a snippet file: its content is wrapped in <snippet id="…">. */
  snippetFile?: { id: string };
}

export interface WritersideResult {
  md: string;
  title: string;
  usedVariables: Set<string>;
  warnings: string[];
}

type Kind = 'para' | 'list' | 'block' | 'label';
interface Block {
  kind: Kind;
  text: string;
  /** Lists: same list with alternative markers, used when two lists follow each other. */
  alt?: string;
  admon?: string;
  label?: string;
  /** Kept condition around `inner` (text is the wrapped form). */
  cond?: { filter: string; inner: Block[] };
}

interface Ctx {
  /** Inside a list, table, admonition … → no chapters, headings become bold paragraphs. */
  nested: boolean;
  /** Inside a pipe-table cell. */
  table: boolean;
  dropDepth: number;
  /**
   * Dropdowns as <chapter> elements instead of Markdown headings: needed when
   * normal content follows a dropdown, which a heading section would swallow.
   */
  xmlChapters?: boolean;
  b?: boolean;
  i?: boolean;
  anchors?: string[];
  /** Inside link text: nested links are reduced to their text. */
  inLink?: boolean;
  /** Titles and terms: no <if> inside. */
  oneLine?: boolean;
}

// ---------------------------------------------------------------------------
// escaping

/** Escape text for Writerside Markdown (CommonMark + XML tags + %variables% + {attributes}). */
function esc(s: string): string {
  return s
    .replace(/­|​/g, '')
    .replace(/[\s ]+/g, ' ')
    .replace(/\\/g, '\\\\')
    .replace(/[*`[\]|{}~]/g, (c) => '\\' + c)
    .replace(/(^|[^\p{L}\p{N}])_|_(?=[^\p{L}\p{N}]|$)/gu, (m) => m.replace('_', '\\_'))
    .replace(/&(?=#?\w+;)/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/%(?=[\w.-]+%)/g, '&#37;');
}

function attr(v: string): string {
  return v.replace(/&/g, '&amp;').replace(/"/g, '&quot;');
}

function xml(v: string): string {
  return v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/** Characters at the start of a line that would turn a paragraph into something else. */
function escapeLineStart(line: string): string {
  return line
    .replace(/^(\s*)(#{1,6})(?=\s|$)/, '$1\\$2')
    .replace(/^(\s*)([>+=-])/, '$1\\$2')
    .replace(/^(\s*\d+)([.)])(?=\s|$)/, '$1\\$2');
}

function indent(text: string, n = 4): string {
  const pad = ' '.repeat(n);
  return text
    .split('\n')
    .map((l) => (l ? pad + l : l))
    .join('\n');
}

function quote(text: string): string {
  return text
    .split('\n')
    .map((l) => (l ? '> ' + l : '>'))
    .join('\n');
}

function joinBlocks(bs: Block[]): string {
  let out = '';
  let prevList = false;
  let useAlt = false;
  bs.forEach((b, i) => {
    if (i > 0) out += '\n\n';
    // two lists in a row would merge in Markdown: switch the marker style of the second
    useAlt = b.kind === 'list' && prevList ? !useAlt : false;
    out += useAlt && b.alt ? b.alt : b.text;
    prevList = b.kind === 'list';
  });
  return out;
}

/** Text that Writerside would read as a variable reference (e.g. "%20Access%" in a URL). */
const VAR_LIKE = /%[\w.-]+%/;
const IGNORE_VARS = '{ignore-vars="true"}';

const ADMON_STYLE: Record<string, string> = {
  NOTE: 'note', IMPORTANT: 'note', EXAMPLE: 'note', TIP: '', WARNING: 'warning', CAUTION: 'warning',
};

// ---------------------------------------------------------------------------

export class FlareWritersideConverter {
  private used = new Set<string>();
  private warnings: string[] = [];
  private docTitle: string | null = null;
  private lastHeading = 0;
  private lastSection = 0;
  private emittedIds = new Set<string>();

  constructor(private env: WritersideEnv) {}

  /** instance="…" value for an element whose conditions are kept. */
  private filterOf(el: Element): string | undefined {
    const mark = el.attribs['data-flare-cond'];
    return mark ? this.env.instanceFilter?.(mark) : undefined;
  }

  convert(body: Element): WritersideResult {
    const ctx: Ctx = { nested: false, table: false, dropDepth: 0 };
    const blocks = this.blocks(body.children, ctx);
    const title = this.docTitle || esc(this.env.fallbackTitle || 'Untitled');
    if (!this.docTitle && blocks[0]?.kind === 'para' && blocks[0].text.trim().toLowerCase() === title.trim().toLowerCase())
      blocks.shift();
    const bodyText = joinBlocks(blocks);
    const wrapped = this.env.snippetFile ? `<snippet id="${attr(this.env.snippetFile.id)}">\n\n${bodyText}\n\n</snippet>` : bodyText;
    const md = (`# ${title}\n` + (wrapped ? '\n' + wrapped + '\n' : '')).replace(/[ \t]+$/gm, '');
    return { md, title, usedVariables: this.used, warnings: this.warnings };
  }

  // -------------------------------------------------------------------------
  // blocks

  private blocks(nodes: AnyNode[], ctx: Ctx): Block[] {
    if (!ctx.nested && !ctx.xmlChapters && this.contentAfterDropdown(nodes)) ctx = { ...ctx, xmlChapters: true };
    const out: Block[] = [];
    let run: AnyNode[] = [];
    const flush = () => {
      if (!run.length) return;
      const t = this.para(run, ctx);
      run = [];
      if (t) out.push({ kind: 'para', text: t });
    };
    for (const n of nodes) {
      if (isText(n)) {
        run.push(n);
        continue;
      }
      if (!isEl(n) || isDropped(n)) continue;
      if (isBlock(n)) {
        flush();
        const filter = this.filterOf(n);
        const bs = this.block(n, ctx);
        if (filter && bs.length)
          out.push({ kind: 'block', text: `<if instance="${attr(filter)}">\n\n${joinBlocks(bs)}\n\n</if>`, cond: { filter, inner: bs } });
        else out.push(...bs);
      } else run.push(n);
    }
    flush();
    // a paragraph that only says "Note:" turns the following block into a note
    const res: Block[] = [];
    for (let i = 0; i < out.length; i++) {
      const b = out[i];
      if (b.kind !== 'label') {
        res.push(b);
        continue;
      }
      const next = out[i + 1];
      if (!next || next.kind === 'label') continue;
      // "Note:" before conditional content: the whole box is conditional (no empty box where it is left out)
      if (next.cond) {
        const box = this.admonition(b.admon!, next.cond.inner, b.label);
        res.push({ kind: 'block', text: `<if instance="${attr(next.cond.filter)}">\n\n${box.text}\n\n</if>` });
      } else res.push(this.admonition(b.admon!, [next], b.label));
      i++;
    }
    return res;
  }

  /** Is there normal content (not a dropdown or heading) after the first dropdown in this list of nodes? */
  private contentAfterDropdown(nodes: AnyNode[]): boolean {
    const isDrop = (n: AnyNode) => isEl(n) && (n.tagName === 'madcap:dropdown' || (n.tagName === 'madcap:expanding' && isBlock(n)));
    const first = nodes.findIndex(isDrop);
    if (first < 0) return false;
    return nodes.slice(first + 1).some((n) => {
      if (isText(n)) return !isWsText(n);
      if (!isEl(n) || isDropped(n) || isDrop(n)) return false;
      if (/^h[1-6]$/.test(n.tagName)) return false;
      return true;
    });
  }

  private block(el: Element, ctx: Ctx): Block[] {
    const t = el.tagName;
    if (/^h[1-6]$/.test(t)) return this.heading(el, ctx);
    switch (t) {
      case 'p':
        return this.paragraph(el, ctx);
      case 'ol':
      case 'ul':
        return this.list(el, ctx);
      case 'dl':
        return this.dlist(el, ctx);
      case 'table':
        return this.table(el, ctx);
      case 'pre':
        return this.code(rawText(el.children), (classes(el).join(' ').match(/(?:language|lang)-([\w+#-]+)/) || [])[1] || '', '');
      case 'blockquote': {
        const inner = joinBlocks(this.blocks(el.children, { ...ctx, nested: true }));
        return inner ? [{ kind: 'block', text: quote(inner) + '\n{style="quote"}' }] : [];
      }
      case 'hr':
        return [{ kind: 'block', text: '---' }];
      case 'madcap:pagebreak':
        return [];
      case 'madcap:equation': {
        const { tex } = equationTex(el);
        if (tex === undefined) break;
        return [{ kind: 'block', text: '```tex\n' + tex + '\n```' }];
      }
      case 'figure':
        return this.figure(el, ctx);
      case 'madcap:dropdown': {
        const head = findChild(el, 'madcap:dropdownhead');
        const body = findChild(el, 'madcap:dropdownbody');
        if (!head && !body) return this.blocks(el.children, ctx);
        const hot = head ? findChild(head, 'madcap:dropdownhotspot') ?? head : undefined;
        return this.chapter(hot ? hot.children : [], body ? body.children : [], ctx);
      }
      case 'madcap:expanding': {
        const head = findChild(el, 'madcap:expandinghead');
        const body = findChild(el, 'madcap:expandingbody');
        return this.chapter(head ? head.children : [], body ? body.children : el.children, ctx);
      }
      case 'madcap:codesnippet': {
        const { code, lang, caption } = codeSnippetInfo(el);
        return this.code(code, lang, caption ? this.para(caption.children, ctx) : '');
      }
      case 'madcap:glossaryproxy':
        return this.glossary(el, ctx);
      case 'div':
        return this.div(el, ctx);
      case 'flare:snippet': {
        const src = el.attribs['data-src'];
        const ref = !ctx.nested && src ? this.env.snippetRef?.(src) : undefined;
        if (!ref) return this.blocks(el.children, ctx);
        ref.used.forEach((v) => this.used.add(v));
        return [{ kind: 'block', text: `<include from="${attr(ref.file)}" element-id="${attr(ref.id)}"/>` }];
      }
    }
    if (isVideo(el)) return this.video(el);
    return this.withId(el, this.blocks(el.children, ctx));
  }

  /** Writerside IDs are attributes of a block: `{id="x"}` on the line after it. */
  private withId(el: Element, bs: Block[]): Block[] {
    const id = el.attribs?.id ? this.newId(el.attribs.id) : '';
    if (!id || !bs.length) return bs;
    bs[0] = { ...bs[0], text: bs[0].text + `\n{id="${attr(id)}"}` };
    return bs;
  }

  private newId(name: string): string {
    const id = this.env.anchorFor(this.env.docPath, name);
    if (this.emittedIds.has(id)) return '';
    this.emittedIds.add(id);
    return id;
  }

  private admonition(type: string, blocks: Block[], label?: string): Block {
    let title = labelTitle(label);
    if (!title && type === 'EXAMPLE') title = (label || 'Example').replace(/:$/, '');
    let inner = joinBlocks(blocks);
    if (title) inner = `**${esc(title)}**\n\n${inner}`;
    const style = ADMON_STYLE[type] ?? 'note';
    return { kind: 'block', text: quote(inner) + (style ? `\n{style="${style}"}` : '') };
  }

  private paragraph(el: Element, ctx: Ctx): Block[] {
    const kids = el.children;
    const type = admonOf(el);
    if (kids.some((c) => isEl(c) && !isDropped(c) && isBlock(c))) {
      const inner = this.withId(el, this.blocks(kids, type ? { ...ctx, nested: true } : ctx));
      if (!inner.length) return [];
      return type ? [this.admonition(type, inner)] : inner;
    }
    const pLab = paragraphLabel(el);
    if (pLab) return [{ kind: 'label', text: '', admon: pLab.type, label: pLab.text }];
    const lab = splitLabel(kids);
    if (lab) {
      const text = this.para(lab.rest, ctx);
      if (!text) return [{ kind: 'label', text: '', admon: lab.type, label: lab.text }];
      return [this.admonition(lab.type, [{ kind: 'para', text }], lab.text)];
    }
    const meaningful = kids.filter((k) => !(isText(k) && isWsText(k)) && !(isEl(k) && (k.tagName === 'br' || isDropped(k))));
    let b: Block | null = null;
    if (meaningful.length === 1 && isEl(meaningful[0]) && meaningful[0].tagName === 'img') {
      const img = this.image(meaningful[0], true);
      const filter = this.filterOf(meaningful[0]);
      if (img) b = { kind: 'block', text: filter ? `<if instance="${attr(filter)}">\n\n${img}\n\n</if>` : img };
    } else {
      const text = this.para(kids, ctx);
      if (text) b = { kind: 'para', text };
    }
    if (!b) return [];
    const withId = this.withId(el, [b]);
    return type ? [this.admonition(type, withId)] : withId;
  }

  private div(el: Element, ctx: Ctx): Block[] {
    let type = admonOf(el);
    if (!type) return this.withId(el, this.blocks(el.children, ctx));
    const taken = takeContainerLabel(el, type);
    type = taken.type;
    const inner = this.blocks(el.children, { ...ctx, nested: true });
    if (!inner.length) return [];
    return this.withId(el, [this.admonition(type, inner, taken.label || undefined)]);
  }

  private heading(el: Element, ctx: Ctx): Block[] {
    const tagLevel = Number(el.tagName[1]);
    const anchors: string[] = [];
    if (el.attribs.id) anchors.push(el.attribs.id);
    const text = this.para(el.children, { ...ctx, anchors, oneLine: true }).replace(/\\\n/g, ' ');
    const ids = anchors.map((a) => this.newId(a)).filter(Boolean);
    if (!ctx.nested && tagLevel === 1 && this.docTitle === null && text) {
      this.docTitle = text;
      return [];
    }
    if (!text) return [];
    if (ctx.nested) return [{ kind: 'para', text: `**${text}**` + (ids[0] ? `\n{id="${attr(ids[0])}"}` : '') }];
    let level = tagLevel === 1 ? 1 : tagLevel - 1;
    level = Math.min(level, this.lastSection + 1, 5);
    this.lastSection = this.lastHeading = level;
    return [{ kind: 'block', text: `${'#'.repeat(level + 1)} ${text}${ids[0] ? ` {id="${attr(ids[0])}"}` : ''}` }];
  }

  /** Dropdown → chapter (collapsible by default); inside lists/tables/boxes → bold title + content. */
  private chapter(headNodes: AnyNode[], bodyNodes: AnyNode[], ctx: Ctx): Block[] {
    const anchors: string[] = [];
    const title = this.para(headNodes, { ...ctx, anchors, oneLine: true }).replace(/\\\n/g, ' ') || 'Details';
    const ids = anchors.map((a) => this.newId(a)).filter(Boolean);
    const depth = ctx.dropDepth;
    if (ctx.nested) {
      const head: Block = { kind: 'para', text: `**${title}**` + (ids[0] ? `\n{id="${attr(ids[0])}"}` : '') };
      return [head, ...this.blocks(bodyNodes, { ...ctx, dropDepth: depth + 1 })];
    }
    if (ctx.xmlChapters) {
      // <chapter> with Markdown content (blank lines around it) ends exactly where the dropdown ends
      const plain = rawText(headNodes).replace(/[\s\u00a0]+/g, ' ').trim() || 'Details';
      // generated ids in ASCII like the topic file names (ä → ae …), they end up in URLs
      const id = ids[0] || this.newId(slug(plain) || 'chapter');
      const open = `<chapter title="${attr(plain)}"${id ? ` id="${attr(id)}"` : ''}${this.env.collapsible !== false ? ' collapsible="true"' : ''}>`;
      const inner = joinBlocks(this.blocks(bodyNodes, { ...ctx, dropDepth: depth + 1 }));
      return [{ kind: 'block', text: inner ? `${open}\n\n${inner}\n\n</chapter>` : `${open}\n</chapter>` }];
    }
    const level = Math.min(this.lastHeading + 1 + depth, this.lastSection + 1, 5);
    this.lastSection = level;
    const attrs: string[] = [];
    if (ids[0]) attrs.push(`id="${attr(ids[0])}"`);
    if (this.env.collapsible !== false) attrs.push('collapsible="true"');
    const head: Block = { kind: 'block', text: `${'#'.repeat(level + 1)} ${title}${attrs.length ? ` {${attrs.join(' ')}}` : ''}` };
    return [head, ...this.blocks(bodyNodes, { ...ctx, dropDepth: depth + 1 })];
  }

  // -------------------------------------------------------------------------
  // lists

  private list(el: Element, ctx: Ctx): Block[] {
    const ordered = el.tagName === 'ol';
    const { items, pre } = listItems(el);
    const out: Block[] = pre.length ? this.blocks(pre, ctx) : [];
    if (!items.length) return out;
    const sub: Ctx = { ...ctx, nested: true, b: false, i: false };

    let start = parseInt(el.attribs.start || '', 10) || 1;
    const attrs: string[] = [];
    if (ordered) {
      const style = listStyleType(el);
      if (style === 'lower-alpha' || style === 'upper-alpha') attrs.push('type="alpha-lower"');
      else if (style === 'none') attrs.push('type="none"');
      if (style === 'upper-alpha' || style === 'lower-roman' || style === 'upper-roman')
        this.warnings.push(`List style ${style} is not available in Writerside; using ${style === 'upper-alpha' ? 'alpha-lower' : 'decimal'}.`);
      if (start !== 1) attrs.push(`start="${start}"`);
    } else if (listStyleType(el) === 'none') attrs.push('type="none"');

    const render = (alt: boolean) =>
      items
        .map(({ li, nodes }, k) => {
          const bs = this.withId(li, this.blocks(nodes, sub));
          const marker = ordered ? `${start + k}${alt ? ')' : '.'}` : alt ? '*' : '-';
          // content column: 4, or more for wide markers ("100. ")
          const w = Math.max(4, marker.length + 1);
          let principal = '';
          let rest = bs;
          if (bs[0]?.kind === 'para') {
            principal = bs[0].text;
            rest = bs.slice(1);
          }
          let s = `${marker} ${principal}`.trimEnd();
          if (!principal && rest.length) {
            // the item starts with an image, box, code block, table …: on the marker line,
            // content column 4 like the indented blocks (a blank line after an empty
            // marker would end the item)
            s = `${marker} `.padEnd(w) + rest[0].text;
            rest = rest.slice(1);
          }
          // continuation lines of the first block belong to the item
          s = s.replace(/\n/g, '\n' + ' '.repeat(w)).replace(/\n +\n/g, '\n\n');
          rest.forEach((b, i) => {
            const glue = b.kind === 'list' && i === 0 && principal ? '\n' : '\n\n';
            s += glue + indent(b.text, w);
          });
          return s;
        })
        .join('\n');
    if (items.some(({ li }) => this.filterOf(li))) {
      // kept conditions on list items: a Markdown list cannot carry them, the XML list can
      const type = ordered ? (attrs.find((a) => a.startsWith('type=')) ?? 'type="decimal"') : attrs.find((a) => a.startsWith('type=')) ?? '';
      const startAttr = attrs.find((a) => a.startsWith('start='));
      const lines = [`<list${type ? ' ' + type : ''}${startAttr ? ' ' + startAttr : ''}>`];
      for (const { li, nodes } of items) {
        const filter = this.filterOf(li);
        const inner = joinBlocks(this.withId(li, this.blocks(nodes, sub)));
        lines.push(`<li${filter ? ` instance="${attr(filter)}"` : ''}>`, '', inner, '', '</li>');
      }
      lines.push('</list>');
      out.push({ kind: 'block', text: lines.join('\n') });
      return out;
    }
    const withAttrs = (t: string) => (attrs.length ? `${t}\n\n{${attrs.join(' ')}}` : t);
    // ids rendered once: render the alternative first without side effects is not possible,
    // so the alternative is derived from the text by swapping the top-level markers
    const text = render(false);
    const alt = text
      .split('\n')
      .map((l) => (ordered ? l.replace(/^(\d+)\./, '$1)') : l.replace(/^- /, '* ')))
      .join('\n');
    out.push({ kind: 'list', text: withAttrs(text), alt: withAttrs(alt) });
    return out;
  }

  private dlist(el: Element, ctx: Ctx): Block[] {
    const lines: string[] = [];
    let term: string | null = null;
    for (const c of el.children) {
      if (!isEl(c)) continue;
      if (c.tagName === 'dt') term = this.para(c.children, { ...ctx, oneLine: true }).replace(/\\\n/g, ' ');
      else if (c.tagName === 'dd') {
        lines.push(this.defItem(term ?? '', this.blocks(c.children, { ...ctx, nested: true })));
        term = null;
      }
    }
    return lines.length ? [{ kind: 'block', text: lines.join('\n\n') }] : [];
  }

  private defItem(term: string, bs: Block[]): string {
    let s = `${term}\n:`;
    bs.forEach((b, k) => {
      s += k === 0 ? ' ' + b.text.replace(/\n/g, '\n  ') : '\n\n' + indent(b.text, 2);
    });
    return s;
  }

  private glossary(el: Element, ctx: Ctx): Block[] {
    const dropped = this.env.conditionMark ? () => false : conditionFilter(this.env);
    const entries = (this.env.glossary ?? [])
      .filter((e) => !dropped(e.conditions))
      .sort((a, b) => a.terms[0].localeCompare(b.terms[0], undefined, { sensitivity: 'base' }));
    if (!entries.length) return [];
    const headings = /mc-glossary-headings\s*:\s*true/i.test(el.attribs.style || '');
    const out: Block[] = [];
    let letter = '';
    let group: string[] = [];
    const flush = () => {
      if (group.length) out.push({ kind: 'block', text: group.join('\n\n') });
      group = [];
    };
    for (const e of entries) {
      const L = e.terms[0].charAt(0).toUpperCase();
      if (headings && L !== letter) {
        flush();
        letter = L;
        out.push({ kind: 'block', text: `${'#'.repeat(Math.min(this.lastHeading + 2, 6))} ${esc(L)}` });
      }
      const $ = parseHtml(`<body>${e.definitionHtml}</body>`);
      const bs = this.blocks(($('body').get(0) as Element).children, { ...ctx, nested: true });
      const mark = this.env.conditionMark?.(e.conditions);
      const filter = mark ? this.env.instanceFilter?.(mark) : undefined;
      const item = this.defItem(esc(e.terms.join(', ')), bs);
      if (filter) {
        // a conditional entry stands on its own between the others
        flush();
        out.push({ kind: 'block', text: `<if instance="${attr(filter)}">\n\n${item}\n\n</if>` });
      } else group.push(item);
    }
    flush();
    return out;
  }

  // -------------------------------------------------------------------------
  // tables

  private table(el: Element, ctx: Ctx): Block[] {
    const m = tableModel(el);
    if (!m) return [];
    const caption = m.caption ? this.para(m.caption.children, ctx) : '';
    const cellCtx: Ctx = { ...ctx, nested: true };
    const cells = m.rows.map((r) => r.cells.map((c) => ({ c, bs: this.blocks(c.children, { ...cellCtx, table: true }) })));
    const rowFilters = m.rows.map((r) => this.filterOf(r.tr));
    const simple =
      rowFilters.every((f) => !f) &&
      m.hasHeader &&
      m.rows.every((r) => r.cells.every((c) => span(c, 'colspan') === 1 && span(c, 'rowspan') === 1)) &&
      cells.every((r) => r.length === m.colCount) &&
      cells.every((r) => r.every(({ bs }) => bs.length === 0 || (bs.length === 1 && bs[0].kind === 'para' && !bs[0].text.includes('\n')))) &&
      // a "|" in inline code would split the cell: such tables become <table>
      cells.every((r) => r.every(({ bs }) => !bs.length || !/(^|[^\\])\|/.test(bs[0].text)));
    const out: Block[] = [];
    if (caption) out.push({ kind: 'para', text: `**${caption}**` });
    if (simple) {
      // text is already escaped (| → \|)
      const row = (r: { bs: Block[] }[]) => '| ' + r.map(({ bs }) => bs[0]?.text ?? '').join(' | ') + ' |';
      const lines = [row(cells[0]), '|' + ' --- |'.repeat(m.colCount), ...cells.slice(1).map(row)];
      out.push({ kind: 'block', text: lines.join('\n') });
      return out;
    }
    // Writerside <table>: Markdown inside cells needs blank lines around it
    const style = m.hasHeader ? 'header-row' : 'none';
    const lines = [`<table style="${style}">`];
    m.rows.forEach((r, ri) => {
      lines.push(rowFilters[ri] ? `<tr instance="${attr(rowFilters[ri]!)}">` : '<tr>');
      r.cells.forEach((c, ci) => {
        const cs = span(c, 'colspan');
        const rs = span(c, 'rowspan');
        const a = (cs > 1 ? ` colspan="${cs}"` : '') + (rs > 1 ? ` rowspan="${rs}"` : '');
        const bs = cells[ri][ci].bs;
        if (!bs.length) lines.push(`<td${a}></td>`);
        else lines.push(`<td${a}>`, '', joinBlocks(bs), '', '</td>');
      });
      lines.push('</tr>');
    });
    lines.push('</table>');
    out.push({ kind: 'block', text: lines.join('\n') });
    return out;
  }

  // -------------------------------------------------------------------------
  // code, media

  private code(code: string, lang: string, title: string): Block[] {
    code = code.replace(/\r\n?/g, '\n').replace(/^[ \t]*\n/, '').replace(/\s+$/, '');
    if (!code) return [];
    let fence = '```';
    while (code.includes(fence)) fence += '`';
    const out: Block[] = [];
    if (title) out.push({ kind: 'para', text: `**${title}**` });
    out.push({ kind: 'block', text: `${fence}${lang}\n${code}\n${fence}` + (VAR_LIKE.test(code) ? '\n' + IGNORE_VARS : '') });
    return out;
  }

  private video(el: Element): Block[] {
    const src = videoSource(el);
    if (!src) return [];
    const yt = src.match(/(?:youtube(?:-nocookie)?\.com\/(?:embed\/|watch\?v=)|youtu\.be\/)([\w-]{6,})/);
    if (yt) return [{ kind: 'block', text: `<video src="https://youtu.be/${yt[1]}"/>` }];
    if (isExternalUrl(src)) return [{ kind: 'block', text: `<video src="${xml(src)}"/>` }];
    const name = this.env.mediaNameFor(src);
    if (this.env.checkMedia && !existsSync(fsPath(src))) return [{ kind: 'block', text: this.missingMedia(src, 'Video') }];
    return [{ kind: 'block', text: `<video src="${xml(name)}"/>` }];
  }

  /**
   * A picture or video the Flare source points to but that does not exist (e.g. outside
   * the project): Writerside would stop with VIS001, so it is kept as a comment.
   */
  private missingMedia(src: string, kind: string, alt = ''): string {
    const rel = relPosix(dirname(this.env.docPath), src);
    this.warnings.push(`${kind} not found, left as a comment: ${rel}`);
    const note = `${kind} not found in the Flare project: ${rel}${alt ? ` (${alt})` : ''}`;
    return `<!-- ${note.replace(/--+/g, '-')} -->`;
  }

  private figure(el: Element, ctx: Ctx): Block[] {
    const cap = findChild(el, 'figcaption');
    const img = el.children.find((c): c is Element => isEl(c) && c.tagName === 'img');
    if (!img) return this.blocks(el.children.filter((c) => c !== cap), ctx);
    const caption = cap ? rawText(cap.children).replace(/\s+/g, ' ').trim() : '';
    const text = this.image(img, true, caption);
    return text ? [{ kind: 'block', text }] : [];
  }

  private image(el: Element, block: boolean, caption = ''): string {
    const src = el.attribs.src;
    if (!src || src.startsWith('data:')) return '';
    const target = isExternalUrl(src) ? src : this.env.mediaNameFor(src);
    if (this.env.checkMedia && !isExternalUrl(src) && !existsSync(fsPath(src))) return this.missingMedia(src, 'Image', imageAlt(el, src));
    const alt = esc(imageAlt(el, src));
    const size = imageSize(el, src, this.env.imageClassSizes, isExternalUrl(src) ? undefined : imageDimensions);
    const attrs: string[] = [];
    if (size.width) attrs.push(`width="${size.width.replace('%', '')}"`);
    else if (size.height) attrs.push(`height="${size.height}"`);
    // Writerside renders images wider than 32 px as blocks; keep small icons in the line
    const w = Number(size.width);
    if (!block && w > 32 && w <= 100) attrs.push('style="inline"');
    if (caption) attrs.push(`caption="${attr(caption)}"`);
    const url = target.replace(/ /g, '%20').replace(/\(/g, '%28').replace(/\)/g, '%29');
    return `![${alt}](${url})${attrs.length ? `{ ${attrs.join(' ')} }` : ''}`;
  }

  // -------------------------------------------------------------------------
  // inline

  private para(nodes: AnyNode[], ctx: Ctx): string {
    let s = this.inline(nodes, ctx);
    s = s.replace(/[ \t]+/g, ' ').replace(/ ?\u0000 ?/g, '\u0000').replace(/\u0000+/g, '\u0000');
    s = s.replace(/^[ \u0000]+|[ \u0000]+$/g, '');
    if (!s) return '';
    return s
      .split('\u0000')
      .map((l) => escapeLineStart(l.trim()))
      .join('\\\n');
  }

  private inline(nodes: AnyNode[], ctx: Ctx): string {
    let s = '';
    for (const n of nodes) s += this.inlineNode(n, ctx);
    return s;
  }

  private wrap(mark: string, inner: string): string {
    const m = inner.match(/^([ \u0000]*)([\s\S]*?)([ \u0000]*)$/)!;
    if (!m[2]) return m[1] || m[3] ? ' ' : '';
    return m[1] + mark + m[2] + mark + m[3];
  }

  private inlineNode(n: AnyNode, ctx: Ctx): string {
    if (isText(n)) return esc(n.data);
    if (n.type === 'cdata') return esc(rawText([n]));
    if (!isEl(n) || isDropped(n)) return '';
    const filter = this.filterOf(n);
    if (filter) {
      const out = this.inlineEl(n, ctx);
      if (!out.trim()) return out;
      if (ctx.oneLine || ctx.inLink) {
        this.warnings.push(`Conditional text kept without condition (${filter}) in a title, term or link text: ${rawText([n]).trim().slice(0, 60)}`);
        return out;
      }
      return `<if instance="${attr(filter)}">${out}</if>`;
    }
    return this.inlineEl(n, ctx);
  }

  private inlineEl(n: Element, ctx: Ctx): string {
    const t = n.tagName;
    if (n.attribs.id && t !== 'a') this.inlineAnchor(n.attribs.id, ctx);
    switch (t) {
      case 'br':
        return '\u0000';
      case 'i':
      case 'em':
      case 'cite':
      case 'dfn':
      case 'var':
        return ctx.i ? this.inline(n.children, ctx) : this.wrap('*', this.inline(n.children, { ...ctx, i: true }));
      case 'b':
      case 'strong':
        return ctx.b ? this.inline(n.children, ctx) : this.wrap('**', this.inline(n.children, { ...ctx, b: true }));
      case 'code':
      case 'tt':
      case 'samp':
        return this.mono(n);
      case 'kbd':
        return this.kbd(n);
      case 'sub':
      case 'sup': {
        // Writerside has no <sub>/<sup>: <format style="subscript|superscript">
        const inner = this.inline(n.children, ctx).trim();
        return inner ? `<format style="${n.tagName === 'sub' ? 'subscript' : 'superscript'}">${inner}</format>` : '';
      }
      case 'madcap:equation': {
        const { tex } = equationTex(n);
        if (tex === undefined) return this.inline(n.children, ctx);
        return '$' + tex.replace(/\s*\n\s*/g, ' ') + '$';
      }
      case 's':
      case 'strike':
      case 'del':
        return this.wrap('~~', this.inline(n.children, ctx));
      case 'img':
        return this.image(n, false);
      case 'a':
        return this.anchorOrLink(n, ctx);
      case 'madcap:xref':
        return this.link(n, ctx);
      case 'madcap:variable':
        return this.variable(n);
      case 'madcap:footnote': {
        const inner = this.inline(n.children, ctx).replace(/\u0000/g, ' ').trim();
        return inner ? ` (${inner})` : '';
      }
      case 'madcap:expanding': {
        const head = findChild(n, 'madcap:expandinghead');
        const body = findChild(n, 'madcap:expandingbody');
        return this.inline(head ? head.children : [], ctx) + ' ' + this.inline(body ? body.children : [], ctx);
      }
      case 'madcap:popup':
      case 'madcap:textpopup': {
        const head = n.children.find((c): c is Element => isEl(c) && /head$/.test(c.tagName));
        return this.inline(head ? head.children : n.children, ctx);
      }
      case 'object':
      case 'embed':
        if (/\.(png|jpe?g|gif|svg|webp)$/i.test(n.attribs.data || n.attribs.src || ''))
          return this.image({ ...n, attribs: { ...n.attribs, src: n.attribs.data || n.attribs.src } } as unknown as Element, false);
        return '';
      case 'span': {
        const cls = classes(n).map((c) => c.toLowerCase());
        if (cls.some((c) => c === 'keyboard' || c === 'kbd')) return this.kbd(n);
        if (cls.some((c) => /^(inline)?code$|^codeinline$|^mono/.test(c))) return this.mono(n);
        return this.inline(n.children, ctx);
      }
    }
    return this.inline(n.children, ctx);
  }

  /** Writerside has no inline anchors: an anchor inside a paragraph is ignored (warning). */
  private inlineAnchor(name: string, ctx: Ctx) {
    if (ctx.anchors) ctx.anchors.push(name);
    else this.warnings.push(`Anchor "${name}" inside a paragraph has no Writerside equivalent; links to it point to the topic.`);
  }

  private mono(n: Element): string {
    // kept conditions inside code: one code span per part, the conditional part in <if>
    if (n.children.some((c) => isEl(c) && this.filterOf(c))) {
      return n.children
        .map((c) => {
          const part = this.monoText(rawText([c]));
          const filter = isEl(c) ? this.filterOf(c) : undefined;
          return filter && part.trim() ? `<if instance="${attr(filter)}">${part}</if>` : part;
        })
        .join('');
    }
    return this.monoText(rawText(n.children));
  }

  private monoText(text: string): string {
    const raw = text.replace(/[\s ]+/g, ' ');
    const m = raw.match(/^( *)(.*?)( *)$/)!;
    if (!m[2]) return raw ? ' ' : '';
    let fence = '`';
    while (m[2].includes(fence)) fence += '`';
    const pad = m[2].startsWith('`') || m[2].endsWith('`') ? ' ' : '';
    return `${m[1]}${fence}${pad}${m[2]}${pad}${fence}${VAR_LIKE.test(m[2]) ? IGNORE_VARS : ''}${m[3]}`;
  }

  private kbd(n: Element): string {
    const raw = rawText(n.children).replace(/[\s ]+/g, ' ').trim();
    return raw ? `<shortcut>${xml(raw)}</shortcut>` : '';
  }

  private variable(n: Element): string {
    const name = (n.attribs.name || '').trim();
    if (/^system\./i.test(name)) {
      if (/title/i.test(name)) return esc(this.env.titleFor?.(this.env.docPath) ?? '');
      return '';
    }
    if (!this.env.variables.has(name)) {
      this.warnings.push(`Unknown variable ${name}`);
      return esc(rawText(n.children) || name);
    }
    this.used.add(name);
    return `%${this.env.varName(name)}%`;
  }

  private anchorOrLink(n: Element, ctx: Ctx): string {
    const name = n.attribs.name || (!n.attribs.href ? n.attribs.id : undefined);
    if (name) this.inlineAnchor(name, ctx);
    if (n.attribs.href) return this.link(n, ctx);
    return this.inline(n.children, ctx);
  }

  private link(n: Element, ctx: Ctx): string {
    const href = (n.attribs.href || '').trim();
    let text = this.inline(n.children, { ...ctx, anchors: undefined, inLink: true }).replace(/\u0000/g, ' ').trim();
    const lead = /^\s/.test(rawText(n.children)) ? ' ' : '';
    const trail = /\s$/.test(rawText(n.children)) ? ' ' : '';
    if (!href || /^javascript:/i.test(href) || ctx.inLink) return lead + text + trail;
    const gen = (p: string, a?: string) => {
      const g = n.tagName === 'madcap:xref' ? this.env.xrefTextFor?.(p, a) : undefined;
      if (g) text = esc(g);
    };
    let target: string;
    if (href.startsWith('#')) {
      const name = safeDecodeUri(href.slice(1));
      gen(this.env.docPath, name);
      target = '#' + this.env.anchorFor(this.env.docPath, name);
    } else if (isExternalUrl(href)) {
      target = href;
    } else {
      const hashAt = href.indexOf('#');
      const p = hashAt >= 0 ? href.slice(0, hashAt) : href;
      const frag = hashAt >= 0 ? safeDecodeUri(href.slice(hashAt + 1)) : '';
      const ext = extname(p).toLowerCase();
      if (ext === '.htm' || ext === '.html') {
        gen(p, frag || undefined);
        if (!text) text = esc(this.env.titleFor?.(p) ?? '');
        if (p === this.env.docPath) {
          if (!frag) return lead + text + trail;
          target = '#' + this.env.anchorFor(p, frag);
        } else {
          const file = this.env.topicFileFor(p);
          if (!file) return lead + text + trail; // not part of the output
          target = file + (frag ? '#' + this.env.anchorFor(p, frag) : '');
        }
      } else {
        // a downloadable file: kept next to the images
        target = this.env.mediaNameFor(p);
      }
    }
    const url = target.replace(/ /g, '%20').replace(/\(/g, '%28').replace(/\)/g, '%29');
    return `${lead}[${text}](${url})${VAR_LIKE.test(url) ? IGNORE_VARS : ''}${trail}`;
  }
}

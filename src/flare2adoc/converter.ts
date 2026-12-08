/**
 * Flare topic DOM → AsciiDoc.
 *
 * Design notes
 * - Block structure is produced as a list of `Block`s; joining is done by the
 *   caller, so list items can attach blocks with `+` continuations.
 * - Inline formatting is emitted as private-use sentinels and resolved per
 *   paragraph in `finalize()`, which picks constrained (`*x*`) or unconstrained
 *   (`**x**`) marks by looking at the neighbouring characters.
 * - Literal text characters that have a meaning in AsciiDoc are also kept as
 *   sentinels until `finalize()`, which escapes them only when needed.
 * - Malformed Flare lists (<p>/<ol> as direct children of <ol>) are attached to
 *   the preceding <li>, the way browsers (and Flare's output) render them.
 */
import { basename, dirname, extname, posix } from 'path';
import type { AnyNode, Element } from 'domhandler';
import {
  attrNameFor,
  classes,
  imageDimensions,
  isEl,
  isExternalUrl,
  isText,
  isWsText,
  rawText,
  relPosix,
  safeDecodeUri,
  styleProp,
} from './util.js';
import { isExcludedBy, parseHtml } from './preprocess.js';
import type { GlossaryEntry, ImageSize } from './project.js';

export interface ConvertEnv {
  /** Absolute path of the source topic. */
  docPath: string;
  /** Folder whose layout is mirrored in the output (usually <project>/Content). */
  contentRoot: string;
  /** Output path of this document, relative to the output root (posix). */
  outDocRel: string;
  variables: Map<string, string>;
  /** Substitute variable values instead of emitting {attribute} references. */
  inlineVariables?: boolean;
  topicIdFor(absTopic: string): string;
  anchorFor(absTopic: string, name: string): string;
  titleFor?(absTopic: string): string | undefined;
  /**
   * Text Flare would generate for a MadCap:xref ({paratext}): the target topic's
   * title, or the text of the paragraph holding the anchor.
   */
  xrefTextFor?(absTopic: string, anchor?: string): string | undefined;
  /** Keep dropdowns as collapsible blocks instead of turning their titles into headings. */
  collapsible?: boolean;
  /** Image sizes from the project stylesheets, by lower-cased class name. */
  imageClassSizes?: Map<string, ImageSize>;
  /** Glossary entries for MadCap:glossaryProxy. */
  glossary?: GlossaryEntry[];
  excludeConditions?: string[];
  fallbackTitle?: string;
  /**
   * Book mode: the topic becomes part of one combined book document located at
   * the output root. Paths are then relative to the root, links to topics of the
   * same book become internal references, and the variables include is left to
   * the book. Default (false): a standalone topic with paths relative to itself.
   */
  book?: boolean;
  /**
   * Output path (relative to the output root, posix) of another topic, when the
   * output files are named differently from the sources (renameFiles).
   */
  outRelFor?(absTopic: string): string | undefined;
  /** Book mode: is this topic part of the same book? */
  inBook?(absTopic: string): boolean;
}

/** Attributes written into every document header. */
export const STANDARD_HEADER = [
  '// Display all admonitions with a font symbol & use the Apple SF-Symbols set:',
  ':icons: font',
  ':icon-set: apple',
];

export interface ConvertResult {
  adoc: string;
  title: string;
  usedVariables: Set<string>;
  /** Absolute paths of referenced local files (images, videos, downloads). */
  resources: Set<string>;
  warnings: string[];
}

type BlockKind = 'para' | 'list' | 'block' | 'label';
interface Block {
  kind: BlockKind;
  text: string;
  admon?: string;
  label?: string;
}

interface Ctx {
  ol: number;
  ul: number;
  /** Inside a list, table, admonition, … → headings become [discrete]. */
  nested: boolean;
  /** Table nesting depth (0 = not in a table). */
  table: number;
  /** List nesting depth inside the current delimited container. */
  lvl: number;
  /** Inside an open block (`--`); those cannot be nested. */
  inOpen: boolean;
  b?: boolean;
  i?: boolean;
  m?: boolean;
  /** When set, anchors are collected here instead of being emitted inline. */
  anchors?: string[];
  /** Number of enclosing dropdowns (their titles become headings one level deeper). */
  dropDepth?: number;
}

// ---------------------------------------------------------------------------
// sentinels

const I_O = '\uE000', I_C = '\uE001', B_O = '\uE002', B_C = '\uE003', M_O = '\uE004', M_C = '\uE005';
const BR = '\uE010';
const RAW_O = '\uE030', RAW_C = '\uE031';
const RB_ESC = '\uE02E';
const OPEN: Record<string, string> = { [I_O]: '_', [B_O]: '*', [M_O]: '`' };
const CLOSE: Record<string, string> = { [I_C]: '_', [B_C]: '*', [M_C]: '`' };

const LIT: Record<string, string> = {
  '*': '\uE020', _: '\uE021', '`': '\uE022', '#': '\uE023', '^': '\uE024', '~': '\uE025',
  '{': '\uE026', '+': '\uE027', '[': '\uE028', ']': '\uE029', '|': '\uE02A', '!': '\uE02B',
  '<': '\uE02C', '\\': '\uE02D',
};
const LIT_REV: Record<string, string> = Object.fromEntries(Object.entries(LIT).map(([k, v]) => [v, k]));
LIT_REV[RB_ESC] = ']';

function lit(s: string): string {
  s = s.replace(/\u00ad|\u200b/g, '').replace(/[\s\u00a0]+/g, ' ');
  let o = '';
  for (const ch of s) o += LIT[ch] ?? ch;
  return o;
}

const isWord = (c: string) => /[\p{L}\p{N}_]/u.test(c);

// ---------------------------------------------------------------------------
// element classification

const BLOCK_TAGS = new Set([
  'p', 'div', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'ol', 'ul', 'dl', 'table', 'pre', 'blockquote', 'hr',
  'figure', 'madcap:dropdown', 'madcap:codesnippet', 'madcap:pagebreak', 'madcap:glossaryproxy', 'section', 'article', 'aside',
  'header', 'footer', 'nav', 'main',
]);

const DROP_TAGS = new Set([
  'script', 'style', 'head', 'title', 'link', 'meta', 'button', 'map', 'area', 'noscript', 'xml', 'form',
  'input', 'select', 'textarea', 'svg', 'madcap:keyword', 'madcap:concept', 'madcap:tocproxy',
  'madcap:indexproxy', 'madcap:minitocproxy', 'madcap:relationshipsproxy',
  'madcap:breadcrumbsproxy', 'madcap:searchbarproxy', 'madcap:codesnippetcopybutton',
  'madcap:topictoolbarproxy', 'madcap:menuproxy', 'madcap:centralaccountproxy', 'madcap:qrcode',
  'madcap:listofproxy', 'madcap:endnotesproxy', 'madcap:conceptlink', 'madcap:keywordlink',
  'madcap:relatedtopics', 'madcap:shortcut', 'madcap:helpcontrol', 'madcap:microcontentproxy',
  'madcap:elasticsearchbarproxy', 'madcap:promotionproxy', 'madcap:feedbackproxy',
]);

const ADMON_CLASS: Record<string, string> = {
  note: 'NOTE', tip: 'TIP', hint: 'TIP', warning: 'WARNING', important: 'IMPORTANT', attention: 'IMPORTANT',
  caution: 'CAUTION', danger: 'CAUTION', example: 'EXAMPLE',
};
const LABEL_CLASS_RX = /^(note|tip|hint|warning|important|attention|caution|danger|example)indiv$/i;
const LABEL_WORDS: Record<string, string> = {
  note: 'NOTE', tip: 'TIP', hint: 'TIP', warning: 'WARNING', important: 'IMPORTANT', attention: 'IMPORTANT',
  caution: 'CAUTION', danger: 'CAUTION', example: 'EXAMPLE', hinweis: 'NOTE', tipp: 'TIP', warnung: 'WARNING',
  wichtig: 'IMPORTANT', achtung: 'WARNING', vorsicht: 'CAUTION', gefahr: 'CAUTION', beispiel: 'EXAMPLE',
};
const LABEL_TEXT_RX = new RegExp(`^(${Object.keys(LABEL_WORDS).join('|')})\\s*:$`, 'i');

const DEFAULT_OL = ['arabic', 'loweralpha', 'lowerroman', 'upperalpha', 'upperroman'];
const OL_STYLE: Record<string, string> = {
  decimal: 'arabic', '1': 'arabic', 'lower-alpha': 'loweralpha', 'lower-latin': 'loweralpha', a: 'loweralpha',
  'upper-alpha': 'upperalpha', 'upper-latin': 'upperalpha', A: 'upperalpha', 'lower-roman': 'lowerroman',
  i: 'lowerroman', 'upper-roman': 'upperroman', I: 'upperroman', 'lower-greek': 'lowergreek',
};

const LANG: Record<string, string> = {
  plaintext: '', text: '', 'c#': 'csharp', 'c++': 'cpp', 'f#': 'fsharp', 'objective-c': 'objectivec',
};

const LINE_START_RX =
  /^(?:[*.\-=]+ |\.(?=\S)|\/\/|\[(?!\[)|:[\w-]+:(?: |$)|<\d+> |\d+\. |[A-Za-z]\. |[ivxIVX]+\) |(?:NOTE|TIP|IMPORTANT|WARNING|CAUTION): |[|!]===|'''|(?:-{2,}|={4,}|\*{4,}|_{4,}|\.{4,}|\+{1,}|`{3,}|<<<)$|> |\w+::)/;

function findChild(el: Element, tag: string): Element | undefined {
  return el.children.find((c): c is Element => isEl(c) && c.tagName === tag);
}

function detach(node: AnyNode) {
  const p = node.parent;
  if (!p) return;
  const i = p.children.indexOf(node as any);
  if (i >= 0) p.children.splice(i, 1);
  if (node.prev) node.prev.next = node.next;
  if (node.next) node.next.prev = node.prev;
  node.parent = node.prev = node.next = null;
}

function delimFor(ch: string, inner: string): string {
  let max = 3;
  const rx = new RegExp(`^\\${ch}{4,}$`);
  for (const line of inner.split('\n')) if (rx.test(line)) max = Math.max(max, line.length);
  return ch.repeat(max + 1 > 4 ? max + 1 : 4);
}

/** Join sibling blocks; adjacent lists get a comment line so they stay separate. */
export function joinBlocks(bs: Block[]): string {
  let out = '';
  bs.forEach((b, i) => {
    if (i > 0) out += bs[i - 1].kind === 'list' && b.kind === 'list' ? '\n\n//-\n\n' : '\n\n';
    out += b.text;
  });
  return out;
}

function px(v: string | undefined): string | undefined {
  if (!v) return undefined;
  const m = v.trim().match(/^(\d+(?:\.\d+)?)(px|%)?$/i);
  if (!m) return undefined;
  return m[2] === '%' ? `${m[1]}%` : String(Math.round(parseFloat(m[1])));
}

function quoteAttr(s: string): string {
  s = s.replace(/]/g, '\\]');
  return /[,="]/.test(s) ? `"${s.replace(/"/g, '\\"')}"` : s;
}

// ---------------------------------------------------------------------------

export class FlareAsciiDocConverter {
  private used = new Set<string>();
  private resources = new Set<string>();
  private warnings: string[] = [];
  private raws: { kind: 'mono' | 'kbd' | 'verb'; text: string }[] = [];
  private usesKbd = false;
  private docTitle: string | null = null;
  private lastSection = 0;
  /** Level of the last real heading (h1–h6) at top level; dropdown titles go one below it. */
  private lastHeading = 0;
  private olEnd: Record<number, number> = {};
  private emittedIds = new Set<string>();
  private readonly docDir: string;

  constructor(private env: ConvertEnv) {
    this.docDir = dirname(env.docPath);
  }

  convert(body: Element): ConvertResult {
    const ctx: Ctx = { ol: 0, ul: 0, nested: false, table: 0, lvl: 0, inOpen: false };
    const blocks = this.blocks(body.children, ctx);
    const title =
      this.docTitle ||
      this.finalizeText(lit(this.env.fallbackTitle || basename(this.env.docPath, extname(this.env.docPath))));
    // A first paragraph that only repeats the title (e.g. <p class="GlossaryPrintHead">GLOSSARY</p>
    // in a topic without <h1>) would show the title twice.
    if (!this.docTitle && blocks[0]?.kind === 'para' && blocks[0].text.trim().toLowerCase() === title.trim().toLowerCase())
      blocks.shift();
    const bodyText = joinBlocks(blocks);
    const rootRel = '../'.repeat(this.env.outDocRel.split('/').length - 1);

    const h: string[] = [];
    if (this.env.book) h.push(`[#${this.env.topicIdFor(this.env.docPath)}]`);
    h.push(`= ${title}`);
    if (!this.env.book) {
      h.push(...STANDARD_HEADER);
      if (this.usesKbd) h.push(':experimental:');
      if (this.used.size && !this.env.inlineVariables) h.push(`include::${rootRel}_variables.adoc[]`);
    }

    const adoc = (h.join('\n') + '\n' + (bodyText ? '\n' + bodyText + '\n' : '')).replace(/[ \t]+$/gm, '');
    return { adoc, title, usedVariables: this.used, resources: this.resources, warnings: this.warnings };
  }

  // -------------------------------------------------------------------------
  // block level

  private isDropped(el: Element): boolean {
    const t = el.tagName;
    if (DROP_TAGS.has(t) || t.startsWith('mso:') || t.startsWith('o:')) return true;
    if (t === 'iframe' && !this.isVideo(el)) return true;
    return false;
  }

  private isVideo(el: Element): boolean {
    const t = el.tagName;
    const src = el.attribs.src || el.attribs.data || '';
    if (t === 'video') return true;
    if (t === 'object' || t === 'embed')
      return (
        'madcap:html5video' in el.attribs ||
        /\.(mp4|webm|ogg|ogv|mov|m4v)$/i.test(src) ||
        /youtube|youtu\.be|vimeo/i.test(src)
      );
    if (t === 'iframe') return /youtube|youtu\.be|vimeo/i.test(src);
    return false;
  }

  private isBlock(el: Element): boolean {
    if (BLOCK_TAGS.has(el.tagName)) return true;
    if (el.tagName === 'img' || el.tagName === 'br') return false;
    if (this.isVideo(el)) return true;
    return el.children.some((c) => isEl(c) && !this.isDropped(c) && this.isBlock(c));
  }

  private blocks(nodes: AnyNode[], ctx: Ctx): Block[] {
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
      if (!isEl(n) || this.isDropped(n)) continue;
      if (this.isBlock(n)) {
        flush();
        out.push(...this.block(n, ctx));
      } else run.push(n);
    }
    flush();
    return this.applyLabels(out);
  }

  /** A paragraph that only says "Note:" turns the following block into a NOTE. */
  private applyLabels(bs: Block[]): Block[] {
    const res: Block[] = [];
    for (let i = 0; i < bs.length; i++) {
      const b = bs[i];
      if (b.kind !== 'label') {
        res.push(b);
        continue;
      }
      const next = bs[i + 1];
      if (!next || next.kind === 'label') continue;
      res.push(this.admonition(b.admon!, [next], b.label));
      i++;
    }
    return res;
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
        return this.pre(el, ctx);
      case 'blockquote': {
        const inner = joinBlocks(this.blocks(el.children, { ...ctx, nested: true, lvl: 0 }));
        if (!inner) return [];
        const d = delimFor('_', inner);
        return [{ kind: 'block', text: `${d}\n${inner}\n${d}` }];
      }
      case 'hr':
        return [{ kind: 'block', text: "'''" }];
      case 'madcap:pagebreak':
        return [{ kind: 'block', text: '<<<' }];
      case 'figure':
        return this.figure(el, ctx);
      case 'madcap:dropdown':
        return this.dropdown(el, ctx);
      case 'madcap:expanding': {
        const head = findChild(el, 'madcap:expandinghead');
        const body = findChild(el, 'madcap:expandingbody');
        return this.collapsible(head ? head.children : [], body ? body.children : el.children, ctx);
      }
      case 'madcap:codesnippet':
        return this.codeSnippet(el, ctx);
      case 'madcap:glossaryproxy':
        return this.glossary(el, ctx);
      case 'div':
        return this.div(el, ctx);
    }
    if (this.isVideo(el)) return this.video(el);
    return this.withId(el, this.blocks(el.children, ctx));
  }

  private withId(el: Element, bs: Block[]): Block[] {
    const id = el.attribs?.id;
    if (!id) return bs;
    const a = this.anchor(id);
    return a ? [{ kind: 'para', text: a }, ...bs] : bs;
  }

  private anchor(name: string): string {
    const id = this.env.anchorFor(this.env.docPath, name);
    if (this.emittedIds.has(id)) return '';
    this.emittedIds.add(id);
    return `[[${id}]]`;
  }

  /**
   * Detect a leading admonition label ("Note:", <span class="noteInDiv">Note</span>, …).
   * `inAdmonition`: the paragraph is the first one inside a note/tip/… container,
   * where a bare label word without colon (e.g. <i>Note</i>) is a label too.
   */
  private splitLabel(
    kids: AnyNode[],
    inAdmonition = false,
  ): { type: string; text: string; rest: AnyNode[]; node: Element; byWord: boolean } | null {
    let i = 0;
    while (i < kids.length && isText(kids[i]) && isWsText(kids[i])) i++;
    const first = kids[i];
    if (!isEl(first) || !['span', 'b', 'strong', 'i', 'em'].includes(first.tagName)) return null;
    const txt = rawText([first]).replace(/[\s\u00a0]+/g, ' ').trim();
    let type: string | undefined;
    // the label class may also sit on a nested element: <i><span class="noteInDiv">Note</span></i>
    const stack: Element[] = [first];
    while (stack.length && !type) {
      const e = stack.shift()!;
      for (const c of classes(e)) {
        const m = c.match(LABEL_CLASS_RX);
        if (m) type = ADMON_CLASS[m[1].toLowerCase()];
      }
      stack.push(...e.children.filter(isEl));
    }
    // a label word wins over the class: <span class="exampleInDiv">Tip</span> is a tip
    const word = txt.match(/^([\p{L}]+)\s*(?::|$)/u);
    const byWord = !!(word && LABEL_WORDS[word[1].toLowerCase()]);
    if (byWord && (type || inAdmonition || LABEL_TEXT_RX.test(txt))) type = LABEL_WORDS[word![1].toLowerCase()];
    if (!type) {
      const m = txt.match(LABEL_TEXT_RX);
      if (m) type = LABEL_WORDS[m[1].toLowerCase()];
    }
    if (!type) return null;
    return { type, text: txt.replace(/:$/, '').trim(), rest: kids.slice(i + 1), node: first, byWord };
  }

  /** <p class="noteInDiv">Note</p>: a paragraph that is itself an admonition label. */
  private paragraphLabel(p: Element): { type: string; text: string; byWord: boolean } | null {
    const cls = classes(p).map((c) => c.match(LABEL_CLASS_RX)).find(Boolean);
    if (!cls) return null;
    const text = rawText(p.children).replace(/[\s\u00a0]+/g, ' ').trim().replace(/:$/, '').trim();
    const word = text.match(/^([\p{L}]+)\s*(?::|$)/u);
    const byWord = !!(word && LABEL_WORDS[word[1].toLowerCase()]);
    return { type: byWord ? LABEL_WORDS[word![1].toLowerCase()] : ADMON_CLASS[cls[1].toLowerCase()], text, byWord };
  }

  private admonition(type: string, blocks: Block[], label?: string): Block {
    const inner = joinBlocks(blocks);
    const d = delimFor('=', inner);
    // "Note:" is implied by the admonition; anything else ("Attention! Data loss!") is kept as title
    // "Tip: Create Multi-Level Dependencies" → title "Create Multi-Level Dependencies"
    let lbl = (label || '').replace(/[:\s]+$/, '').trim();
    const pre = lbl.match(/^([\p{L}]+)\s*:\s*(.+)$/u);
    if (pre && pre[1].toLowerCase() in LABEL_WORDS) lbl = pre[2].trim();
    const generic = !lbl || lbl.toLowerCase() in LABEL_WORDS;
    const title = generic ? '' : `.${this.finalizeText(lit(lbl))}\n`;
    if (type === 'EXAMPLE') return { kind: 'block', text: `[caption=]\n.${generic ? lbl || 'Example' : this.finalizeText(lit(lbl))}\n${d}\n${inner}\n${d}` };
    if (blocks.length === 1 && blocks[0].kind === 'para') return { kind: 'block', text: `${title}${type}: ${blocks[0].text}` };
    return { kind: 'block', text: `${title}[${type}]\n${d}\n${inner}\n${d}` };
  }

  private glossary(el: Element, ctx: Ctx): Block[] {
    const exclude = new Set(this.env.excludeConditions ?? []);
    const entries = (this.env.glossary ?? [])
      .filter((e) => !isExcludedBy(e.conditions, exclude))
      .sort((a, b) => a.terms[0].localeCompare(b.terms[0], undefined, { sensitivity: 'base' }));
    if (!entries.length) return [];
    const headings = /mc-glossary-headings\s*:\s*true/i.test(el.attribs.style || '');
    const out: Block[] = [];
    let group: string[] = [];
    let letter = '';
    const flush = () => {
      if (group.length) out.push({ kind: 'list', text: '[glossary]\n' + group.join('\n') });
      group = [];
    };
    const sub: Ctx = { ...ctx, nested: true, lvl: ctx.lvl + 1 };
    for (const e of entries) {
      const L = e.terms[0].charAt(0).toUpperCase();
      if (headings && L !== letter) {
        flush();
        letter = L;
        out.push({ kind: 'block', text: `[discrete]\n=== ${this.finalizeText(lit(L))}` });
      }
      const $ = parseHtml(`<body>${e.definitionHtml}</body>`);
      const bs = this.blocks(($('body').get(0) as Element).children, sub);
      let s = `${this.finalizeText(lit(e.terms.join(', ')))}::`;
      bs.forEach((b, k) => {
        s += k === 0 && b.kind === 'para' ? ` ${b.text}` : `\n+\n${b.text}`;
      });
      group.push(s);
    }
    flush();
    return out;
  }

  private paragraph(el: Element, ctx: Ctx): Block[] {
    const kids = el.children;
    const type = this.admonOf(el);
    if (kids.some((c) => isEl(c) && !this.isDropped(c) && this.isBlock(c))) {
      const inner = this.withId(el, this.blocks(kids, type ? { ...ctx, nested: true, lvl: 0 } : ctx));
      if (!inner.length) return [];
      return type ? [this.admonition(type, inner)] : inner;
    }
    const pLab = this.paragraphLabel(el);
    if (pLab) return [{ kind: 'label', text: '', admon: pLab.type, label: pLab.text }];
    const lab = this.splitLabel(kids);
    if (lab) {
      const text = this.para(lab.rest, ctx);
      if (!text) return [{ kind: 'label', text: '', admon: lab.type, label: lab.text }];
      return [this.admonition(lab.type, [{ kind: 'para', text }], lab.text)];
    }
    const meaningful = kids.filter(
      (k) => !(isText(k) && isWsText(k)) && !(isEl(k) && (k.tagName === 'br' || this.isDropped(k))),
    );
    const idA = el.attribs.id ? this.anchor(el.attribs.id) : '';
    let b: Block | null = null;
    if (meaningful.length === 1 && isEl(meaningful[0]) && meaningful[0].tagName === 'img') {
      const img = this.image(meaningful[0], true);
      if (img) b = { kind: 'block', text: (idA ? idA + '\n' : '') + img };
    } else {
      const text = this.para(kids, ctx);
      if (text || idA) b = { kind: 'para', text: idA + text };
    }
    if (!b) return [];
    return type ? [this.admonition(type, [b])] : [b];
  }

  private admonOf(el: Element): string | undefined {
    for (const c of classes(el)) {
      const t = ADMON_CLASS[c.toLowerCase()];
      if (t) return t;
    }
    return undefined;
  }

  private div(el: Element, ctx: Ctx): Block[] {
    let type = this.admonOf(el);
    if (!type) return this.withId(el, this.blocks(el.children, ctx));
    // remove the "Note:" label (directly in the div or in its first paragraph)
    let label = el.attribs['data-flare-label'];
    if (el.attribs['data-flare-type']) type = el.attribs['data-flare-type'];
    if (label === undefined) {
      label = '';
      const firstEl = el.children.find((c) => !(isText(c) && isWsText(c)));
      const holder = isEl(firstEl) && firstEl.tagName === 'p' ? firstEl : el;
      // the label class may also be on the paragraph itself: <p class="exampleInDiv">Example</p>
      const pLab = holder !== el ? this.paragraphLabel(holder) : null;
      if (pLab) {
        label = pLab.text;
        if (pLab.byWord && pLab.type !== type) el.attribs['data-flare-type'] = type = pLab.type;
        detach(holder);
      }
      const lab = pLab ? null : this.splitLabel(holder.children, true);
      if (lab) {
        label = lab.text;
        // the label names the kind of block: a "Tip" label in an example box is a tip
        if (lab.byWord && lab.type !== type) el.attribs['data-flare-type'] = type = lab.type;
        detach(lab.node);
        if (holder !== el && !holder.children.some((c) => !(isText(c) && isWsText(c)))) detach(holder);
      }
      el.attribs['data-flare-label'] = label;
    }
    const inner = this.blocks(el.children, { ...ctx, nested: true, lvl: 0 });
    if (!inner.length) return [];
    return this.withId(el, [this.admonition(type, inner, label || undefined)]);
  }

  private heading(el: Element, ctx: Ctx): Block[] {
    const tagLevel = Number(el.tagName[1]);
    const anchors: string[] = [];
    if (el.attribs.id) anchors.push(this.env.anchorFor(this.env.docPath, el.attribs.id));
    const text = this.para(el.children, { ...ctx, anchors }).replace(/ \+\n/g, ' ').replace(/^\{empty\}(?!\.)/, '');
    const ids = anchors.filter((a) => !this.emittedIds.has(a));
    ids.forEach((a) => this.emittedIds.add(a));

    if (!ctx.nested && tagLevel === 1 && this.docTitle === null && text) {
      this.docTitle = text;
      return ids.length ? [{ kind: 'para', text: ids.map((a) => `[[${a}]]`).join('') }] : [];
    }
    if (!text) return ids.length ? [{ kind: 'para', text: ids.map((a) => `[[${a}]]`).join('') }] : [];
    let level = tagLevel === 1 ? 1 : tagLevel - 1;
    const extra = ids.slice(1).map((a) => `[[${a}]]`).join('');
    if (ctx.nested) {
      const attr = `[discrete${ids[0] ? '#' + ids[0] : ''}]`;
      return [{ kind: 'block', text: `${attr}\n${'='.repeat(Math.min(level + 1, 6))} ${text}${extra}` }];
    }
    level = Math.min(level, this.lastSection + 1, 5);
    this.lastSection = level;
    this.lastHeading = level;
    const attr = ids[0] ? `[#${ids[0]}]\n` : '';
    return [{ kind: 'block', text: `${attr}${'='.repeat(level + 1)} ${text}${extra}` }];
  }

  // -------------------------------------------------------------------------
  // lists

  private olStyle(el: Element): string | undefined {
    const v = styleProp(el, 'list-style-type') || el.attribs.type;
    if (!v) return undefined;
    return OL_STYLE[v] ?? OL_STYLE[v.toLowerCase()];
  }

  private list(el: Element, ctx: Ctx): Block[] {
    const ordered = el.tagName === 'ol';
    const depth = (ordered ? ctx.ol : ctx.ul) + 1;
    const marker = (ordered ? '.' : '*').repeat(Math.min(depth, 5));
    const rootItem = ctx.lvl === 0;
    const sub: Ctx = {
      ...ctx,
      ol: ordered ? depth : ctx.ol,
      ul: ordered ? ctx.ul : depth,
      nested: true,
      lvl: ctx.lvl + 1,
      b: false,
      i: false,
      m: false,
    };

    // Collect items. Flare tolerates content directly inside <ol>/<ul>; it belongs
    // to the preceding item (that is how it is rendered).
    const items: AnyNode[][] = [];
    const pre: AnyNode[] = [];
    for (const c of el.children) {
      if (isEl(c) && c.tagName === 'li') {
        const nodes = [...c.children];
        if (c.attribs.id) {
          const a = this.anchor(c.attribs.id);
          if (a) nodes.unshift({ type: 'text', data: '' } as any, this.rawAnchorNode(a));
        }
        items.push(nodes);
        continue;
      }
      if (isText(c) && isWsText(c)) continue;
      if (!isEl(c) && !isText(c)) continue;
      if (isEl(c) && this.isDropped(c)) continue;
      (items.length ? items[items.length - 1] : pre).push(c);
    }
    const out: Block[] = pre.length ? this.blocks(pre, ctx) : [];
    if (!items.length) return out;

    const attrs: string[] = [];
    if (ordered) {
      const style = this.olStyle(el);
      if (style && style !== DEFAULT_OL[Math.min(depth, 5) - 1]) attrs.push(style);
      let start = parseInt(el.attribs.start || '', 10);
      if (String(el.attribs['madcap:continue']).toLowerCase() === 'true' && this.olEnd[depth])
        start = this.olEnd[depth] + 1;
      if (start && start !== 1) attrs.push(`start=${start}`);
      this.olEnd[depth] = (start || 1) + items.length - 1;
    } else {
      const lst = (styleProp(el, 'list-style-type') || '').toLowerCase();
      if (lst === 'none') attrs.push('none');
      else if (lst === 'square' || lst === 'circle') attrs.push(lst);
    }

    const rendered = items.map((nodes) => {
      let bs = this.blocks(nodes, sub);
      // Content after a nested list must climb back to this item. Root items use
      // an "ancestor list continuation" (empty line before +); deeper items wrap the
      // nested list in an open block, which cannot be nested itself.
      const needsWrap = (b: Block[]) => b.some((x, k) => x.kind === 'list' && k < b.length - 1);
      let wrap = false;
      if (!rootItem && needsWrap(bs)) {
        if (!ctx.inOpen) {
          wrap = true;
          bs = this.blocks(nodes, { ...sub, inOpen: true });
        } else this.warnings.push('Deeply nested list followed by more content; attached to the last sub-item.');
      }
      let principal = '{empty}';
      let rest = bs;
      if (bs[0]?.kind === 'para') {
        principal = bs[0].text;
        rest = bs.slice(1);
      }
      let s = `${marker} ${principal}`;
      let attached = false;
      let afterList = false;
      rest.forEach((b, k) => {
        const more = k < rest.length - 1;
        if (b.kind === 'list') {
          const wrapThis = wrap && more;
          const txt = wrapThis ? `--\n${b.text}\n--` : b.text;
          if (!attached && !wrapThis && !txt.startsWith('[')) s += '\n' + txt;
          else s += (afterList && rootItem ? '\n\n+\n' : '\n+\n') + txt;
          attached = true;
          afterList = !wrapThis;
          return;
        }
        s += (afterList && rootItem ? '\n\n+\n' : '\n+\n') + b.text;
        attached = true;
        afterList = false;
      });
      return s;
    });

    const text = (attrs.length ? `[${attrs.join(',')}]\n` : '') + rendered.join('\n');
    out.push({ kind: 'list', text });
    return out;
  }

  /** A pseudo node that renders verbatim (used for anchors on <li>). */
  private rawAnchorNode(text: string): AnyNode {
    return { type: 'tag', tagName: 'flare:raw', name: 'flare:raw', attribs: { text }, children: [] } as any;
  }

  private dlist(el: Element, ctx: Ctx): Block[] {
    const lines: string[] = [];
    let term: string | null = null;
    for (const c of el.children) {
      if (!isEl(c)) continue;
      if (c.tagName === 'dt') {
        if (term !== null) lines.push(`${term}::`);
        term = this.para(c.children, ctx).replace(/ \+\n/g, ' ');
      } else if (c.tagName === 'dd') {
        const bs = this.blocks(c.children, { ...ctx, nested: true, lvl: ctx.lvl + 1 });
        let s = `${term ?? '{empty}'}::`;
        bs.forEach((b, k) => {
          s += k === 0 && b.kind === 'para' ? ` ${b.text}` : `\n+\n${b.text}`;
        });
        lines.push(s);
        term = null;
      }
    }
    if (term !== null) lines.push(`${term}::`);
    return lines.length ? [{ kind: 'list', text: lines.join('\n') }] : [];
  }

  // -------------------------------------------------------------------------
  // tables

  private table(el: Element, ctx: Ctx): Block[] {
    const rows: { tr: Element; head: boolean }[] = [];
    const walk = (n: Element, inHead: boolean) => {
      for (const c of n.children) {
        if (!isEl(c)) continue;
        if (c.tagName === 'tr') rows.push({ tr: c, head: inHead });
        else if (c.tagName === 'thead' || c.tagName === 'tbody' || c.tagName === 'tfoot')
          walk(c, c.tagName === 'thead');
      }
    };
    walk(el, false);
    if (!rows.length) return [];
    const cellsOf = (tr: Element) => tr.children.filter((c): c is Element => isEl(c) && (c.tagName === 'td' || c.tagName === 'th'));
    const span = (c: Element, a: string) => Math.max(1, parseInt(c.attribs[a] || '1', 10) || 1);

    if (ctx.table >= 2) {
      // AsciiDoc supports one level of table nesting; flatten deeper ones.
      return rows
        .map((r) => cellsOf(r.tr).map((c) => this.para(c.children, ctx)).filter(Boolean).join(' – '))
        .filter(Boolean)
        .map((text) => ({ kind: 'para' as const, text }));
    }
    const sep = ctx.table === 0 ? '|' : '!';

    // header: the first row if it comes from <thead> or consists of <th> only
    const first = cellsOf(rows[0].tr);
    const hasHeader = rows[0].head || (first.length > 0 && first.every((c) => c.tagName === 'th'));

    // column count, honouring col- and rowspans
    let colCount = 0;
    let pending: number[] = [];
    for (const r of rows) {
      const occ = pending.map((x) => x > 0);
      let col = 0;
      for (const c of cellsOf(r.tr)) {
        while (occ[col]) col++;
        const cs = span(c, 'colspan');
        const rs = span(c, 'rowspan');
        for (let k = 0; k < cs; k++) {
          occ[col + k] = true;
          pending[col + k] = rs;
        }
        col += cs;
      }
      colCount = Math.max(colCount, occ.length);
      pending = Array.from({ length: Math.max(pending.length, occ.length) }, (_, k) => Math.max(0, (pending[k] || 0) - 1));
    }
    if (!colCount) return [];

    // widths from <col>
    const cols: Element[] = [];
    for (const c of el.children) {
      if (!isEl(c)) continue;
      if (c.tagName === 'col') cols.push(c);
      if (c.tagName === 'colgroup') cols.push(...c.children.filter((x): x is Element => isEl(x) && x.tagName === 'col'));
    }
    let spec = `${colCount}*`;
    const widths = cols.map((c) => px(styleProp(c, 'width') || c.attribs.width));
    if (cols.length === colCount && widths.every((w) => w && !w.endsWith('%'))) spec = widths.join(',');
    else if (cols.length === colCount && widths.every((w) => w && w.endsWith('%'))) spec = widths.map((w) => w!.replace('%', '')).join(',');

    const lines: string[] = [];
    const caption = findChild(el, 'caption');
    if (caption) {
      const cap = this.para(caption.children, ctx);
      if (cap) lines.push('.' + cap);
    }
    lines.push(`[${hasHeader ? '%header,' : ''}cols="${spec}"]`);
    lines.push(`${sep}===`);
    const cctx: Ctx = { ...ctx, table: ctx.table + 1, nested: true, lvl: 0, ol: 0, ul: 0, b: false, i: false, m: false };
    rows.forEach((r, ri) => {
      if (ri > 0) lines.push('');
      const isHead = ri === 0 && hasHeader;
      for (const c of cellsOf(r.tr)) {
        const cs = span(c, 'colspan');
        const rs = span(c, 'rowspan');
        let cspec = (cs > 1 ? String(cs) : '') + (rs > 1 ? `.${rs}` : '');
        if (cspec) cspec += '+';
        const bs = this.blocks(c.children, cctx);
        if (!bs.length) lines.push(cspec + sep);
        else if (bs.length === 1 && bs[0].kind === 'para') lines.push(`${cspec}${sep} ${bs[0].text}`);
        else if (isHead) lines.push(`${cspec}${sep} ${bs.map((b) => b.text.replace(/\n+/g, ' ')).join(' ')}`);
        else lines.push(`${cspec}a${sep}\n${joinBlocks(bs)}`);
      }
    });
    lines.push(`${sep}===`);
    return [{ kind: 'block', text: lines.join('\n') }];
  }

  // -------------------------------------------------------------------------
  // code, media, collapsibles

  private escapeCell(s: string, ctx: Ctx): string {
    if (ctx.table >= 1) s = s.replace(/\|/g, '\\|');
    if (ctx.table >= 2) s = s.replace(/!/g, '\\!');
    return s;
  }

  private codeBlock(code: string, lang: string, linenums: boolean, title: string, ctx: Ctx): Block[] {
    code = code.replace(/\r\n?/g, '\n').replace(/^[ \t]*\n/, '').replace(/\s+$/, '');
    if (!code) return [];
    code = this.escapeCell(code, ctx);
    const d = delimFor('-', code);
    let attr = '';
    if (lang) attr = `[source,${lang}${linenums ? ',linenums' : ''}]\n`;
    else if (linenums) attr = '[source%linenums]\n';
    return [{ kind: 'block', text: `${title ? '.' + title + '\n' : ''}${attr}${d}\n${code}\n${d}` }];
  }

  private codeSnippet(el: Element, ctx: Ctx): Block[] {
    const cap = findChild(el, 'madcap:codesnippetcaption');
    const body = findChild(el, 'madcap:codesnippetbody') ?? el;
    const rawLang = (styleProp(body, 'mc-code-lang') || '').trim().toLowerCase();
    const lang = rawLang in LANG ? LANG[rawLang] : rawLang.replace(/[^a-z0-9+#-]/g, '');
    const linenums = /^true$/i.test(body.attribs['madcap:uselinenumbers'] || '');
    const title = cap ? this.para(cap.children, ctx).replace(/ \+\n/g, ' ') : '';
    return this.codeBlock(rawText(body.children), lang, linenums, title, ctx);
  }

  private pre(el: Element, ctx: Ctx): Block[] {
    const code = el.children.find((c): c is Element => isEl(c) && c.tagName === 'code');
    const m = (code ? classes(code) : classes(el)).join(' ').match(/(?:language|lang)-([\w+#-]+)/);
    return this.codeBlock(rawText(el.children), m ? m[1].toLowerCase() : '', false, '', ctx);
  }

  private video(el: Element): Block[] {
    let src = el.attribs.src || el.attribs.data || '';
    if (!src) {
      const s = el.children.find((c): c is Element => isEl(c) && c.tagName === 'source');
      src = s?.attribs.src || '';
    }
    if (!src) return [];
    const yt = src.match(/(?:youtube(?:-nocookie)?\.com\/(?:embed\/|watch\?v=)|youtu\.be\/)([\w-]{6,})/);
    if (yt) return [{ kind: 'block', text: `video::${yt[1]}[youtube]` }];
    const vm = src.match(/vimeo\.com\/(?:video\/)?(\d+)/);
    if (vm) return [{ kind: 'block', text: `video::${vm[1]}[vimeo]` }];
    if (isExternalUrl(src)) return [{ kind: 'block', text: `video::${src}[]` }];
    const opts: string[] = [];
    if (/^true$/i.test(el.attribs['madcap:param_autoplay'] || '') || 'autoplay' in el.attribs) opts.push('autoplay');
    if (/^true$/i.test(el.attribs['madcap:param_loop'] || '') || 'loop' in el.attribs) opts.push('loop');
    if (/^true$/i.test(el.attribs['madcap:param_muted'] || '') || 'muted' in el.attribs) opts.push('muted');
    return [{ kind: 'block', text: `video::${this.mediaTarget(src)}[${opts.length ? `opts="${opts.join(',')}"` : ''}]` }];
  }

  private dropdown(el: Element, ctx: Ctx): Block[] {
    const head = findChild(el, 'madcap:dropdownhead');
    const body = findChild(el, 'madcap:dropdownbody');
    if (!head && !body) return this.blocks(el.children, ctx);
    const hot = head ? findChild(head, 'madcap:dropdownhotspot') ?? head : undefined;
    return this.collapsible(hot ? hot.children : [], body ? body.children : [], ctx);
  }

  private collapsible(headNodes: AnyNode[], bodyNodes: AnyNode[], ctx: Ctx): Block[] {
    const anchors: string[] = [];
    let title = this.para(headNodes, { ...ctx, anchors, nested: true }).replace(/ \+\n/g, ' ').replace(/^\{empty\}(?!\.)/, '');
    const ids = anchors.filter((a) => !this.emittedIds.has(a));
    ids.forEach((a) => this.emittedIds.add(a));
    if (!title) title = 'Details';
    if (ids.length > 1) title += ' ' + ids.slice(1).map((a) => `[[${a}]]`).join('');
    if (this.env.collapsible) {
      const inner = joinBlocks(this.blocks(bodyNodes, { ...ctx, nested: true, lvl: 0 }));
      const d = delimFor('=', inner);
      // caption= keeps renderers from numbering the block as "Example 1."
      const attr = `[${ids[0] ? '#' + ids[0] : ''}%collapsible,caption=]`;
      return [{ kind: 'block', text: `${attr}\n.${title}\n${d}\n${inner}\n${d}` }];
    }
    // The dropdown title becomes a real heading, one level below the current
    // heading (nested dropdowns one more). At top level it is a section; inside
    // lists, tables or boxes, where sections are not allowed, a [discrete] heading.
    const depth = ctx.dropDepth ?? 0;
    const level = Math.min(this.lastHeading + 1 + depth, 5);
    const marks = '='.repeat(level + 1);
    let head: string;
    if (ctx.nested) head = `[discrete${ids[0] ? '#' + ids[0] : ''}]\n${marks} ${title}`;
    else {
      // sections must not skip levels
      const sec = Math.min(level, this.lastSection + 1);
      this.lastSection = sec;
      head = `${ids[0] ? `[#${ids[0]}]\n` : ''}${'='.repeat(sec + 1)} ${title}`;
    }
    const inner = this.blocks(bodyNodes, { ...ctx, dropDepth: depth + 1 });
    return [{ kind: 'block', text: head }, ...inner];
  }

  private figure(el: Element, ctx: Ctx): Block[] {
    const cap = findChild(el, 'figcaption');
    const rest = el.children.filter((c) => c !== cap);
    const bs = this.blocks(rest, ctx);
    const title = cap ? this.para(cap.children, ctx).replace(/ \+\n/g, ' ') : '';
    if (title && bs.length) bs[0] = { ...bs[0], text: `.${title}\n${bs[0].text.replace(/^image:(?!:)/, 'image::')}` };
    return bs;
  }

  // -------------------------------------------------------------------------
  // paths

  /**
   * Path of a referenced file: relative to the topic itself (standalone), or to
   * the output root where the book lives (book mode).
   */
  private localTarget(abs: string): string {
    const rel = relPosix(this.env.contentRoot, abs);
    return this.env.book && !rel.startsWith('..') ? rel : relPosix(this.docDir, abs);
  }

  private mediaTarget(src: string): string {
    if (isExternalUrl(src)) return src;
    this.resources.add(src);
    return this.localTarget(src);
  }

  private rootTarget(abs: string): string {
    return this.localTarget(abs).replace(/ /g, '%20');
  }

  private image(el: Element, block: boolean): string {
    const src = el.attribs.src;
    if (!src || src.startsWith('data:')) return '';
    const target = this.mediaTarget(src).replace(/\[/g, '%5B').replace(/]/g, '%5D');
    let alt = (el.attribs.alt || '').replace(/[\s\u00a0]+/g, ' ').trim();
    if (!alt)
      alt = basename(src, extname(src))
        .replace(/([a-z])([A-Z])/g, '$1 $2')
        .replace(/[-_]+/g, ' ')
        .trim();
    const attrs = [quoteAttr(alt)];
    let w = px(el.attribs.width || styleProp(el, 'width'));
    let h = px(el.attribs.height || styleProp(el, 'height'));
    if (!w && !h) {
      // size given by the stylesheet, e.g. img.IconInline { height: 18px }
      for (const c of classes(el)) {
        const size = this.env.imageClassSizes?.get(c.toLowerCase());
        if (size) {
          w = size.width;
          h = size.height;
        }
      }
    }
    // Asciidoctor's stylesheet sets img { height: auto }, which overrides a height
    // attribute. Express a height-only size as the equivalent width instead.
    if (!w && h && !h.endsWith('%') && !isExternalUrl(src)) {
      const dim = imageDimensions(src);
      if (dim && dim.height > 0) w = String(Math.max(1, Math.round((Number(h) * dim.width) / dim.height)));
    }
    if (w) attrs.push(`width=${w}`);
    else if (h) attrs.push(`height=${h}`);
    if (block) return `image::${target}[${attrs.join(',')}]`;
    return this.raw('verb', `image:${target}[`) + attrs.join(',') + ']';
  }

  // -------------------------------------------------------------------------
  // inline level

  private para(nodes: AnyNode[], ctx: Ctx): string {
    return this.finalize(this.inline(nodes, ctx), ctx);
  }

  private inline(nodes: AnyNode[], ctx: Ctx): string {
    let s = '';
    for (const n of nodes) s += this.inlineNode(n, ctx);
    return s;
  }

  private raw(kind: 'mono' | 'kbd' | 'verb', text: string): string {
    this.raws.push({ kind, text });
    return RAW_O + (this.raws.length - 1) + RAW_C;
  }

  private wrap(o: string, c: string, inner: string): string {
    const m = inner.match(/^([ \uE010]*)([\s\S]*?)([ \uE010]*)$/)!;
    if (!m[2]) return m[1] || m[3] ? ' ' : '';
    return m[1] + o + m[2] + c + m[3];
  }

  private inlineNode(n: AnyNode, ctx: Ctx): string {
    if (isText(n)) return lit(n.data);
    if (n.type === 'cdata') return lit(rawText([n]));
    if (!isEl(n) || this.isDropped(n)) return '';
    const t = n.tagName;
    const idPrefix = n.attribs.id && t !== 'a' ? this.inlineAnchor(n.attribs.id, ctx) : '';
    return idPrefix + this.inlineEl(n, t, ctx);
  }

  private inlineAnchor(name: string, ctx: Ctx): string {
    if (ctx.anchors) {
      ctx.anchors.push(this.env.anchorFor(this.env.docPath, name));
      return '';
    }
    return this.anchor(name);
  }

  private inlineEl(n: Element, t: string, ctx: Ctx): string {
    switch (t) {
      case 'flare:raw':
        return n.attribs.text;
      case 'br':
        return BR;
      case 'i':
      case 'em':
      case 'cite':
      case 'dfn':
      case 'var':
        return ctx.i ? this.inline(n.children, ctx) : this.wrap(I_O, I_C, this.inline(n.children, { ...ctx, i: true }));
      case 'b':
      case 'strong':
        return ctx.b ? this.inline(n.children, ctx) : this.wrap(B_O, B_C, this.inline(n.children, { ...ctx, b: true }));
      case 'code':
      case 'tt':
      case 'samp':
        return this.mono(n, ctx);
      case 'kbd':
        return this.kbd(n);
      case 'sup':
      case 'sub': {
        const mark = t === 'sup' ? '^' : '~';
        const inner = this.inline(n.children, ctx).trim().replace(/ /g, '{sp}');
        return inner ? mark + inner + mark : '';
      }
      case 'u':
      case 'ins':
        return this.wrap('[.underline]#', '#', this.inline(n.children, ctx));
      case 's':
      case 'strike':
      case 'del':
        return this.wrap('[.line-through]#', '#', this.inline(n.children, ctx));
      case 'img':
        return this.image(n, false);
      case 'object':
      case 'embed':
        if (/\.(png|jpe?g|gif|svg|webp)$/i.test(n.attribs.data || n.attribs.src || '')) {
          return this.image({ ...n, attribs: { ...n.attribs, src: n.attribs.data || n.attribs.src } } as unknown as Element, false);
        }
        return '';
      case 'a':
        return this.anchorOrLink(n, ctx);
      case 'madcap:xref':
        return this.link(n, ctx);
      case 'madcap:variable':
        return this.variable(n);
      case 'madcap:footnote': {
        const inner = this.inline(n.children, ctx).replace(/\uE029/g, RB_ESC).replace(/\uE010/g, ' ').trim();
        return inner ? `footnote:[${inner}]` : '';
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
      case 'q':
        return `"${this.inline(n.children, ctx)}"`;
      case 'span': {
        const cls = classes(n).map((c) => c.toLowerCase());
        if (cls.some((c) => c === 'keyboard' || c === 'kbd')) return this.kbd(n);
        if (cls.some((c) => /^(inline)?code$|^codeinline$|^mono/.test(c))) return this.mono(n, ctx);
        return this.inline(n.children, ctx);
      }
    }
    return this.inline(n.children, ctx);
  }

  private mono(n: Element, ctx: Ctx): string {
    if (ctx.m) return lit(rawText(n.children));
    const raw = rawText(n.children).replace(/[\s\u00a0]+/g, ' ');
    const m = raw.match(/^( *)(.*?)( *)$/)!;
    if (!m[2]) return raw ? ' ' : '';
    return m[1] + M_O + this.raw('mono', m[2]) + M_C + m[3];
  }

  private kbd(n: Element): string {
    const raw = rawText(n.children).replace(/[\s\u00a0]+/g, ' ').trim();
    if (!raw) return '';
    this.usesKbd = true;
    return this.raw('kbd', raw);
  }

  private variable(n: Element): string {
    const name = (n.attribs.name || '').trim();
    if (/^system\./i.test(name)) {
      if (/title/i.test(name)) return lit(this.env.titleFor?.(this.env.docPath) ?? '');
      return '';
    }
    const val = this.env.variables.get(name);
    if (val === undefined) {
      this.warnings.push(`Unknown variable ${name}`);
      return lit(rawText(n.children) || name);
    }
    if (this.env.inlineVariables) return lit(val);
    this.used.add(name);
    return `{${attrNameFor(name)}}`;
  }

  private anchorOrLink(n: Element, ctx: Ctx): string {
    const name = n.attribs.name || (!n.attribs.href ? n.attribs.id : undefined);
    const pre = name ? this.inlineAnchor(name, ctx) : '';
    if (n.attribs.href) return pre + this.link(n, ctx);
    return pre + this.inline(n.children, ctx);
  }

  private link(n: Element, ctx: Ctx): string {
    const href = (n.attribs.href || '').trim();
    let text = this.inline(n.children, ctx).replace(/\uE010/g, ' ').replace(/\uE029/g, RB_ESC);
    text = text.replace(/^ +| +$/g, '');
    const lead = /^\s/.test(rawText(n.children)) ? ' ' : '';
    const trail = /\s$/.test(rawText(n.children)) ? ' ' : '';
    if (!href || /^javascript:/i.test(href)) return lead + text + trail;

    let out: string;
    if (href.startsWith('#')) {
      const name = safeDecodeUri(href.slice(1));
      const id = this.env.anchorFor(this.env.docPath, name);
      const generated = n.tagName === 'madcap:xref' ? this.env.xrefTextFor?.(this.env.docPath, name) : undefined;
      if (generated) text = lit(generated).replace(/\uE029/g, RB_ESC);
      out = text ? `<<${id},${text}>>` : `<<${id}>>`;
    } else if (isExternalUrl(href)) {
      out = this.urlMacro(href, text);
    } else {
      const hashAt = href.indexOf('#');
      const p = hashAt >= 0 ? href.slice(0, hashAt) : href;
      const frag = hashAt >= 0 ? safeDecodeUri(href.slice(hashAt + 1)) : '';
      const ext = extname(p).toLowerCase();
      if (ext === '.htm' || ext === '.html') {
        if (p === this.env.docPath) {
          if (!frag) return lead + text + trail;
          const id = this.env.anchorFor(p, frag);
          const generated = n.tagName === 'madcap:xref' ? this.env.xrefTextFor?.(p, frag) : undefined;
          if (generated) text = lit(generated).replace(/\uE029/g, RB_ESC);
          out = text ? `<<${id},${text}>>` : `<<${id}>>`;
        } else {
          // Flare regenerates MadCap:xref text from the target at build time
          const generated = n.tagName === 'madcap:xref' ? this.env.xrefTextFor?.(p, frag || undefined) : undefined;
          if (generated) text = lit(generated).replace(/\uE029/g, RB_ESC);
          if (!text) text = lit(this.env.titleFor?.(p) ?? '').replace(/\uE029/g, RB_ESC);
          if (this.env.book) {
            // inside the book: internal reference; topics outside the book stay plain text
            if (!this.env.inBook?.(p)) return lead + text + trail;
            const id = frag ? this.env.anchorFor(p, frag) : this.env.topicIdFor(p);
            out = text ? `<<${id},${text}>>` : `<<${id}>>`;
          } else {
            const renamed = this.env.outRelFor?.(p);
            const target = renamed
              ? posix.relative(posix.dirname(this.env.outDocRel), renamed)
              : relPosix(this.docDir, p).replace(/\.html?$/i, '.adoc');
            const id = frag ? this.env.anchorFor(p, frag) : '';
            out = this.raw('verb', `xref:${target}${id ? '#' + id : ''}[`) + text + ']';
          }
        }
      } else {
        this.resources.add(p);
        out = this.raw('verb', `link:${this.rootTarget(p)}[`) + (text || lit(basename(p)).replace(/\uE029/g, RB_ESC)) + ']';
      }
    }
    return lead + out + trail;
  }

  private urlMacro(href: string, text: string): string {
    const url = href.replace(/ /g, '%20').replace(/\[/g, '%5B').replace(/]/g, '%5D');
    if (!/^mailto:/i.test(url) && /=/.test(text)) text = `"${text.replace(/"/g, '\\"')}"`;
    return this.raw('verb', `${url}[`) + text + ']';
  }

  // -------------------------------------------------------------------------
  // inline finalisation

  private finalizeText(s: string): string {
    return this.finalize(s, { ol: 0, ul: 0, nested: false, table: 0, lvl: 0, inOpen: false });
  }

  private finalize(input: string, ctx: Ctx): string {
    let s = input.replace(/[ \t\r\n]+/g, ' ');
    s = s.replace(/ ?\uE010 ?/g, BR).replace(/\uE010+/g, BR);
    s = s.replace(/^[ \uE010]+|[ \uE010]+$/g, '');
    // drop formatting that wraps nothing
    s = s.replace(/\uE000 ?\uE001|\uE002 ?\uE003|\uE004 ?\uE005/g, ' ').replace(/ {2,}/g, ' ').trim();
    if (!s) return '';
    const ch = Array.from(s);

    // pair formatting sentinels
    const partner = new Map<number, number>();
    const stack: number[] = [];
    ch.forEach((c, i) => {
      if (OPEN[c]) stack.push(i);
      else if (CLOSE[c]) {
        const o = stack.pop();
        if (o !== undefined) {
          partner.set(o, i);
          partner.set(i, o);
        }
      }
    });
    const eff = (i: number): string => {
      if (i < 0 || i >= ch.length) return ' ';
      const c = ch[i];
      if (LIT_REV[c]) return LIT_REV[c];
      if (c === BR) return '\n';
      if (OPEN[c] || CLOSE[c]) return OPEN[c] || CLOSE[c];
      if (c === RAW_O || c === RAW_C) return 'x';
      return c;
    };
    const count: Record<string, number> = {};
    for (const c of ch) if (LIT_REV[c]) count[LIT_REV[c]] = (count[LIT_REV[c]] || 0) + 1;
    const has = { b: s.includes(B_O), i: s.includes(I_O), m: s.includes(M_O), hash: s.includes('#') };
    const space = (c: string) => c === ' ' || c === '\n';

    let out = '';
    for (let i = 0; i < ch.length; i++) {
      const c = ch[i];
      if (OPEN[c] || CLOSE[c]) {
        const j = partner.get(i);
        if (j === undefined) continue;
        const o = Math.min(i, j);
        const cl = Math.max(i, j);
        const mark = OPEN[c] || CLOSE[c];
        out += isWord(eff(o - 1)) || isWord(eff(cl + 1)) ? mark + mark : mark;
        continue;
      }
      if (c === BR) {
        out += ' +\n';
        continue;
      }
      if (c === RAW_O) {
        const end = ch.indexOf(RAW_C, i);
        out += this.renderRaw(Number(ch.slice(i + 1, end).join('')), ctx);
        i = end;
        continue;
      }
      const L = LIT_REV[c];
      if (L === undefined) {
        out += c;
        continue;
      }
      const prev = eff(i - 1);
      const next = eff(i + 1);
      const safe = (space(prev) && space(next)) || (isWord(prev) && isWord(next) && L !== '+');
      switch (c === RB_ESC ? 'RB' : L) {
        case '*':
          out += safe || (count['*'] === 1 && !has.b) ? '*' : '{asterisk}';
          break;
        case '_':
          out += safe || (count['_'] === 1 && !has.i) ? '_' : '&#95;';
          break;
        case '`':
          out += safe || (count['`'] === 1 && !has.m) ? '`' : '{backtick}';
          break;
        case '#':
          out += safe || (count['#'] === 1 && !has.hash) ? '#' : '&#35;';
          break;
        case '^':
          out += safe || count['^'] === 1 ? '^' : '{caret}';
          break;
        case '~':
          out += safe || count['~'] === 1 ? '~' : '{tilde}';
          break;
        case '+':
          out += (space(prev) && next === '\n') || i === ch.length - 1 || (count['+'] > 1 && !safe) ? '{plus}' : '+';
          break;
        case '{': {
          let ahead = '';
          for (let k = i + 1; k < Math.min(ch.length, i + 60); k++) ahead += eff(k);
          out += /^[\w-]+\}/.test(ahead) ? '\\{' : '{';
          break;
        }
        case '[':
          out += next === '[' ? '{startsb}' : '[';
          break;
        case '|':
          out += ctx.table >= 1 ? '\\|' : '|';
          break;
        case '!':
          out += ctx.table >= 2 ? '\\!' : '!';
          break;
        case '<':
          out += next === '<' ? '&lt;' : '<';
          break;
        case '\\':
          out += /[*_`#^~{[<+\\]/.test(next) ? '{backslash}' : '\\';
          break;
        case 'RB':
          out += '\\]';
          break;
        default:
          out += L;
      }
    }
    return out
      .split('\n')
      .map((line) => {
        line = line.replace(/(\S)(:{2,4}|;;)(?=\s|$)/g, (_, a, b) => a + (b === ';;' ? '{two-semicolons}' : '{two-colons}' + ':'.repeat(b.length - 2)));
        return LINE_START_RX.test(line) ? '{empty}' + line : line;
      })
      .join('\n');
  }

  private renderRaw(idx: number, ctx: Ctx): string {
    const { kind, text } = this.raws[idx];
    let r: string;
    if (kind === 'verb') return text;
    if (kind === 'kbd') r = `kbd:[${text.replace(/]/g, '\\]')}]`;
    else if (!/[*_`#^~+{}[\]\\]|<<|:\/\/|::/.test(text)) r = text;
    else if (!text.includes('+')) r = `+${text}+`;
    else r = `pass:c[${text.replace(/]/g, '\\]')}]`;
    return this.escapeCell(r, ctx);
  }
}

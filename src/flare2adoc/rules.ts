/**
 * Format-independent rules for reading Flare topic DOMs: which elements are
 * blocks, which are dropped, how admonition labels look, how list items and
 * tables are structured. Shared by the AsciiDoc and the Writerside writers.
 */
import type { AnyNode, Element } from 'domhandler';
import { classes, isEl, isText, isWsText, rawText, styleProp } from './util';

export const BLOCK_TAGS = new Set([
  'flare:condblock', 'flare:snippet',
  'p', 'div', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'ol', 'ul', 'dl', 'table', 'pre', 'blockquote', 'hr',
  'figure', 'madcap:dropdown', 'madcap:codesnippet', 'madcap:pagebreak', 'madcap:glossaryproxy', 'section', 'article', 'aside',
  'header', 'footer', 'nav', 'main',
]);

export const DROP_TAGS = new Set([
  'script', 'style', 'head', 'title', 'link', 'meta', 'button', 'map', 'area', 'noscript', 'xml', 'form',
  'input', 'select', 'textarea', 'svg', 'madcap:keyword', 'madcap:concept', 'madcap:tocproxy',
  'madcap:indexproxy', 'madcap:minitocproxy', 'madcap:relationshipsproxy',
  'madcap:breadcrumbsproxy', 'madcap:searchbarproxy', 'madcap:codesnippetcopybutton',
  'madcap:topictoolbarproxy', 'madcap:menuproxy', 'madcap:centralaccountproxy', 'madcap:qrcode',
  'madcap:listofproxy', 'madcap:endnotesproxy', 'madcap:conceptlink', 'madcap:keywordlink',
  'madcap:relatedtopics', 'madcap:shortcut', 'madcap:helpcontrol', 'madcap:microcontentproxy',
  'madcap:elasticsearchbarproxy', 'madcap:promotionproxy', 'madcap:feedbackproxy',
]);

/** Admonition types: NOTE, TIP, WARNING, IMPORTANT, CAUTION, EXAMPLE. */
export const ADMON_CLASS: Record<string, string> = {
  note: 'NOTE', tip: 'TIP', hint: 'TIP', warning: 'WARNING', important: 'IMPORTANT', attention: 'IMPORTANT',
  caution: 'CAUTION', danger: 'CAUTION', example: 'EXAMPLE',
};
export const LABEL_CLASS_RX = /^(note|tip|hint|warning|important|attention|caution|danger|example)indiv$/i;
export const LABEL_WORDS: Record<string, string> = {
  note: 'NOTE', tip: 'TIP', hint: 'TIP', warning: 'WARNING', important: 'IMPORTANT', attention: 'IMPORTANT',
  caution: 'CAUTION', danger: 'CAUTION', example: 'EXAMPLE', hinweis: 'NOTE', tipp: 'TIP', warnung: 'WARNING',
  wichtig: 'IMPORTANT', achtung: 'WARNING', vorsicht: 'CAUTION', gefahr: 'CAUTION', beispiel: 'EXAMPLE',
};
export const LABEL_TEXT_RX = new RegExp(`^(${Object.keys(LABEL_WORDS).join('|')})\\s*:$`, 'i');

/** Code languages that need a different name in the output (empty = no language). */
export const LANG: Record<string, string> = {
  plaintext: '', text: '', 'c#': 'csharp', 'c++': 'cpp', 'f#': 'fsharp', 'objective-c': 'objectivec',
};

export function findChild(el: Element, tag: string): Element | undefined {
  return el.children.find((c): c is Element => isEl(c) && c.tagName === tag);
}

export function detach(node: AnyNode) {
  const p = node.parent;
  if (!p) return;
  const i = p.children.indexOf(node as any);
  if (i >= 0) p.children.splice(i, 1);
  if (node.prev) node.prev.next = node.next;
  if (node.next) node.next.prev = node.prev;
  node.parent = node.prev = node.next = null;
}

/** "711px" → "711", "50%" → "50%". */
export function px(v: string | undefined): string | undefined {
  if (!v) return undefined;
  const m = v.trim().match(/^(\d+(?:\.\d+)?)(px|%)?$/i);
  if (!m) return undefined;
  return m[2] === '%' ? `${m[1]}%` : String(Math.round(parseFloat(m[1])));
}

export function isVideo(el: Element): boolean {
  const t = el.tagName;
  const src = el.attribs.src || el.attribs.data || '';
  if (t === 'video') return true;
  if (t === 'object' || t === 'embed')
    return 'madcap:html5video' in el.attribs || /\.(mp4|webm|ogg|ogv|mov|m4v)$/i.test(src) || /youtube|youtu\.be|vimeo/i.test(src);
  if (t === 'iframe') return /youtube|youtu\.be|vimeo/i.test(src);
  return false;
}

export function isDropped(el: Element): boolean {
  const t = el.tagName;
  if (DROP_TAGS.has(t) || t.startsWith('mso:') || t.startsWith('o:')) return true;
  if (t === 'iframe' && !isVideo(el)) return true;
  return false;
}

export function isBlock(el: Element): boolean {
  if (BLOCK_TAGS.has(el.tagName)) return true;
  if (el.tagName === 'madcap:equation') return equationTex(el).display;
  if (el.tagName === 'img' || el.tagName === 'br') return false;
  if (isVideo(el)) return true;
  return el.children.some((c) => isEl(c) && !isDropped(c) && isBlock(c));
}

/** Admonition type from the element's class (div.note, p.warning, …). */
export function admonOf(el: Element): string | undefined {
  for (const c of classes(el)) {
    const t = ADMON_CLASS[c.toLowerCase()];
    if (t) return t;
  }
  return undefined;
}

export interface LabelInfo {
  type: string;
  text: string;
  rest: AnyNode[];
  node: Element;
  byWord: boolean;
}

/**
 * Detect a leading admonition label ("Note:", <span class="noteInDiv">Note</span>, …).
 * `inAdmonition`: the paragraph is the first one inside a note/tip/… container,
 * where a bare label word without colon (e.g. <i>Note</i>) is a label too.
 */
export function splitLabel(kids: AnyNode[], inAdmonition = false): LabelInfo | null {
  let i = 0;
  while (i < kids.length && isText(kids[i]) && isWsText(kids[i])) i++;
  const first = kids[i];
  if (!isEl(first) || !['span', 'b', 'strong', 'i', 'em'].includes(first.tagName)) return null;
  const txt = rawText([first]).replace(/[\s ]+/g, ' ').trim();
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
export function paragraphLabel(p: Element): { type: string; text: string; byWord: boolean } | null {
  const cls = classes(p).map((c) => c.match(LABEL_CLASS_RX)).find(Boolean);
  if (!cls) return null;
  const text = rawText(p.children).replace(/[\s ]+/g, ' ').trim().replace(/:$/, '').trim();
  const word = text.match(/^([\p{L}]+)\s*(?::|$)/u);
  const byWord = !!(word && LABEL_WORDS[word[1].toLowerCase()]);
  return { type: byWord ? LABEL_WORDS[word![1].toLowerCase()] : ADMON_CLASS[cls[1].toLowerCase()], text, byWord };
}

/**
 * Title to show for an admonition label: '' for generic labels ("Note:", "Hinweis"),
 * otherwise the label without a leading "Tip:" ("Tip: Create X" → "Create X").
 */
export function labelTitle(label: string | undefined): string {
  let lbl = (label || '').replace(/[:\s]+$/, '').trim();
  const pre = lbl.match(/^([\p{L}]+)\s*:\s*(.+)$/u);
  if (pre && pre[1].toLowerCase() in LABEL_WORDS) lbl = pre[2].trim();
  return !lbl || lbl.toLowerCase() in LABEL_WORDS ? '' : lbl;
}

/**
 * Remove the label from an admonition container (div.note …): either a label
 * paragraph (<p class="noteInDiv">) or a label element at the start of the first
 * paragraph. Returns the label text and, if the label names another kind of box
 * ("Tip" in an example box), that type. Idempotent (result cached on the element).
 */
export function takeContainerLabel(el: Element, type: string): { type: string; label: string } {
  if (el.attribs['data-flare-label'] !== undefined)
    return { type: el.attribs['data-flare-type'] || type, label: el.attribs['data-flare-label'] };
  let label = '';
  const firstEl = el.children.find((c) => !(isText(c) && isWsText(c)));
  const holder = isEl(firstEl) && firstEl.tagName === 'p' ? firstEl : el;
  const pLab = holder !== el ? paragraphLabel(holder) : null;
  if (pLab) {
    label = pLab.text;
    if (pLab.byWord && pLab.type !== type) el.attribs['data-flare-type'] = type = pLab.type;
    detach(holder);
  } else {
    const lab = splitLabel(holder.children, true);
    if (lab) {
      label = lab.text;
      if (lab.byWord && lab.type !== type) el.attribs['data-flare-type'] = type = lab.type;
      detach(lab.node);
      if (holder !== el && !holder.children.some((c) => !(isText(c) && isWsText(c)))) detach(holder);
    } else if (holder !== el) {
      // a plain first paragraph that is only the label word: <div class="note"><p>Note</p><p>…</p></div>
      const txt = rawText(holder.children).replace(/[\s\u00a0]+/g, ' ').trim();
      const word = txt.match(/^([\p{L}]+)\s*:?$/u);
      const t = word && LABEL_WORDS[word[1].toLowerCase()];
      if (t) {
        label = word![1];
        if (t !== type) el.attribs['data-flare-type'] = type = t;
        detach(holder);
      }
    }
  }
  el.attribs['data-flare-label'] = label;
  return { type, label };
}

/**
 * Items of an <ol>/<ul>. Flare tolerates content directly inside the list; it
 * belongs to the preceding item (that is how it renders). Content before the
 * first <li> is returned as `pre`.
 */
export function listItems(el: Element): { items: { li: Element; nodes: AnyNode[] }[]; pre: AnyNode[] } {
  const items: { li: Element; nodes: AnyNode[] }[] = [];
  const pre: AnyNode[] = [];
  for (const c of el.children) {
    if (isEl(c) && c.tagName === 'li') {
      items.push({ li: c, nodes: [...c.children] });
      continue;
    }
    if (isText(c) && isWsText(c)) continue;
    if (!isEl(c) && !isText(c)) continue;
    if (isEl(c) && isDropped(c)) continue;
    (items.length ? items[items.length - 1].nodes : pre).push(c);
  }
  return { items, pre };
}

/** CSS list-style-type (or type attribute) normalised: decimal, lower-alpha, upper-alpha, lower-roman, upper-roman, none, … */
export function listStyleType(el: Element): string | undefined {
  const v = styleProp(el, 'list-style-type') || el.attribs.type;
  if (!v) return undefined;
  const map: Record<string, string> = {
    '1': 'decimal', a: 'lower-alpha', A: 'upper-alpha', i: 'lower-roman', I: 'upper-roman',
    'lower-latin': 'lower-alpha', 'upper-latin': 'upper-alpha',
  };
  return map[v] ?? map[v.toLowerCase()] ?? v.toLowerCase();
}

export interface TableModel {
  rows: { tr: Element; head: boolean; cells: Element[] }[];
  hasHeader: boolean;
  colCount: number;
  /** Relative column widths from <col>, when every column has one. */
  widths?: string[];
  caption?: Element;
}

export function tableModel(el: Element): TableModel | null {
  const rows: { tr: Element; head: boolean; cells: Element[] }[] = [];
  const cellsOf = (tr: Element) => tr.children.filter((c): c is Element => isEl(c) && (c.tagName === 'td' || c.tagName === 'th'));
  const walk = (n: Element, inHead: boolean) => {
    for (const c of n.children) {
      if (!isEl(c)) continue;
      if (c.tagName === 'tr') rows.push({ tr: c, head: inHead, cells: cellsOf(c) });
      else if (c.tagName === 'thead' || c.tagName === 'tbody' || c.tagName === 'tfoot') walk(c, c.tagName === 'thead');
    }
  };
  walk(el, false);
  if (!rows.length) return null;
  const first = rows[0].cells;
  const hasHeader = rows[0].head || (first.length > 0 && first.every((c) => c.tagName === 'th'));

  let colCount = 0;
  let pending: number[] = [];
  for (const r of rows) {
    const occ = pending.map((x) => x > 0);
    let col = 0;
    for (const c of r.cells) {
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
  if (!colCount) return null;

  const cols: Element[] = [];
  for (const c of el.children) {
    if (!isEl(c)) continue;
    if (c.tagName === 'col') cols.push(c);
    if (c.tagName === 'colgroup') cols.push(...c.children.filter((x): x is Element => isEl(x) && x.tagName === 'col'));
  }
  let widths: string[] | undefined;
  const w = cols.map((c) => px(styleProp(c, 'width') || c.attribs.width));
  if (cols.length === colCount && w.every((x) => x && !x.endsWith('%'))) widths = w as string[];
  else if (cols.length === colCount && w.every((x) => x && x.endsWith('%'))) widths = w.map((x) => x!.replace('%', ''));
  return { rows, hasHeader, colCount, widths, caption: findChild(el, 'caption') };
}

export function span(c: Element, a: string): number {
  return Math.max(1, parseInt(c.attribs[a] || '1', 10) || 1);
}

/** Source of a video element: src/data attribute or first <source>. */
export function videoSource(el: Element): string {
  let src = el.attribs.src || el.attribs.data || '';
  if (!src) {
    const s = el.children.find((c): c is Element => isEl(c) && c.tagName === 'source');
    src = s?.attribs.src || '';
  }
  return src;
}

/** Code of a MadCap:codeSnippet: text, language, line numbers, caption element. */
export function codeSnippetInfo(el: Element): { code: string; lang: string; linenums: boolean; caption?: Element } {
  const caption = findChild(el, 'madcap:codesnippetcaption');
  const body = findChild(el, 'madcap:codesnippetbody') ?? el;
  const rawLang = (styleProp(body, 'mc-code-lang') || '').trim().toLowerCase();
  const lang = rawLang in LANG ? LANG[rawLang] : rawLang.replace(/[^a-z0-9+#-]/g, '');
  const linenums = /^true$/i.test(body.attribs['madcap:uselinenumbers'] || '');
  return { code: rawText(body.children), lang, linenums, caption };
}

/** Alt text of an image: alt attribute or a readable file name. */
export function imageAlt(el: Element, src: string): string {
  const alt = (el.attribs.alt || '').replace(/[\s ]+/g, ' ').trim();
  if (alt) return alt;
  const base = src.replace(/^.*[\\/]/, '').replace(/\.[^.]+$/, '');
  return base.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[-_]+/g, ' ').trim();
}

/**
 * Display size of an image: from width/height attributes or inline style, else
 * from the project stylesheet (e.g. `p img.IconInline { height: 18px }`). A
 * height without width is converted to the equivalent width using the image's
 * real dimensions, because renderers tend to ignore a height attribute.
 */
export function imageSize(
  el: Element,
  src: string,
  classSizes?: Map<string, { width?: string; height?: string }>,
  dimensions?: (src: string) => { width: number; height: number } | null,
): { width?: string; height?: string } {
  let w = px(el.attribs.width || styleProp(el, 'width'));
  let h = px(el.attribs.height || styleProp(el, 'height'));
  if (!w && !h) {
    for (const c of classes(el)) {
      const size = classSizes?.get(c.toLowerCase());
      if (size) {
        w = size.width;
        h = size.height;
      }
    }
  }
  if (!w && h && !h.endsWith('%') && dimensions) {
    const dim = dimensions(src);
    if (dim && dim.height > 0) w = String(Math.max(1, Math.round((Number(h) * dim.width) / dim.height)));
  }
  return w ? { width: w } : h ? { height: h } : {};
}

/**
 * TeX of a MadCap:equation: Flare stores LaTeX as $…$ (in the text) or $$…$$ / \[…\] (display).
 * MathML or other content gives tex undefined (written as plain text).
 */
export function equationTex(el: Element): { tex?: string; display: boolean } {
  if (el.children.some((c) => isEl(c) && /(^|:)math$/.test(c.tagName))) return { display: false };
  const raw = rawText(el.children).trim();
  let m = /^\$\$([\s\S]*)\$\$$/.exec(raw) || /^\\\[([\s\S]*)\\\]$/.exec(raw);
  if (m) return { tex: m[1].trim(), display: true };
  m = /^\$([\s\S]*)\$$/.exec(raw) || /^\\\(([\s\S]*)\\\)$/.exec(raw);
  if (m) return { tex: m[1].trim(), display: false };
  return raw ? { tex: raw, display: false } : { display: false };
}

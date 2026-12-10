/**
 * Small helpers shared by the Flare → AsciiDoc pipeline.
 */
import { closeSync, existsSync, openSync, readSync, readdirSync } from 'fs';
import { basename, dirname, relative, sep } from 'path';
import type { AnyNode, Element, Text } from 'domhandler';

export function toPosix(p: string): string {
  return p.split(sep).join('/');
}

/** Posix-style relative path from directory `fromDir` to `to`. */
export function relPosix(fromDir: string, to: string): string {
  return toPosix(relative(fromDir, to)).normalize('NFC');
}

/** Lowercase ASCII slug: "02 Planung/01-01 CreatActivity" → "02-planung-01-01-creatactivity". */
export function slug(s: string): string {
  return s
    .toLowerCase()
    .replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss')
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/** A valid AsciiDoc/XML id built from an arbitrary anchor name. */
export function sanitizeId(s: string): string {
  let id = s.trim().replace(/[^\p{L}\p{N}_.:-]+/gu, '_');
  if (!id) id = '_anchor';
  if (!/^[\p{L}_:]/u.test(id)) id = '_' + id;
  return id;
}

/** Element id for Writerside: ASCII (ä → ae …) since ids end up in URLs, starts with a letter. */
export function writersideId(s: string): string {
  let id = s
    .trim()
    .replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue')
    .replace(/Ä/g, 'Ae').replace(/Ö/g, 'Oe').replace(/Ü/g, 'Ue').replace(/ß/g, 'ss')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^A-Za-z0-9_.-]+/g, '_');
  if (!id) id = 'anchor';
  return /^[A-Za-z]/.test(id) ? id : (id.startsWith('_') ? 'a' : 'a_') + id;
}

/** AsciiDoc attribute name for a Flare variable "Set.Name". */
export function attrNameFor(varName: string): string {
  const s = slug(varName);
  return /^[a-z]/.test(s) ? s : 'var-' + s;
}

/** Decode a text file, honouring UTF-8/UTF-16 byte order marks. */
export function decodeText(buf: Buffer): string {
  if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe) return buf.subarray(2).toString('utf16le');
  if (buf.length >= 2 && buf[0] === 0xfe && buf[1] === 0xff) {
    const swapped = Buffer.from(buf.subarray(2));
    swapped.swap16();
    return swapped.toString('utf16le');
  }
  let s = buf.toString('utf8');
  if (s.charCodeAt(0) === 0xfeff) s = s.slice(1);
  return s;
}

export function isEl(n: AnyNode | null | undefined): n is Element {
  return !!n && (n.type === 'tag' || n.type === 'script' || n.type === 'style');
}

export function isText(n: AnyNode | null | undefined): n is Text {
  return !!n && n.type === 'text';
}

export function isWsText(n: AnyNode): boolean {
  return isText(n) && !/[^\s\u00a0]/.test(n.data);
}

export function classes(el: Element): string[] {
  return (el.attribs?.class || '').split(/\s+/).filter(Boolean);
}

/** Value of one CSS property from an inline style attribute. */
export function styleProp(el: Element, prop: string): string | undefined {
  const style = el.attribs?.style;
  if (!style) return undefined;
  const re = new RegExp(`(?:^|;)\\s*${prop.replace(/[-]/g, '\\-')}\\s*:\\s*([^;]+)`, 'i');
  const m = style.match(re);
  return m ? m[1].trim() : undefined;
}

/** Plain text content of a node tree (whitespace kept, <br> → newline). */
export function rawText(nodes: AnyNode[]): string {
  let out = '';
  for (const n of nodes) {
    if (isText(n)) out += n.data;
    else if (n.type === 'cdata') out += rawText((n as any).children || []);
    else if (isEl(n)) {
      if (n.tagName === 'br') out += '\n';
      else out += rawText(n.children);
    }
  }
  return out;
}

export function isExternalUrl(u: string): boolean {
  // a single letter followed by ':' is a Windows drive, not a scheme
  return /^[a-z][a-z0-9+.-]+:/i.test(u) || u.startsWith('//');
}

export function safeDecodeUri(s: string): string {
  try {
    return decodeURI(s);
  } catch {
    return s;
  }
}

/** Canonical (NFC) form of a path – macOS stores names decomposed (NFD), links use NFC. */
export function nfc(p: string): string {
  return p.normalize('NFC');
}

/** Find the real on-disk spelling of a path that may differ only in Unicode normalisation. */
export function fsPath(p: string): string {
  if (existsSync(p)) return p;
  for (const v of [p.normalize('NFD'), p.normalize('NFC')]) if (existsSync(v)) return v;
  const dir = dirname(p);
  if (dir === p) return p;
  const realDir = fsPath(dir);
  try {
    const want = basename(p).normalize('NFC');
    const hit = readdirSync(realDir).find((n) => n.normalize('NFC') === want);
    if (hit) return realDir + sep + hit;
  } catch {
    /* ignore */
  }
  return p;
}

/** Intrinsic pixel size of a PNG, GIF, JPEG or SVG file (header only), if it can be read. */
export function imageDimensions(path: string): { width: number; height: number } | null {
  let fd: number | undefined;
  try {
    fd = openSync(fsPath(path), 'r');
    const buf = Buffer.alloc(65536);
    const n = readSync(fd, buf, 0, buf.length, 0);
    const b = buf.subarray(0, n);
    if (b.length >= 24 && b.readUInt32BE(0) === 0x89504e47) return { width: b.readUInt32BE(16), height: b.readUInt32BE(20) };
    if (b.length >= 10 && b.toString('ascii', 0, 3) === 'GIF') return { width: b.readUInt16LE(6), height: b.readUInt16LE(8) };
    if (b.length >= 4 && b[0] === 0xff && b[1] === 0xd8) {
      let i = 2;
      while (i + 9 < b.length) {
        if (b[i] !== 0xff) return null;
        const marker = b[i + 1];
        const len = b.readUInt16BE(i + 2);
        if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker))
          return { height: b.readUInt16BE(i + 5), width: b.readUInt16BE(i + 7) };
        i += 2 + len;
      }
      return null;
    }
    const text = b.toString('utf8');
    if (/<svg[\s>]/i.test(text)) {
      const tag = text.match(/<svg[^>]*>/i)?.[0] ?? '';
      const num = (a: string) => {
        const m = tag.match(new RegExp(`\\s${a}\\s*=\\s*["']\\s*([\\d.]+)(px)?\\s*["']`, 'i'));
        return m ? parseFloat(m[1]) : NaN;
      };
      let w = num('width');
      let h = num('height');
      const vb = tag.match(/viewBox\s*=\s*["']\s*[-\d.]+[\s,]+[-\d.]+[\s,]+([\d.]+)[\s,]+([\d.]+)/i);
      if ((isNaN(w) || isNaN(h)) && vb) {
        w = parseFloat(vb[1]);
        h = parseFloat(vb[2]);
      }
      return isNaN(w) || isNaN(h) ? null : { width: w, height: h };
    }
    return null;
  } catch {
    return null;
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

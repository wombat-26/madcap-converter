/**
 * Flare's rules for condition tags in a target (Basic mode), used by the converter and the
 * condition dialog. Source: MadCap Flare help, "Associating Conditions With Targets" and
 * "Creating Basic and Advanced Tag Expressions".
 *
 *  - No tag set to include or exclude: everything is included (Flare's "inclusive system").
 *  - Some tags excluded (with or without included tags): tags without a setting are included.
 *  - Only included tags, none excluded: every tag that is not explicitly included is excluded.
 *
 * Content with several tags:
 *  - kept when one of its tags is explicitly included (Include overrides an exclusion),
 *  - otherwise dropped when one of its tags is excluded (explicitly, or implicitly by the rule above),
 *  - otherwise kept. Content without tags is always kept.
 *
 * No browser- or Node-specific imports: the web app evaluates the same rules.
 */

/** Normalised condition tag: no-break spaces and runs of spaces become one space. */
export function normalizeCondition(tag: string): string {
  return tag.replace(/ |&#160;/g, ' ').trim().replace(/\s+/g, ' ');
}

/** Tags of a madcap:conditions value ("Set.A, Set.B"). */
export function conditionList(value: string | undefined): string[] {
  if (!value) return [];
  return value.split(',').map(normalizeCondition).filter(Boolean);
}

export function conditionSet(tags: Iterable<string> | undefined): Set<string> {
  return new Set([...(tags ?? [])].map(normalizeCondition).filter(Boolean));
}

/** Whether a single tag is excluded under the target's settings (without looking at other tags). */
export function isTagExcluded(tag: string, exclude: Set<string>, include: Set<string>): boolean {
  if (include.has(tag)) return false;
  if (exclude.has(tag)) return true;
  // only included tags and no exclusions: everything else is excluded
  return include.size > 0 && exclude.size === 0;
}

/** Whether content with these tags is left out of the output. */
export function isContentExcluded(tags: string[], exclude: Set<string>, include: Set<string>): boolean {
  if (!tags.length) return false;
  if (tags.some((t) => include.has(t))) return false;
  return tags.some((t) => isTagExcluded(t, exclude, include));
}

/** Human-readable summary of which of Flare's cases applies. */
export type ConditionCase = 'none' | 'include-only' | 'exclude';
export function conditionCase(exclude: Set<string>, include: Set<string>): ConditionCase {
  if (!exclude.size && !include.size) return 'none';
  if (!exclude.size) return 'include-only';
  return 'exclude';
}

/** A parsed condition expression: tags joined with `and`, `or`, `not` and parentheses. */
export type CondExpr =
  | { kind: 'tag'; tag: string }
  | { kind: 'not'; expr: CondExpr }
  | { kind: 'and' | 'or'; items: CondExpr[] };

/**
 * What a target includes and excludes. `include` / `exclude` are matched against the tags of a
 * piece of content; Flare's rules for combining them are in `isContentExcludedByRule`.
 */
export interface ConditionRule {
  include?: CondExpr;
  exclude?: CondExpr;
}

function evalExpr(e: CondExpr, tags: Set<string>): boolean {
  switch (e.kind) {
    case 'tag':
      return tags.has(e.tag);
    case 'not':
      return !evalExpr(e.expr, tags);
    case 'and':
      return e.items.every((x) => evalExpr(x, tags));
    case 'or':
      return e.items.some((x) => evalExpr(x, tags));
  }
}

function anyOf(tags: Iterable<string>): CondExpr | undefined {
  const items: CondExpr[] = [...tags].map((tag) => ({ kind: 'tag', tag }));
  return items.length ? (items.length === 1 ? items[0] : { kind: 'or', items }) : undefined;
}

function orJoin(a: CondExpr | undefined, b: CondExpr | undefined): CondExpr | undefined {
  if (!a) return b;
  if (!b) return a;
  const items = (e: CondExpr) => (e.kind === 'or' ? e.items : [e]);
  return { kind: 'or', items: [...items(a), ...items(b)] };
}

/** Rule from include/exclude tag lists (the condition dialog, --include/--exclude). */
export function ruleFromLists(exclude: Iterable<string> | undefined, include: Iterable<string> | undefined): ConditionRule {
  return { include: anyOf(conditionSet(include)), exclude: anyOf(conditionSet(exclude)) };
}

/** Both rules apply: content is included when either includes it, excluded when either excludes it. */
export function mergeRules(a: ConditionRule, b: ConditionRule): ConditionRule {
  return { include: orJoin(a.include, b.include), exclude: orJoin(a.exclude, b.exclude) };
}

export function isEmptyRule(rule: ConditionRule): boolean {
  return !rule.include && !rule.exclude;
}

/**
 * Flare's rules (see top of file) for any expression: content without tags is kept; content
 * matching the include expression is kept; otherwise content matching the exclude expression is
 * dropped; with an include expression and no exclude expression, everything else is dropped too.
 * For tag lists this is the same as `isContentExcluded`.
 */
export function isContentExcludedByRule(tags: string[], rule: ConditionRule): boolean {
  if (!tags.length || isEmptyRule(rule)) return false;
  const set = new Set(tags);
  if (rule.include && evalExpr(rule.include, set)) return false;
  if (rule.exclude && evalExpr(rule.exclude, set)) return true;
  return !!rule.include && !rule.exclude;
}

export interface ConditionExpression {
  /** Every tag named in include[...] / exclude[...]. */
  include: string[];
  exclude: string[];
  /** Uses `and`, `not` or parentheses (Flare's Advanced mode); evaluated by `rule`. */
  advanced: boolean;
  rule: ConditionRule;
  /** Parts that could not be read (they are ignored). */
  errors: string[];
}

type Token = { t: 'tag'; v: string } | { t: 'op'; v: 'and' | 'or' | 'not' } | { t: '(' } | { t: ')' };

function tokenize(src: string, errors: string[]): Token[] {
  const out: Token[] = [];
  const rx = /\s*(?:"([^"]*)"|'([^']*)'|(\()|(\))|(,)|([^\s(),"']+))/gy;
  let m: RegExpExecArray | null;
  while (rx.lastIndex < src.length && (m = rx.exec(src))) {
    if (m[1] !== undefined || m[2] !== undefined) out.push({ t: 'tag', v: normalizeCondition(m[1] ?? m[2] ?? '') });
    else if (m[3]) out.push({ t: '(' });
    else if (m[4]) out.push({ t: ')' });
    else if (m[5]) out.push({ t: 'op', v: 'or' }); // "A", "B" reads as a list
    else if (m[6]) {
      const w = m[6].toLowerCase();
      if (w === 'and' || w === 'or' || w === 'not') out.push({ t: 'op', v: w });
      else out.push({ t: 'tag', v: normalizeCondition(m[6]) });
    }
  }
  if (src.slice(rx.lastIndex).trim()) errors.push(`unreadable: ${src.slice(rx.lastIndex).trim()}`);
  return out;
}

/** Recursive descent: or < and < not < (…) / tag. */
function parseTokens(tokens: Token[], errors: string[]): CondExpr | undefined {
  let i = 0;
  const orExpr = (): CondExpr | undefined => {
    const items: CondExpr[] = [];
    const first = andExpr();
    if (first) items.push(first);
    while (tokens[i]?.t === 'op' && (tokens[i] as any).v === 'or') {
      i++;
      const next = andExpr();
      if (next) items.push(next);
    }
    return items.length > 1 ? { kind: 'or', items } : items[0];
  };
  const andExpr = (): CondExpr | undefined => {
    const items: CondExpr[] = [];
    const first = notExpr();
    if (first) items.push(first);
    while (tokens[i]?.t === 'op' && (tokens[i] as any).v === 'and') {
      i++;
      const next = notExpr();
      if (next) items.push(next);
    }
    return items.length > 1 ? { kind: 'and', items } : items[0];
  };
  const notExpr = (): CondExpr | undefined => {
    const tok = tokens[i];
    if (tok?.t === 'op' && tok.v === 'not') {
      i++;
      const inner = notExpr();
      return inner ? { kind: 'not', expr: inner } : undefined;
    }
    if (tok?.t === '(') {
      i++;
      const inner = orExpr();
      if (tokens[i]?.t === ')') i++;
      else errors.push('missing ")"');
      return inner;
    }
    if (tok?.t === 'tag') {
      i++;
      return tok.v ? { kind: 'tag', tag: tok.v } : undefined;
    }
    if (tok) {
      errors.push(`unexpected ${tok.t === 'op' ? tok.v : tok.t}`);
      i++;
    }
    return undefined;
  };
  const e = orExpr();
  if (i < tokens.length) errors.push('unexpected text after the expression');
  return e;
}

function tagsOf(e: CondExpr | undefined, out: string[] = []): string[] {
  if (!e) return out;
  if (e.kind === 'tag') out.push(e.tag);
  else if (e.kind === 'not') tagsOf(e.expr, out);
  else e.items.forEach((x) => tagsOf(x, out));
  return out;
}

function isPlainList(e: CondExpr | undefined): boolean {
  return !e || e.kind === 'tag' || (e.kind === 'or' && e.items.every((x) => x.kind === 'tag'));
}

/**
 * The ConditionTagExpression of a target. Basic mode writes `include["A" or "B"], exclude["C"]`;
 * Advanced mode may use `and`, `not` and parentheses inside the brackets
 * (`include[Primary.Website and not (Primary.AllPrint and Primary.PDFB)]`). Tags may be quoted or
 * bare. Several include[] (or exclude[]) parts are joined with `or`.
 */
export function parseConditionExpression(expression: string | undefined): ConditionExpression {
  const out: ConditionExpression = { include: [], exclude: [], advanced: false, rule: {}, errors: [] };
  if (!expression || !expression.trim()) return out;
  const src = expression.replace(/&quot;/g, '"');
  const parts: { kind: 'include' | 'exclude'; body: string }[] = [];
  let rest = '';
  let pos = 0;
  const head = /(include|exclude)\s*\[/gi;
  let m: RegExpExecArray | null;
  while ((m = head.exec(src))) {
    rest += src.slice(pos, m.index);
    // the matching "]" (tags in quotes may contain "]")
    let j = head.lastIndex;
    let quote = '';
    for (; j < src.length; j++) {
      const c = src[j];
      if (quote) {
        if (c === quote) quote = '';
      } else if (c === '"' || c === "'") quote = c;
      else if (c === ']') break;
    }
    parts.push({ kind: m[1].toLowerCase() as 'include' | 'exclude', body: src.slice(head.lastIndex, j) });
    pos = j + 1;
    head.lastIndex = pos;
  }
  rest += src.slice(pos);
  if (/[^\s,]/.test(rest)) out.errors.push(`text outside include[] / exclude[] is ignored: ${rest.replace(/[\s,]+/g, ' ').trim()}`);
  for (const part of parts) {
    const expr = parseTokens(tokenize(part.body, out.errors), out.errors);
    if (!expr) continue;
    out.rule[part.kind] = orJoin(out.rule[part.kind], expr);
  }
  out.include = [...new Set(tagsOf(out.rule.include))];
  out.exclude = [...new Set(tagsOf(out.rule.exclude))];
  out.advanced = !isPlainList(out.rule.include) || !isPlainList(out.rule.exclude);
  return out;
}

/**
 * AsciiDoc attribute for content with these condition tags when conditions are kept: the content
 * is wrapped in `ifndef::<name>[]` … `endif::<name>[]`, and the book of every target that drops it
 * sets the attribute. Example: "Status.XX Deprecated" → `flare-drop-status-xx-deprecated`.
 */
export function conditionAttribute(value: string | string[]): string {
  const tags = (Array.isArray(value) ? value : conditionList(value)).map((t) =>
    t
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, ''),
  );
  return 'flare-drop-' + [...new Set(tags.filter(Boolean))].sort().join('--');
}

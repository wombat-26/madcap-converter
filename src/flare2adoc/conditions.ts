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

export interface ConditionExpression {
  include: string[];
  exclude: string[];
  /** The expression uses more than include[...]/exclude[...] (and/or/not, parentheses): only the tag lists are used. */
  advanced: boolean;
}

/**
 * The ConditionTagExpression of a target, e.g.
 * `include["Target Presentation.PDF"], exclude["Target Presentation.Online Help"]`.
 * Basic expressions are read completely. For an advanced expression (operators, parentheses)
 * the tags mentioned in include[] / exclude[] are returned and `advanced` is set.
 */
export function parseConditionExpression(expression: string | undefined): ConditionExpression {
  const out: ConditionExpression = { include: [], exclude: [], advanced: false };
  if (!expression || !expression.trim()) return out;
  const rest = expression.replace(/(include|exclude)\s*\[([^\]]*)\]/gi, (_, kind: string, list: string) => {
    const tags = [...list.matchAll(/"([^"]*)"|'([^']*)'/g)].map((m) => normalizeCondition(m[1] ?? m[2] ?? ''));
    (kind.toLowerCase() === 'include' ? out.include : out.exclude).push(...tags.filter(Boolean));
    return ' ';
  });
  out.advanced = /[^\s,]/.test(rest);
  return out;
}

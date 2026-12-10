/**
 * Flare targets (Project/Targets/**.fltar): the settings that decide what a build contains.
 * Read here: condition expression, master TOC and variable overrides. Everything else
 * (skins, stylesheets, page layouts, output formats) does not apply to AsciiDoc/Writerside.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'fs';
import { basename, extname, join } from 'path';
import * as cheerio from 'cheerio';
import { parseConditionExpression, type ConditionRule } from './conditions';
import { formatFlareDate, projectPrimaryToc, type FlareProject } from './project';
import { decodeText, nfc, safeDecodeUri, slug } from './util';

export interface FlareTarget {
  /** File name without extension, e.g. "Benutzerhandbuch". */
  name: string;
  file: string;
  /** Target type as stored by Flare (PDF, WebHelp2, HTML5 ...). */
  type: string;
  comment?: string;
  /** Absolute path of the master TOC (only when the file exists). */
  masterToc?: string;
  expression?: string;
  /** Tags named in include[...] / exclude[...] (for display). */
  include: string[];
  exclude: string[];
  /** The expression uses `and`, `not` or parentheses (Flare's Advanced mode). */
  advancedExpression: boolean;
  /** The parsed expression, as applied. */
  rule: ConditionRule;
  /** "Set.Name" → value (variable overrides of the target). */
  variables: Map<string, string>;
  warnings: string[];
}

function walkFiles(dir: string, depth = 4): string[] {
  let entries: string[];
  try {
    entries = readdirSync(dir);
  } catch {
    return [];
  }
  const out: string[] = [];
  for (const e of entries.sort()) {
    const p = join(dir, e);
    try {
      if (statSync(p).isDirectory()) {
        if (depth > 0) out.push(...walkFiles(p, depth - 1));
      } else if (extname(e).toLowerCase() === '.fltar') out.push(p);
    } catch {
      /* unreadable – skip */
    }
  }
  return out;
}

/**
 * Variable overrides are stored as `<Variables><Variable Name="Set/Name">value</Variable></Variables>`
 * (Flare 2024–2026); `Type="DateTime"` values are date patterns like in a .flvar.
 */
export function parseTarget(
  file: string,
  xml: string,
  project: Pick<FlareProject, 'root'> & { language?: string },
  now = new Date(),
): FlareTarget {
  const $ = cheerio.load(xml, { xml: true });
  const root = $('CatapultTarget').first();
  const attr = (n: string) => {
    const v = root.attr(n);
    return v === undefined || v === '' ? undefined : v;
  };
  const expression = attr('ConditionTagExpression');
  const cond = parseConditionExpression(expression);
  const warnings: string[] = [];
  const name = nfc(basename(file, extname(file)));
  for (const e of cond.errors) warnings.push(`target "${name}": condition expression ${expression}: ${e}`);

  let masterToc: string | undefined;
  const tocAttr = attr('MasterToc');
  if (tocAttr) {
    const rel = safeDecodeUri(tocAttr).replace(/\\/g, '/').replace(/^\/+/, '');
    const abs = nfc(join(project.root, rel));
    if (existsSync(abs)) masterToc = abs;
    else warnings.push(`target "${name}": master TOC ${tocAttr} not found`);
  }

  // variable overrides: "General/CompanyName" in a target, "General.CompanyName" everywhere else
  const variables = new Map<string, string>();
  const lang = attr('TargetLanguage') ?? project.language ?? 'en-us';
  root.find('Variables > Variable').each((_, el) => {
    const n = $(el).attr('Name');
    if (!n) return;
    const key = n.includes('/') ? n.replace('/', '.') : n;
    const value = ($(el).attr('EvaluatedDefinition') ?? $(el).text()).replace(/\u00a0/g, ' ');
    variables.set(key, /^DateTime/i.test($(el).attr('Type') || '') ? formatFlareDate(value, now, lang) : value);
  });

  return {
    name,
    file,
    type: attr('Type') ?? '',
    comment: attr('Comment'),
    masterToc,
    expression,
    include: cond.include,
    exclude: cond.exclude,
    advancedExpression: cond.advanced,
    rule: cond.rule,
    variables,
    warnings,
  };
}

/** All targets of a project (Project/Targets and subfolders), sorted by name. */
export function loadTargets(project: Pick<FlareProject, 'root'> & { language?: string }): FlareTarget[] {
  const dir = join(project.root, 'Project', 'Targets');
  if (!existsSync(dir)) return [];
  return walkFiles(dir)
    .map((f) => parseTarget(f, decodeText(readFileSync(f)), project))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** Targets matching the given names (case-insensitive, exact or by slug); no names → all. */
export function selectTargets(targets: FlareTarget[], names?: string[]): FlareTarget[] {
  if (!names?.length) return targets;
  const wanted = names.map((n) => slug(n));
  return targets.filter((t) => wanted.includes(slug(t.name)));
}

/** Unique folder names for the output of each target. */
export function targetFolders(targets: FlareTarget[]): Map<FlareTarget, string> {
  const used = new Set<string>();
  const out = new Map<FlareTarget, string>();
  for (const t of targets) {
    const base = slug(t.name) || 'target';
    let n = base;
    for (let i = 2; used.has(n); i++) n = `${base}-${i}`;
    used.add(n);
    out.set(t, n);
  }
  return out;
}

/**
 * The TOC a target is built from, as in Flare: the target's own TOC, else the project's primary
 * TOC, else the first TOC of the project. `note` says when it was not the target's own.
 */
export function targetToc(target: FlareTarget, project: Pick<FlareProject, 'root' | 'tocs'>): { toc?: string; note?: string } {
  if (target.masterToc) return { toc: target.masterToc };
  const primary = projectPrimaryToc(project.root);
  if (primary) return { toc: primary, note: `target "${target.name}" has no TOC: the project's primary TOC ${basename(primary)} is used` };
  const first = project.tocs[0];
  if (first) return { toc: first, note: `target "${target.name}" has no TOC and the project none set: the first TOC ${basename(first)} is used, as Flare does` };
  return {};
}

/** Conditions, TOC and variables of a target on top of the user's options (the user's tag lists still apply). */
export function optionsForTarget<T extends { excludeConditions?: string[]; includeConditions?: string[]; conditionExpression?: string }>(
  target: FlareTarget,
  options: T,
  toc = target.masterToc,
): T & { tocs?: string[]; variableOverrides: Map<string, string> } {
  return {
    ...options,
    conditionExpression: [options.conditionExpression, target.expression].filter((e) => e?.trim()).join(', ') || undefined,
    tocs: toc ? [toc] : undefined,
    variableOverrides: target.variables,
  };
}

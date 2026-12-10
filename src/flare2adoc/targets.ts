/**
 * Flare targets (Project/Targets/**.fltar): the settings that decide what a build contains.
 * Read here: condition expression, master TOC and variable overrides. Everything else
 * (skins, stylesheets, page layouts, output formats) does not apply to AsciiDoc/Writerside.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'fs';
import { basename, extname, join } from 'path';
import * as cheerio from 'cheerio';
import { conditionSet, parseConditionExpression } from './conditions';
import type { FlareProject } from './project';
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
  include: string[];
  exclude: string[];
  /** The condition expression is advanced; only its include/exclude tag lists are applied. */
  advancedExpression: boolean;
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

export function parseTarget(file: string, xml: string, project: Pick<FlareProject, 'root'>): FlareTarget {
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
  if (cond.advanced) {
    warnings.push(`target "${name}": advanced condition expression (${expression}); only its include[]/exclude[] tags are applied`);
  }

  let masterToc: string | undefined;
  const tocAttr = attr('MasterToc');
  if (tocAttr) {
    const rel = safeDecodeUri(tocAttr).replace(/\\/g, '/').replace(/^\/+/, '');
    const abs = nfc(join(project.root, rel));
    if (existsSync(abs)) masterToc = abs;
    else warnings.push(`target "${name}": master TOC ${tocAttr} not found`);
  }

  // variable overrides: <Variables><Variable Name="Set.Name">value</Variable></Variables>
  const variables = new Map<string, string>();
  root.find('Variables Variable, Variable').each((_, el) => {
    const n = $(el).attr('Name');
    if (!n) return;
    variables.set(n, ($(el).attr('EvaluatedDefinition') ?? $(el).text()).replace(/ /g, ' '));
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
    variables,
    warnings,
  };
}

/** All targets of a project (Project/Targets and subfolders), sorted by name. */
export function loadTargets(project: Pick<FlareProject, 'root'>): FlareTarget[] {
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

/** Conditions and TOC of a target on top of the user's options (tag lists are merged). */
export function optionsForTarget<T extends { excludeConditions?: string[]; includeConditions?: string[] }>(
  target: FlareTarget,
  options: T,
): T & { tocs?: string[]; variableOverrides: Map<string, string> } {
  return {
    ...options,
    excludeConditions: [...conditionSet([...(options.excludeConditions ?? []), ...target.exclude])],
    includeConditions: [...conditionSet([...(options.includeConditions ?? []), ...target.include])],
    tocs: target.masterToc ? [target.masterToc] : undefined,
    variableOverrides: target.variables,
  };
}

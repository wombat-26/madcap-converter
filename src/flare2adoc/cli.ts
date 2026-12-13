#!/usr/bin/env node
/**
 * flare2adoc – convert a MadCap Flare project (or a single topic) to AsciiDoc.
 *
 *   npx tsx src/flare2adoc/cli.ts <project-dir|topic.htm> <out> [options]
 *
 * Options
 *   --exclude <Set.Tag>    exclude a condition tag (repeatable)
 *   --include <Set.Tag>    include a condition tag (repeatable); rules as in a Flare target (conditions.ts)
 *   --inline-variables     write variable values instead of {attributes}
 *   --no-books             do not create book-*.adoc master documents per TOC
 *   --no-resources         do not copy images/videos
 *   --collapsible          keep dropdowns collapsible (default: titles become headings)
 *   --rename               name output files after the topic title (h1)
 *   --writerside           write a Writerside help module (topics/*.md, images/, v.list, *.tree) instead of AsciiDoc
 *   --no-collapsible       Writerside: dropdowns as plain chapters (default: collapsible chapters)
 *   --targets              one output folder per Flare target (its conditions, master TOC and variables)
 *   --target <Name>        like --targets, only for this target (repeatable)
 *   --list-targets         list the project's targets and exit
 *   --keep-conditions      keep conditions: AsciiDoc ifndef/endif (books set the attributes), Writerside
 *                          <if instance> (one instance per target or TOC); topics once, in one folder
 *   --snippet-files        write snippet blocks as files (AsciiDoc: _snippets/ + include::, Writerside: snippets
 *                          library + <include>) instead of repeating them in every topic
 *   --apple-icons          AsciiDoc: admonition icons from the Apple SF Symbols set (:icon-set: apple, macOS only)
 *   --validate             render every result with Asciidoctor and report problems
 */
import { copyFileSync, existsSync, mkdirSync, statSync, writeFileSync } from 'fs';
import { basename, dirname, join, relative } from 'path';
import {
  convertProject,
  convertProjectTargets,
  convertProjectTargetsToWriterside,
  convertProjectToWriterside,
  convertTopicFile,
  convertTopicFileToWriterside,
  loadProject,
  loadTargets,
} from './index';
import { targetToc } from './targets';
import { validateFiles } from './validate';

const args = process.argv.slice(2);
const flags = new Set(args.filter((a) => a.startsWith('--') && a !== '--exclude' && a !== '--include' && a !== '--target'));
const exclude: string[] = [];
const include: string[] = [];
const targetNames: string[] = [];
const pos: string[] = [];
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--exclude') exclude.push(args[++i]);
  else if (args[i] === '--include') include.push(args[++i]);
  else if (args[i] === '--target') targetNames.push(args[++i]);
  else if (!args[i].startsWith('--')) pos.push(args[i]);
}
if (flags.has('--list-targets') && pos.length >= 1) {
  const project = loadProject(pos[0]);
  const targets = loadTargets(project);
  if (!targets.length) console.log('no targets (Project/Targets/*.fltar)');
  for (const t of targets) {
    const { toc, note } = targetToc(t, project);
    const tocText = toc ? relative(project.root, toc) + (t.masterToc ? '' : ' (fallback)') : '(none)';
    const expr = t.expression ? t.expression + (t.advancedExpression ? ' (advanced)' : '') : '(no conditions)';
    console.log(`${t.name}  [${t.type || '?'}]  TOC: ${tocText}  conditions: ${expr}${t.variables.size ? `  variable overrides: ${t.variables.size}` : ''}`);
    [...t.warnings, ...(note ? [note] : [])].forEach((w) => console.warn('warn:', w));
  }
  process.exit(0);
}
if (pos.length < 2) {
  console.error('usage: flare2adoc <project-dir|topic.htm> <out> [--exclude Set.Tag] [--include Set.Tag] [--inline-variables] [--no-books] [--no-resources] [--collapsible] [--rename] [--writerside] [--targets | --target <Name>] [--list-targets] [--validate]');
  process.exit(2);
}
const [input, out] = pos;
const opts = {
  excludeConditions: exclude,
  includeConditions: include,
  inlineVariables: flags.has('--inline-variables'),
  books: !flags.has('--no-books'),
  copyResources: !flags.has('--no-resources'),
  collapsible: flags.has('--collapsible'),
  renameFiles: flags.has('--rename'),
  keepConditions: flags.has('--keep-conditions'),
  appleIcons: flags.has('--apple-icons'),
  snippetFiles: flags.has('--snippet-files'),
};

const useTargets = flags.has('--targets') || targetNames.length > 0;
if (useTargets && statSync(input).isFile()) {
  console.error('--targets needs a Flare project folder, not a single topic');
  process.exit(2);
}

if (useTargets && flags.has('--writerside')) {
  const rep = convertProjectTargetsToWriterside(input, out, { ...opts, targetNames, collapsible: !flags.has('--no-collapsible') });
  const seenWs = new Set<object>();
  for (const t of rep.targets) {
    if (!t.report) {
      console.log(`target:    ${t.target.name}  skipped (${t.skippedReason})`);
      continue;
    }
    if (opts.keepConditions) {
      console.log(`target:    ${t.target.name}  → instance in ${relative(process.cwd(), t.outDir)}`);
      if (seenWs.has(t.report)) continue;
      seenWs.add(t.report);
      console.log(`topics:    ${t.report.topics.length} (shared, conditions kept as instance filters)`);
      t.report.missingMedia.forEach((m) => console.warn('missing:', m));
      t.report.warnings.forEach((w) => console.warn('warn:', w));
      continue;
    }
    console.log(`target:    ${t.target.name}  ${t.report.topics.length} topics, ${t.report.skipped.length} dropped by condition  → ${relative(process.cwd(), t.outDir)}`);
    t.report.missingMedia.forEach((m) => console.warn('missing:', m));
    t.report.warnings.forEach((w) => console.warn('warn:', `${t.target.name}: ${w}`));
  }
  rep.warnings.forEach((w) => console.warn('warn:', w));
  process.exit(0);
}

if (useTargets) {
  const t0 = Date.now();
  const rep = convertProjectTargets(input, out, { ...opts, targetNames });
  const files: string[] = [];
  const seen = new Set<object>();
  for (const t of rep.targets) {
    if (!t.report || t.skippedReason) {
      console.log(`target:    ${t.target.name}  skipped (${t.skippedReason})`);
      continue;
    }
    if (t.book) {
      // kept conditions: one shared report
      console.log(`target:    ${t.target.name}  → ${relative(process.cwd(), t.book)}`);
      if (seen.has(t.report)) continue;
      seen.add(t.report);
      console.log(`topics:    ${t.report.topics.length} (shared, conditions kept as ifndef)`);
      t.report.missingResources.forEach((m) => console.warn('missing:', m));
      t.report.warnings.forEach((w) => console.warn('warn:', w));
      files.push(...t.report.topics.map((x) => x.output), ...t.report.books);
      continue;
    }
    console.log(`target:    ${t.target.name}  ${t.report.topics.length} topics, ${t.report.skipped.length} dropped by condition  → ${relative(process.cwd(), t.outDir)}`);
    t.report.books.forEach((b) => console.log(`book:      ${relative(process.cwd(), b)}`));
    t.report.missingResources.forEach((m) => console.warn('missing:', m));
    t.report.warnings.forEach((w) => console.warn('warn:', `${t.target.name}: ${w}`));
    files.push(...t.report.topics.map((x) => x.output), ...t.report.books);
  }
  rep.warnings.forEach((w) => console.warn('warn:', w));
  console.log(`done in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
  if (flags.has('--validate')) report(validateFiles(files));
  process.exit(process.exitCode ?? 0);
}

if (flags.has('--writerside')) {
  if (statSync(input).isFile()) {
    const res = convertTopicFileToWriterside(input, { ...opts, collapsible: !flags.has('--no-collapsible') });
    const file = out.endsWith('.md') ? out : join(out, slugless(input) + '.md');
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, res.md);
    if (res.vlist) writeFileSync(join(dirname(file), 'v.list'), res.vlist);
    if (opts.copyResources && res.media.length) {
      mkdirSync(join(dirname(file), 'images'), { recursive: true });
      for (const m of res.media)
        if (existsSync(m)) copyFileSync(m, join(dirname(file), 'images', basename(m).normalize('NFC').replace(/[^\p{L}\p{N}._-]+/gu, '-')));
    }
    res.warnings.forEach((w) => console.warn('warn:', w));
    console.log(`wrote ${file}`);
  } else {
    const rep = convertProjectToWriterside(input, out, { ...opts, instances: opts.books, collapsible: !flags.has('--no-collapsible') });
    console.log(`project:   ${rep.projectRoot}`);
    console.log(`topics:    ${rep.topics.length} converted, ${rep.skipped.length} skipped by condition`);
    console.log(`media:     ${rep.mediaCopied} copied, ${rep.missingMedia.length} missing`);
    rep.instances.forEach((t) => console.log(`instance:  ${relative(process.cwd(), t)}`));
    rep.missingMedia.forEach((m) => console.warn('missing:', m));
    [...rep.warnings, ...rep.topics.flatMap((t) => t.warnings.map((w) => `${relative(rep.projectRoot, t.source)}: ${w}`))].forEach((w) =>
      console.warn('warn:', w),
    );
  }
  process.exit(0);
}

if (statSync(input).isFile()) {
  const res = convertTopicFile(input, opts);
  const file = out.endsWith('.adoc') ? out : join(out, res.title ? `${slugless(input)}.adoc` : 'topic.adoc');
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, res.adoc);
  if (res.variablesAdoc) writeFileSync(join(dirname(file), '_variables.adoc'), res.variablesAdoc);
  res.warnings.forEach((w) => console.warn('warn:', w));
  console.log(`wrote ${file}`);
  if (flags.has('--validate')) report(validateFiles([file]));
} else {
  const t0 = Date.now();
  const rep = convertProject(input, out, opts);
  console.log(`project:   ${rep.projectRoot}`);
  console.log(`topics:    ${rep.topics.length} converted, ${rep.skipped.length} skipped by condition`);
  console.log(`resources: ${rep.resourcesCopied} copied, ${rep.missingResources.length} missing`);
  rep.books.forEach((b) => console.log(`book:      ${relative(process.cwd(), b)}`));
  rep.missingResources.forEach((m) => console.warn('missing:', m));
  [...rep.warnings, ...rep.topics.flatMap((t) => t.warnings.map((w) => `${relative(rep.projectRoot, t.source)}: ${w}`))].forEach((w) =>
    console.warn('warn:', w),
  );
  console.log(`done in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
  if (flags.has('--validate')) report(validateFiles([...rep.topics.map((t) => t.output), ...rep.books]));
}

function slugless(p: string) {
  return p.replace(/^.*[\\/]/, '').replace(/\.html?$/i, '');
}

function report(results: { file: string; messages: string[] }[]) {
  const bad = results.filter((r) => r.messages.length);
  for (const r of bad) for (const m of r.messages) console.log(`asciidoctor: ${r.file}: ${m}`);
  console.log(`validated ${results.length} files with Asciidoctor: ${bad.length} with messages`);
  if (bad.length) process.exitCode = 1;
}

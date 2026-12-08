#!/usr/bin/env node
/**
 * flare2adoc – convert a MadCap Flare project (or a single topic) to AsciiDoc.
 *
 *   npx tsx src/flare2adoc/cli.ts <project-dir|topic.htm> <out> [options]
 *
 * Options
 *   --exclude <Set.Tag>    exclude a condition tag (repeatable)
 *   --inline-variables     write variable values instead of {attributes}
 *   --no-books             do not create book-*.adoc master documents per TOC
 *   --no-resources         do not copy images/videos
 *   --collapsible          keep dropdowns collapsible (default: titles become headings)
 *   --rename               name output files after the topic title (h1)
 *   --validate             render every result with Asciidoctor and report problems
 */
import { mkdirSync, statSync, writeFileSync } from 'fs';
import { dirname, join, relative } from 'path';
import { convertProject, convertTopicFile } from './index.js';
import { validateFiles } from './validate.js';

const args = process.argv.slice(2);
const flags = new Set(args.filter((a) => a.startsWith('--') && a !== '--exclude'));
const exclude: string[] = [];
const pos: string[] = [];
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--exclude') exclude.push(args[++i]);
  else if (!args[i].startsWith('--')) pos.push(args[i]);
}
if (pos.length < 2) {
  console.error('usage: flare2adoc <project-dir|topic.htm> <out> [--exclude Set.Tag] [--inline-variables] [--no-books] [--no-resources] [--collapsible] [--rename] [--validate]');
  process.exit(2);
}
const [input, out] = pos;
const opts = {
  excludeConditions: exclude,
  inlineVariables: flags.has('--inline-variables'),
  books: !flags.has('--no-books'),
  copyResources: !flags.has('--no-resources'),
  collapsible: flags.has('--collapsible'),
  renameFiles: flags.has('--rename'),
};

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

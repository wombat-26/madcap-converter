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
 *   --validate             render every result with Asciidoctor and report problems
 */
import { copyFileSync, existsSync, mkdirSync, statSync, writeFileSync } from 'fs';
import { basename, dirname, join, relative } from 'path';
import { convertProject, convertProjectToWriterside, convertTopicFile, convertTopicFileToWriterside } from './index';
import { validateFiles } from './validate';

const args = process.argv.slice(2);
const flags = new Set(args.filter((a) => a.startsWith('--') && a !== '--exclude' && a !== '--include'));
const exclude: string[] = [];
const include: string[] = [];
const pos: string[] = [];
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--exclude') exclude.push(args[++i]);
  else if (args[i] === '--include') include.push(args[++i]);
  else if (!args[i].startsWith('--')) pos.push(args[i]);
}
if (pos.length < 2) {
  console.error('usage: flare2adoc <project-dir|topic.htm> <out> [--exclude Set.Tag] [--include Set.Tag] [--inline-variables] [--no-books] [--no-resources] [--collapsible] [--rename] [--writerside] [--validate]');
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
};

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

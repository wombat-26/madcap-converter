/**
 * Flare targets (.fltar): condition expression, master TOC and variable overrides,
 * one output folder per target. Neutral project, no customer content.
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { BatchService } from '../src/core/services/batch-service';
import { parseConditionExpression } from '../src/flare2adoc/conditions';
import { convertProjectTargets, convertProjectTargetsToWriterside, loadProject, loadTargets, parseTarget } from '../src/flare2adoc/index';

const topic = (title: string, tags: string | null, body: string) =>
  `<?xml version="1.0" encoding="utf-8"?>
<html xmlns:MadCap="http://www.madcapsoftware.com/Schemas/MadCap.xsd"${tags ? ` MadCap:conditions="${tags}"` : ''}>
  <head><title>${title}</title></head>
  <body><h1>${title}</h1>${body}</body>
</html>`;

const toc = (...links: string[]) =>
  `<?xml version="1.0" encoding="utf-8"?>\n<CatapultToc Version="1">\n${links
    .map((l) => `  <TocEntry Title="[%=System.LinkedTitle%]" Link="/Content/${l}.htm" />`)
    .join('\n')}\n</CatapultToc>`;

const target = (attrs: string, inner = '') =>
  `﻿<?xml version="1.0" encoding="utf-8"?>\n<CatapultTarget Version="2" ${attrs}>${inner}</CatapultTarget>`;

let root: string;
let project: string;
let out: string;

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), 'flare-targets-'));
  project = join(root, 'Manual');
  const content = join(project, 'Content');
  const proj = join(project, 'Project');
  for (const d of [content, join(proj, 'TOCs'), join(proj, 'Targets', 'PDF'), join(proj, 'Targets', 'Online'), join(proj, 'VariableSets')])
    mkdirSync(d, { recursive: true });
  writeFileSync(join(project, 'Manual.flprj'), '<?xml version="1.0" encoding="utf-8"?><CatapultProject />');
  writeFileSync(
    join(proj, 'VariableSets', 'General.flvar'),
    `<?xml version="1.0" encoding="utf-8"?>
<CatapultVariableSet><Variable Name="Product" EvaluatedDefinition="Acme Basic">Acme Basic</Variable></CatapultVariableSet>`,
  );
  writeFileSync(
    join(content, 'Intro.htm'),
    topic(
      'Intro',
      null,
      `<p>Welcome to <MadCap:variable name="General.Product" />.</p>
       <p MadCap:conditions="Output.Online">Click the link in the online help.</p>
       <p MadCap:conditions="Output.Print">See the printed appendix.</p>
       <p MadCap:conditions="Status.Deprecated">Old way.</p>
       <p MadCap:conditions="Output.Print, Status.Deprecated">Old printed way.</p>`,
    ),
  );
  writeFileSync(join(content, 'PrintOnly.htm'), topic('Print Only Topic', 'Output.Print', '<p>Only in print.</p>'));
  writeFileSync(join(content, 'OnlineOnly.htm'), topic('Online Only Topic', 'Output.Online', '<p>Only online.</p>'));
  writeFileSync(join(content, 'Old.htm'), topic('Old Topic', 'Status.Deprecated', '<p>Old.</p>'));
  writeFileSync(join(proj, 'TOCs', 'Print.fltoc'), toc('Intro', 'PrintOnly', 'OnlineOnly'));
  writeFileSync(join(proj, 'TOCs', 'Web.fltoc'), toc('Intro', 'OnlineOnly', 'Old'));
  writeFileSync(join(proj, 'TOCs', 'Empty.fltoc'), toc());
  writeFileSync(
    join(proj, 'Targets', 'PDF', 'Handbook.fltar'),
    target(
      `Type="PDF" MasterToc="/Project/TOCs/Print.fltoc" ConditionTagExpression="include[&quot;Output.Print&quot;], exclude[&quot;Output.Online&quot;]"`,
      '<Variables><Variable Name="General.Product" EvaluatedDefinition="Acme Pro">Acme Pro</Variable></Variables>',
    ),
  );
  writeFileSync(
    join(proj, 'Targets', 'Online', 'Web Help.fltar'),
    target(`Type="WebHelp2" MasterToc="/Project/TOCs/Web.fltoc" ConditionTagExpression="exclude[&quot;Status.Deprecated&quot;]"`),
  );
  writeFileSync(join(proj, 'Targets', 'PDF', 'Review.fltar'), target(`Type="PDF" MasterToc="/Project/TOCs/Empty.fltoc"`));
  writeFileSync(
    join(proj, 'Targets', 'PDF', 'Advanced.fltar'),
    target(`Type="PDF" MasterToc="/Project/TOCs/Print.fltoc" ConditionTagExpression="(include[&quot;Output.Print&quot;] or include[&quot;Output.Online&quot;]) and not exclude[&quot;Status.Deprecated&quot;]"`),
  );
  out = join(root, 'out');
});

afterAll(() => rmSync(root, { recursive: true, force: true }));

describe('parseConditionExpression', () => {
  it('reads basic include/exclude lists', () => {
    expect(parseConditionExpression('include["A.One", "A.Two"], exclude["B.Three"]')).toEqual({
      include: ['A.One', 'A.Two'],
      exclude: ['B.Three'],
      advanced: false,
    });
  });
  it('keeps spaces inside tags and normalises no-break spaces', () => {
    expect(parseConditionExpression('exclude["Status.XX Deprecated"]').exclude).toEqual(['Status.XX Deprecated']);
  });
  it('empty expression means no conditions', () => {
    expect(parseConditionExpression(undefined)).toEqual({ include: [], exclude: [], advanced: false });
    expect(parseConditionExpression('  ')).toEqual({ include: [], exclude: [], advanced: false });
  });
  it('flags operators and parentheses as advanced and still returns the tags', () => {
    const e = parseConditionExpression('(include["A.X"] or include["A.Y"]) and not exclude["B.Z"]');
    expect(e.advanced).toBe(true);
    expect(e.include).toEqual(['A.X', 'A.Y']);
    expect(e.exclude).toEqual(['B.Z']);
  });
});

describe('loadTargets', () => {
  it('finds targets in subfolders with type, TOC, tags and variable overrides', () => {
    const targets = loadTargets(loadProject(project));
    expect(targets.map((t) => t.name)).toEqual(['Advanced', 'Handbook', 'Review', 'Web Help']);
    const h = targets.find((t) => t.name === 'Handbook')!;
    expect(h.type).toBe('PDF');
    expect(h.masterToc).toMatch(/Print\.fltoc$/);
    expect(h.include).toEqual(['Output.Print']);
    expect(h.exclude).toEqual(['Output.Online']);
    expect(h.variables.get('General.Product')).toBe('Acme Pro');
    expect(targets.find((t) => t.name === 'Advanced')!.warnings.join()).toMatch(/advanced condition expression/);
  });
  it('warns about a master TOC that does not exist', () => {
    const t = parseTarget('/x/T.fltar', target('MasterToc="/Project/TOCs/Missing.fltoc"'), { root: project });
    expect(t.masterToc).toBeUndefined();
    expect(t.warnings.join()).toMatch(/master TOC .* not found/);
  });
});

describe('convertProjectTargets (AsciiDoc)', () => {
  let rep: ReturnType<typeof convertProjectTargets>;
  beforeAll(() => {
    rep = convertProjectTargets(project, out, { inlineVariables: false });
  });
  const run = (name: string) => rep.targets.find((t) => t.target.name === name)!;
  const book = (name: string) => readFileSync(run(name).report!.books[0], 'utf8');

  it('writes one folder per target with only its TOC as book', () => {
    expect(readdirSync(out).sort()).toEqual(['advanced', 'handbook', 'web-help']);
    expect(run('Handbook').report!.books).toHaveLength(1);
    expect(run('Handbook').report!.books[0]).toMatch(/book-print\.adoc$/);
    expect(run('Web Help').report!.books[0]).toMatch(/book-web\.adoc$/);
  });

  it('applies the target conditions (PDF: include Print, exclude Online)', () => {
    const b = book('Handbook');
    expect(b).toContain('Only in print.');
    expect(b).toContain('See the printed appendix.');
    expect(b).not.toContain('online help.');
    expect(b).not.toContain('Only online.');
    // Status.Deprecated has no setting in this target: tags without a setting are included
    expect(b).toContain('Old way.');
    expect(b).toContain('Old printed way.');
    expect(existsSync(join(out, 'handbook', 'OnlineOnly.adoc'))).toBe(false);
  });

  it('applies exclude-only targets (online: exclude Deprecated)', () => {
    const b = book('Web Help');
    expect(b).toContain('Only online.');
    expect(b).toContain('Click the link in the online help.');
    expect(b).not.toContain('Old way.');
    expect(b).not.toContain('Old printed way.');
    expect(existsSync(join(out, 'web-help', 'Old.adoc'))).toBe(false);
  });

  it('uses the variable overrides of the target', () => {
    expect(book('Handbook')).toContain('{general-product}');
    expect(readFileSync(join(out, 'handbook', '_variables.adoc'), 'utf8')).toContain(':general-product: Acme Pro');
    expect(readFileSync(join(out, 'web-help', '_variables.adoc'), 'utf8')).toContain(':general-product: Acme Basic');
  });

  it('skips targets whose TOC is empty and reports why', () => {
    expect(run('Review').report).toBeUndefined();
    expect(run('Review').skippedReason).toBe('master TOC has no topics');
    expect(existsSync(join(out, 'review'))).toBe(false);
  });

  it('warns about advanced expressions', () => {
    expect(rep.warnings.join('\n')).toMatch(/Advanced.*advanced condition expression/);
  });

  it('limits the run to the requested targets, unknown names are reported', () => {
    const only = convertProjectTargets(project, join(root, 'out-one'), { targetNames: ['handbook', 'Nope'] });
    expect(only.targets.map((t) => t.target.name)).toEqual(['Handbook']);
    expect(only.warnings.join()).toMatch(/Not all requested targets exist/);
  });

  it('merges conditions given in the options with the target', () => {
    const o = join(root, 'out-merge');
    const r = convertProjectTargets(project, o, { targetNames: ['Web Help'], excludeConditions: ['Output.Online'] });
    const b = readFileSync(r.targets[0].report!.books[0], 'utf8');
    expect(b).not.toContain('Only online.');
    expect(b).not.toContain('Old way.');
  });
});

describe('convertProjectTargetsToWriterside', () => {
  it('writes one module per target with its instance and variables', () => {
    const o = join(root, 'out-ws');
    const rep = convertProjectTargetsToWriterside(project, o, { targetNames: ['Handbook', 'Web Help'] });
    expect(rep.targets.map((t) => t.target.name)).toEqual(['Handbook', 'Web Help']);
    const hb = join(o, 'handbook');
    expect(existsSync(join(hb, 'writerside.cfg'))).toBe(true);
    expect(readFileSync(join(hb, 'v.list'), 'utf8')).toContain('Acme Pro');
    expect(readFileSync(join(o, 'web-help', 'v.list'), 'utf8')).toContain('Acme Basic');
    const topics = readdirSync(join(hb, 'topics')).join(' ');
    expect(topics).toMatch(/print-only/i);
    expect(topics).not.toMatch(/online-only/i);
    expect(readdirSync(join(o, 'web-help', 'topics')).join(' ')).not.toMatch(/old-topic/i);
  });
});

describe('BatchService with useTargets', () => {
  it('writes the targets into subfolders (AsciiDoc) and reports skipped ones', async () => {
    const o = join(root, 'out-batch');
    const res = await new BatchService().convertFolder(project, o, { format: 'asciidoc', useTargets: true, copyImages: false });
    expect(existsSync(join(o, 'handbook', 'book-print.adoc'))).toBe(true);
    expect(existsSync(join(o, 'web-help', 'book-web.adoc'))).toBe(true);
    expect(res.convertedFiles).toBeGreaterThan(0);
    expect(res.errors.map((e) => e.file)).toContain('target Review');
  });
  it('writes one Writerside module per target', async () => {
    const o = join(root, 'out-batch-ws');
    await new BatchService().convertFolder(project, o, { format: 'writerside-markdown', useTargets: true, copyImages: false });
    expect(existsSync(join(o, 'handbook', 'writerside.cfg'))).toBe(true);
    expect(existsSync(join(o, 'web-help', 'writerside.cfg'))).toBe(true);
  });
  it('without useTargets nothing changes: one conversion into the output folder', async () => {
    const o = join(root, 'out-batch-plain');
    await new BatchService().convertFolder(project, o, { format: 'asciidoc', copyImages: false });
    expect(existsSync(join(o, 'handbook'))).toBe(false);
    expect(existsSync(join(o, 'Intro.adoc'))).toBe(true);
  });
});

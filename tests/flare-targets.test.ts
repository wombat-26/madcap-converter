/**
 * Flare targets (.fltar): condition expression, master TOC and variable overrides,
 * one output folder per target. Neutral project, no customer content.
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { BatchService } from '../src/core/services/batch-service';
import { parseConditionExpression } from '../src/flare2adoc/conditions';
import { conditionFilter } from '../src/flare2adoc/preprocess';
import { convertProjectTargets, convertProjectTargetsToWriterside, loadProject, loadTargets, parseTarget } from '../src/flare2adoc/index';
import { targetToc } from '../src/flare2adoc/targets';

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
      '<Variables><Variable Name="General/Product">Acme Pro</Variable><Variable Name="General/Built" Type="DateTime">yyyy</Variable></Variables>',
    ),
  );
  writeFileSync(
    join(proj, 'Targets', 'Online', 'Web Help.fltar'),
    target(`Type="WebHelp2" MasterToc="/Project/TOCs/Web.fltoc" ConditionTagExpression="exclude[&quot;Status.Deprecated&quot;]"`),
  );
  writeFileSync(join(proj, 'Targets', 'PDF', 'Review.fltar'), target(`Type="PDF" MasterToc="/Project/TOCs/Empty.fltoc"`));
  writeFileSync(
    join(proj, 'Targets', 'PDF', 'Advanced.fltar'),
    target(`Type="PDF" MasterToc="/Project/TOCs/Print.fltoc" ConditionTagExpression="include[Output.Print and not Status.Deprecated]"`),
  );
  out = join(root, 'out');
});

afterAll(() => rmSync(root, { recursive: true, force: true }));

describe('parseConditionExpression', () => {
  const pick = (e: string) => {
    const r = parseConditionExpression(e);
    return { include: r.include, exclude: r.exclude, advanced: r.advanced, errors: r.errors };
  };
  it('reads basic include/exclude lists (Basic mode joins tags with "or")', () => {
    expect(pick('include["A.One" or "A.Two"], exclude["B.Three"]')).toEqual({
      include: ['A.One', 'A.Two'],
      exclude: ['B.Three'],
      advanced: false,
      errors: [],
    });
  });
  it('reads bare tags, mixed with quoted ones, and parts without a comma between them', () => {
    expect(pick('include[Default.OnlineOnly or Default.Test] exclude[General.Deprecated or "Status.XX Deprecated"]')).toEqual({
      include: ['Default.OnlineOnly', 'Default.Test'],
      exclude: ['General.Deprecated', 'Status.XX Deprecated'],
      advanced: false,
      errors: [],
    });
  });
  it('keeps spaces inside quoted tags and normalises no-break spaces', () => {
    expect(pick('exclude["Status.XX\u00a0Deprecated"]').exclude).toEqual(['Status.XX Deprecated']);
  });
  it('empty expression means no conditions', () => {
    expect(parseConditionExpression(undefined).rule).toEqual({});
    expect(parseConditionExpression('  ').rule).toEqual({});
  });
  it('flags and/not/parentheses as advanced', () => {
    const e = pick('include[Primary.Website and not (Primary.AllPrint and Primary.PDFB)]');
    expect(e.advanced).toBe(true);
    expect(e.include).toEqual(['Primary.Website', 'Primary.AllPrint', 'Primary.PDFB']);
    expect(e.errors).toEqual([]);
  });
  it('reports text it cannot read', () => {
    expect(pick('include["A.X"], "B.Y"').errors.join()).toMatch(/outside include/);
    expect(pick('include[("A.X" or "A.Y"]').errors.join()).toMatch(/missing "\)"/);
  });
});

describe('expressions evaluated with Flare\'s rules', () => {
  const dropped = (expr: string, tags: string) => conditionFilter({ conditionExpression: expr })(tags || undefined);
  // MadCap help, "Creating Basic and Advanced Tag Expressions"
  it('include[A or B]: either tag keeps the content, other tagged content is dropped (only includes)', () => {
    const e = 'include[Primary.AllPrint or Primary.Website]';
    expect(dropped(e, 'Primary.AllPrint')).toBe(false);
    expect(dropped(e, 'Primary.Website')).toBe(false);
    expect(dropped(e, 'Primary.PDFA')).toBe(true);
    expect(dropped(e, '')).toBe(false);
  });
  it('include[A and B]: only content with both tags matches', () => {
    const e = 'include[Primary.AllPrint and Primary.Website]';
    expect(dropped(e, 'Primary.AllPrint, Primary.Website')).toBe(false);
    expect(dropped(e, 'Primary.AllPrint, Primary.Website, Primary.PDFA')).toBe(false);
    expect(dropped(e, 'Primary.AllPrint')).toBe(true);
  });
  it('include[A and B and not C]: drops content that also has C', () => {
    const e = 'include[Primary.AllPrint and Primary.Website and not Primary.PDFA]';
    expect(dropped(e, 'Primary.AllPrint, Primary.Website')).toBe(false);
    expect(dropped(e, 'Primary.AllPrint, Primary.Website, Primary.PDFA')).toBe(true);
  });
  it('include[A and not (B and C)]: A content stays unless it has both B and C', () => {
    const e = 'include[Primary.Website and not (Primary.AllPrint and Primary.PDFB)]';
    expect(dropped(e, 'Primary.Website')).toBe(false);
    expect(dropped(e, 'Primary.Website, Primary.PDFB')).toBe(false);
    expect(dropped(e, 'Primary.Website, Primary.AllPrint, Primary.PDFB')).toBe(true);
  });
  it('include and exclude: an included match wins, otherwise an excluded one drops, unlisted tags stay', () => {
    const e = 'include["T.PDF"], exclude["T.Online" or "S.Old"]';
    expect(dropped(e, 'T.PDF, T.Online')).toBe(false);
    expect(dropped(e, 'T.Online')).toBe(true);
    expect(dropped(e, 'S.Done, S.Old')).toBe(true);
    expect(dropped(e, 'S.Done')).toBe(false);
  });
  it('is the same as the tag-list rules for Basic expressions', () => {
    const viaLists = conditionFilter({ includeConditions: ['T.PDF'], excludeConditions: ['T.Online', 'S.Old'] });
    const viaExpr = conditionFilter({ conditionExpression: 'include["T.PDF"], exclude["T.Online" or "S.Old"]' });
    for (const tags of ['T.PDF', 'T.Online', 'T.PDF, T.Online', 'S.Old, S.Done', 'S.Done', 'X.Y', ''])
      expect(viaExpr(tags || undefined)).toBe(viaLists(tags || undefined));
  });
  it('adds the dialog lists to the expression', () => {
    const f = conditionFilter({ conditionExpression: 'exclude["S.Old"]', excludeConditions: ['T.Online'] });
    expect(f('S.Old')).toBe(true);
    expect(f('T.Online')).toBe(true);
    expect(f('T.PDF')).toBe(false);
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
    expect(h.variables.get('General.Built')).toBe(String(new Date().getFullYear()));
    expect(targets.find((t) => t.name === 'Advanced')!.advancedExpression).toBe(true);
  });
  it('warns about a master TOC that does not exist', () => {
    const t = parseTarget('/x/T.fltar', target('MasterToc="/Project/TOCs/Missing.fltoc"'), { root: project });
    expect(t.masterToc).toBeUndefined();
    expect(t.warnings.join()).toMatch(/master TOC .* not found/);
  });
});

describe('targetToc', () => {
  it("uses the target's TOC, else the project's primary TOC, else the first TOC (MadCap help, Primary TOC)", () => {
    const p = loadProject(project);
    const own = loadTargets(p).find((t) => t.name === 'Handbook')!;
    expect(targetToc(own, p)).toEqual({ toc: own.masterToc });
    const none = parseTarget(join(project, 'Project', 'Targets', 'X.fltar'), target('Type="PDF"'), p);
    const first = targetToc(none, p);
    expect(first.toc).toMatch(/Empty\.fltoc$/); // alphabetically first
    expect(first.note).toMatch(/first TOC Empty\.fltoc/);
    const withPrimary = join(root, 'Primary');
    mkdirSync(join(withPrimary, 'Project', 'TOCs'), { recursive: true });
    writeFileSync(join(withPrimary, 'Project', 'TOCs', 'A.fltoc'), toc());
    writeFileSync(join(withPrimary, 'Project', 'TOCs', 'Main.fltoc'), toc());
    writeFileSync(join(withPrimary, 'P.flprj'), '<CatapultProject MasterToc="/Project/TOCs/Main.fltoc" />');
    const pp = loadProject(withPrimary);
    const r = targetToc(parseTarget(join(withPrimary, 'T.fltar'), target('Type="PDF"'), pp), pp);
    expect(r.toc).toMatch(/Main\.fltoc$/);
    expect(r.note).toMatch(/primary TOC Main\.fltoc/);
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

  it('evaluates advanced expressions (include[Print and not Deprecated])', () => {
    const b = book('Advanced');
    expect(b).toContain('See the printed appendix.');
    expect(b).toContain('Only in print.');
    expect(b).not.toContain('Old printed way.');
    expect(b).not.toContain('Old way.');
    expect(b).not.toContain('online help.');
  });

  it('reports parts of an expression it cannot read', () => {
    const t = parseTarget('/x/T.fltar', target('ConditionTagExpression="include[&quot;A.X&quot;] or &quot;B.Y&quot;"'), { root: project });
    expect(t.warnings.join()).toMatch(/outside include/);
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

describe('tags that no tag set defines', () => {
  // Seen in a Flare HTML5 build: with include["Status.4 Completed" and "Target Group.User"], topics tagged
  // only with a tag missing from Status.flcts were in the output, topics tagged Status.XX Deprecated were not.
  let proj: string;
  beforeAll(() => {
    proj = join(root, 'Sets');
    const c = join(proj, 'Content');
    const sets = join(proj, 'Project', 'ConditionTagSets');
    for (const d of [c, sets, join(proj, 'Project', 'TOCs'), join(proj, 'Project', 'Targets')]) mkdirSync(d, { recursive: true });
    writeFileSync(join(proj, 'Sets.flprj'), '<CatapultProject />');
    const set = (name: string, tags: string[]) =>
      writeFileSync(
        join(sets, `${name}.flcts`),
        `<?xml version="1.0" encoding="utf-8"?>\n<CatapultConditionTagSet>${tags.map((t) => `<ConditionTag Name="${t}" BackgroundColor="#ff0000" />`).join('')}</CatapultConditionTagSet>`,
      );
    set('Status', ['Done', 'Old']);
    set('Group', ['User', 'Admin']);
    writeFileSync(join(c, 'UserDone.htm'), topic('User Done', 'Status.Done, Group.User', '<p>u</p>'));
    writeFileSync(join(c, 'AdminDone.htm'), topic('Admin Done', 'Status.Done, Group.Admin', '<p>a</p>'));
    writeFileSync(join(c, 'Legacy.htm'), topic('Legacy', 'Status.Legacy', '<p>l</p>'));
    writeFileSync(join(c, 'Old.htm'), topic('Old', 'Status.Legacy, Status.Old', '<p>o</p>'));
    writeFileSync(join(proj, 'Project', 'TOCs', 'Main.fltoc'), toc('UserDone', 'AdminDone', 'Legacy', 'Old'));
    writeFileSync(
      join(proj, 'Project', 'Targets', 'Web.fltar'),
      target('Type="WebHelp2" MasterToc="/Project/TOCs/Main.fltoc" ConditionTagExpression="include[&quot;Status.Done&quot; and &quot;Group.User&quot;]"'),
    );
  });

  it('are ignored: content with only undefined tags counts as untagged', () => {
    const rep = convertProjectTargets(proj, join(root, 'out-sets'), { copyResources: false });
    const topics = rep.targets[0].report!.topics.map((t) => t.title).sort();
    expect(topics).toEqual(['Legacy', 'User Done']);
  });

  it('still count when the user names them', () => {
    const rep = convertProjectTargets(proj, join(root, 'out-sets-2'), { copyResources: false, excludeConditions: ['Status.Legacy'] });
    const titles = rep.targets[0].report!.topics.map((t) => t.title);
    expect(titles).not.toContain('Legacy');
    expect(titles).toContain('User Done');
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

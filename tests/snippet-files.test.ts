/**
 * Snippet files: block snippets become files in _snippets/ that topics and books include; the
 * rendered text equals the text of a run that inserts the snippets in place.
 */
import { execFileSync } from 'child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import * as cheerio from 'cheerio';
import { convertProject, convertProjectTargets, convertProjectToWriterside } from '../src/flare2adoc/index';

const NS = 'xmlns:MadCap="http://www.madcapsoftware.com/Schemas/MadCap.xsd"';
const doc = (body: string, attrs = '') => `<?xml version="1.0" encoding="utf-8"?><html ${NS}${attrs}><head><title>T</title></head><body>${body}</body></html>`;
const target = (attrs: string) => `<?xml version="1.0" encoding="utf-8"?><CatapultTarget Version="2" ${attrs} />`;

function text(file: string): string {
  const out = execFileSync(process.execPath, [join(__dirname, 'utils', 'render-adoc.cjs'), file], { encoding: 'utf8' });
  const { html, messages } = JSON.parse(out) as { html: string; messages: string[] };
  expect(messages).toEqual([]);
  return cheerio.load(html).root().text().replace(/\s+/g, ' ').trim();
}

let root: string;
let project: string;
beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), 'snip-files-'));
  project = join(root, 'P');
  const c = join(project, 'Content');
  for (const d of [join(c, 'Snippets'), join(c, 'Images'), join(c, 'Sub'), join(project, 'Project', 'TOCs'), join(project, 'Project', 'Targets'), join(project, 'Project', 'VariableSets')])
    mkdirSync(d, { recursive: true });
  writeFileSync(join(project, 'P.flprj'), '<CatapultProject />');
  writeFileSync(join(c, 'Images', 'icon.png'), Buffer.from('89504e470d0a1a0a', 'hex'));
  writeFileSync(
    join(project, 'Project', 'VariableSets', 'General.flvar'),
    '<CatapultVariableSet><Variable Name="Product" EvaluatedDefinition="Acme">Acme</Variable></CatapultVariableSet>',
  );
  // shared block: variable, image, condition, nested snippet
  writeFileSync(
    join(c, 'Snippets', 'Shared.flsnp'),
    doc(`<p>Shared for <MadCap:variable name="General.Product" /> <img src="../Images/icon.png" alt="icon" />.</p>
      <p MadCap:conditions="Out.Print">Print only.</p><p MadCap:conditions="Out.Web">Web only.</p>
      <MadCap:snippetBlock src="Inner.flsnp" />`),
  );
  writeFileSync(join(c, 'Snippets', 'Inner.flsnp'), doc('<p>Inner text.</p>'));
  // not self-contained: heading → stays in place
  writeFileSync(join(c, 'Snippets', 'WithHeading.flsnp'), doc('<h2>Own heading</h2><p>Heading body.</p>'));
  writeFileSync(join(c, 'Snippets', 'Word.flsnp'), doc('<p>word</p>'));
  writeFileSync(
    join(c, 'A.htm'),
    doc(`<h1>A</h1><MadCap:snippetBlock src="Snippets/Shared.flsnp" /><MadCap:snippetBlock src="Snippets/WithHeading.flsnp" />
      <p>An <MadCap:snippetText src="Snippets/Word.flsnp" /> inline.</p>
      <ul><li>Item<MadCap:snippetBlock src="Snippets/Inner.flsnp" /></li></ul>
      <MadCap:snippetBlock src="Snippets/Inner.flsnp" MadCap:conditions="Out.Print" />`),
  );
  writeFileSync(join(c, 'Sub', 'B.htm'), doc('<h1>B</h1><MadCap:snippetBlock src="../Snippets/Shared.flsnp" />'));
  writeFileSync(
    join(project, 'Project', 'TOCs', 'Main.fltoc'),
    '<CatapultToc Version="1"><TocEntry Title="A" Link="/Content/A.htm"><TocEntry Title="B" Link="/Content/Sub/B.htm" /></TocEntry></CatapultToc>',
  );
  writeFileSync(join(project, 'Project', 'Targets', 'Web.fltar'), target('Type="WebHelp2" MasterToc="/Project/TOCs/Main.fltoc" ConditionTagExpression="exclude[Out.Print]"'));
});
afterAll(() => rmSync(root, { recursive: true, force: true }));

describe('snippet files (AsciiDoc)', () => {
  test('writes _snippets/ files and includes them, topics and books render like the inserted run', () => {
    const files = join(root, 'files');
    const inline = join(root, 'inline');
    const opts = { excludeConditions: ['Out.Print'] };
    const rep = convertProject(project, files, { ...opts, snippetFiles: true });
    convertProject(project, inline, opts);
    expect(rep.warnings).toEqual([]);

    const shared = readFileSync(join(files, '_snippets/Snippets/Shared.adoc'), 'utf8');
    expect(shared).not.toMatch(/^= /m); // body only
    expect(shared).toContain('include::Inner.adoc[]');
    expect(shared).toContain('{flare-root}Images/icon.png');
    expect(shared).toContain('{general-product}');
    expect(shared).not.toContain('Print only');
    expect(existsSync(join(files, '_snippets/Snippets/Inner.adoc'))).toBe(true);

    const a = readFileSync(join(files, 'A.adoc'), 'utf8');
    expect(a).toContain('include::_snippets/Snippets/Shared.adoc[]');
    expect(a).toContain(':flare-root:');
    expect(a).toContain('Own heading'); // not self-contained → in place
    expect(a).not.toContain('WithHeading.adoc');
    expect(a).toContain('include::_variables.adoc[]'); // variable used only inside the snippet
    const b = readFileSync(join(files, 'Sub/B.adoc'), 'utf8');
    expect(b).toContain('include::../_snippets/Snippets/Shared.adoc[]');
    expect(b).toContain(':flare-root: ../');

    // the include inside a list item is written in place
    expect(a).toMatch(/Item[\s\S]*Inner text/);

    for (const f of ['A.adoc', 'Sub/B.adoc', 'book-main.adoc']) expect(text(join(files, f))).toBe(text(join(inline, f)));
  });

  test('kept conditions: snippet files carry the ifndef lines, books set the attributes', () => {
    const files = join(root, 'kept-files');
    const inline = join(root, 'kept-inline');
    const bookTargets = [{ name: 'web', toc: join(project, 'Project/TOCs/Main.fltoc'), conditions: { excludeConditions: ['Out.Print'] } }];
    const common = { keepConditions: true, bookTargets };
    convertProject(project, files, { ...common, snippetFiles: true });
    convertProject(project, inline, common);
    expect(readFileSync(join(files, '_snippets/Snippets/Shared.adoc'), 'utf8')).toMatch(/ifndef::flare-drop-[\w-]+\[\]\nPrint only\./);
    expect(readFileSync(join(files, 'A.adoc'), 'utf8')).toMatch(/ifndef::flare-drop-[\w-]+\[\]\ninclude::_snippets\/Snippets\/Inner\.adoc\[\]/);
    const t = text(join(files, 'book-web.adoc'));
    expect(t).toBe(text(join(inline, 'book-web.adoc')));
    expect(t).not.toContain('Print only');
    expect(t).toContain('Web only');
  });

  test('targets: every target folder has its own snippet files', () => {
    const out = join(root, 'targets');
    convertProjectTargets(project, out, { snippetFiles: true });
    expect(existsSync(join(out, 'web/_snippets/Snippets/Shared.adoc'))).toBe(true);
  });
});

describe('snippet files (Writerside)', () => {
  test('block snippets become <snippet> files that topics include', () => {
    const out = join(root, 'ws');
    const rep = convertProjectToWriterside(project, out, { snippetFiles: true, excludeConditions: ['Out.Print'] });
    expect(rep.warnings).toEqual([]);
    const shared = readFileSync(join(out, 'topics/snippet-shared.md'), 'utf8');
    expect(shared).toMatch(/^# /);
    expect(shared).toMatch(/<snippet id="snippet-shared">\n\n[\s\S]*Shared for %Product%[\s\S]*\n\n<\/snippet>\n$/);
    expect(shared).toContain('<include from="snippet-inner.md" element-id="snippet-inner"/>');
    expect(shared).not.toContain('Print only');
    const a = readFileSync(join(out, 'topics', rep.topicFiles.get(join(project, 'Content/A.htm'))!), 'utf8');
    expect(a).toContain('<include from="snippet-shared.md" element-id="snippet-shared"/>');
    expect(a).toContain('Own heading'); // not self-contained → in place
    expect(a).toMatch(/Item[\s\S]*Inner text/); // inside a list → in place
    const b = readFileSync(join(out, 'topics', rep.topicFiles.get(join(project, 'Content/Sub/B.htm'))!), 'utf8');
    expect(b).toContain('<include from="snippet-shared.md" element-id="snippet-shared"/>');
  });

  test('kept conditions: the snippet file carries the instance filters', () => {
    const out = join(root, 'ws-kept');
    const bookTargets = [{ name: 'web', toc: join(project, 'Project/TOCs/Main.fltoc'), conditions: { excludeConditions: ['Out.Print'] } }];
    convertProjectToWriterside(project, out, { snippetFiles: true, keepConditions: true, bookTargets });
    expect(readFileSync(join(out, 'topics/snippet-shared.md'), 'utf8')).toMatch(/<if instance="!web">[\s\S]*Print only/);
  });
});

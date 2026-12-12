/**
 * Snippets and conditions in target conversions: conditions inside a snippet, on the snippet
 * file itself, on the snippetBlock / snippetText element, nested snippets and target variables
 * in snippets. Resolved per target and kept (AsciiDoc ifndef, Writerside instance filters).
 */
import { execFileSync } from 'child_process';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import * as cheerio from 'cheerio';
import { convertProjectTargets, convertProjectTargetsToWriterside } from '../src/flare2adoc/index';

const NS = 'xmlns:MadCap="http://www.madcapsoftware.com/Schemas/MadCap.xsd"';
const snippet = (body: string, tags?: string) =>
  `<?xml version="1.0" encoding="utf-8"?><html ${NS}${tags ? ` MadCap:conditions="${tags}"` : ''}><body>${body}</body></html>`;
const target = (attrs: string, inner = '') => `<?xml version="1.0" encoding="utf-8"?><CatapultTarget Version="2" ${attrs}>${inner}</CatapultTarget>`;

function render(file: string): string {
  const out = execFileSync(process.execPath, [join(__dirname, 'utils', 'render-adoc.cjs'), file], { encoding: 'utf8' });
  const { html, messages } = JSON.parse(out) as { html: string; messages: string[] };
  expect(messages).toEqual([]);
  // text after the book's table of contents and the topic title
  const text = cheerio.load(html).root().text().replace(/\s+/g, ' ').trim();
  return text.slice(text.lastIndexOf('Topic ') + 'Topic '.length);
}

let root: string;
let project: string;
beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), 'snip-cond-'));
  project = join(root, 'P');
  const c = join(project, 'Content');
  for (const d of [join(c, 'Snippets', 'Inner'), join(project, 'Project', 'TOCs'), join(project, 'Project', 'Targets'), join(project, 'Project', 'VariableSets')])
    mkdirSync(d, { recursive: true });
  writeFileSync(join(project, 'P.flprj'), '<CatapultProject />');
  writeFileSync(
    join(project, 'Project', 'VariableSets', 'General.flvar'),
    '<CatapultVariableSet><Variable Name="Product" EvaluatedDefinition="Acme">Acme</Variable></CatapultVariableSet>',
  );
  // conditions inside the snippet, a nested snippet and a variable
  writeFileSync(
    join(c, 'Snippets', 'Steps.flsnp'),
    snippet(`<p>Shared step for <MadCap:variable name="General.Product" />.</p>
      <p MadCap:conditions="Out.Print">Print detail in snippet.</p>
      <p>Common <MadCap:conditionalText MadCap:conditions="Out.Web">web words </MadCap:conditionalText>end.</p>
      <MadCap:snippetBlock src="Inner/Deep.flsnp" />`),
  );
  writeFileSync(join(c, 'Snippets', 'Inner', 'Deep.flsnp'), snippet('<p>Deep text.</p><p MadCap:conditions="Out.Web">Deep web only.</p>'));
  // the snippet file itself is conditional
  writeFileSync(join(c, 'Snippets', 'WebOnly.flsnp'), snippet('<p>Whole snippet for web.</p>', 'Out.Web'));
  writeFileSync(join(c, 'Snippets', 'Word.flsnp'), snippet('<p>printed</p>'));
  writeFileSync(
    join(c, 'Topic.htm'),
    `<?xml version="1.0" encoding="utf-8"?><html ${NS}><head><title>Topic</title></head><body><h1>Topic</h1>
      <MadCap:snippetBlock src="Snippets/Steps.flsnp" />
      <MadCap:snippetBlock src="Snippets/WebOnly.flsnp" />
      <MadCap:snippetBlock src="Snippets/Steps.flsnp" MadCap:conditions="Out.Web" />
      <p>This is the <MadCap:snippetText src="Snippets/Word.flsnp" MadCap:conditions="Out.Print" /> edition.</p>
      <p><b>Bold <MadCap:conditionalText MadCap:conditions="Out.Web">web</MadCap:conditionalText></b> and <span MadCap:conditions="Out.Print">print span</span> text.</p>
      <p>The <i>Complete</i><MadCap:conditionalText MadCap:conditions="Out.Web"> or </MadCap:conditionalText><MadCap:variable name="General.Product" style="font-style: italic;mc-conditions: 'Out.Web';" /> button.</p>
      <p>Click <i><MadCap:variable name="General.Product" MadCap:conditions="Out.Web" /></i>, done.</p>
      <p><i>Panel</i>: create jobs<MadCap:conditionalText MadCap:conditions="Out.Web"> or processes</MadCap:conditionalText> of a type. Press the <i>Campaign </i>button.</p>
      <p>Click <i><MadCap:conditionalText MadCap:conditions="Out.Web">Web </MadCap:conditionalText>Settings</i>, then <code>run<MadCap:conditionalText MadCap:conditions="Out.Print"> --print</MadCap:conditionalText></code>.</p>
      <table><tr><td>Cell <MadCap:conditionalText MadCap:conditions="Out.Print">for print</MadCap:conditionalText> value</td></tr></table>
    </body></html>`,
  );
  writeFileSync(join(project, 'Project', 'TOCs', 'Main.fltoc'), '<CatapultToc Version="1"><TocEntry Title="x" Link="/Content/Topic.htm" /></CatapultToc>');
  writeFileSync(
    join(project, 'Project', 'Targets', 'Pdf.fltar'),
    target(
      'Type="PDF" MasterToc="/Project/TOCs/Main.fltoc" ConditionTagExpression="include[Out.Print], exclude[Out.Web]"',
      '<Variables><Variable Name="General/Product">Acme Pro</Variable></Variables>',
    ),
  );
  writeFileSync(join(project, 'Project', 'Targets', 'Web.fltar'), target('Type="WebHelp2" MasterToc="/Project/TOCs/Main.fltoc" ConditionTagExpression="exclude[Out.Print]"'));
});
afterAll(() => rmSync(root, { recursive: true, force: true }));

// conditions on selected text within a paragraph: MadCap:conditionalText (Flare) and a span (older projects)
const PDF = 'Shared step for Acme Pro. Print detail in snippet. Common end. Deep text. This is the printed edition. Bold and print span text. The Complete button. Click , done. Panel: create jobs of a type. Press the Campaign button. Click Settings, then run --print. Cell for print value';
const WEB_STEPS = 'Shared step for Acme. Common web words end. Deep text. Deep web only.';
const WEB = `${WEB_STEPS} Whole snippet for web. ${WEB_STEPS} This is the edition. Bold web and text. The Complete or Acme button. Click Acme, done. Panel: create jobs or processes of a type. Press the Campaign button. Click Web Settings, then run. Cell value`;

describe('snippets and conditions per target', () => {
  it('resolved (AsciiDoc): each target gets its snippet content, variables and conditions', () => {
    const out = join(root, 'resolved');
    convertProjectTargets(project, out, {});
    expect(render(join(out, 'pdf', 'book-main.adoc'))).toBe(PDF);
    expect(render(join(out, 'web', 'book-main.adoc'))).toBe(WEB);
  });

  it('kept (AsciiDoc): one topic, each book renders the same text', () => {
    const out = join(root, 'kept');
    convertProjectTargets(project, out, { keepConditions: true });
    expect(render(join(out, 'book-pdf.adoc'))).toBe(PDF);
    expect(render(join(out, 'book-web.adoc'))).toBe(WEB);
    const t = readFileSync(join(out, 'Topic.adoc'), 'utf8');
    expect(t).toContain('ifndef::flare-drop-out-web[]\nWhole snippet for web.\nendif::flare-drop-out-web[]');
    expect(t).toContain('ifndef::flare-drop-out-print[]\nPrint detail in snippet.\nendif::flare-drop-out-print[]');
  });

  it('kept (Writerside): instance filters on snippet content, the snippet file and the snippet element', () => {
    const out = join(root, 'ws');
    convertProjectTargetsToWriterside(project, out, { keepConditions: true, copyResources: false });
    const md = readFileSync(join(out, 'topics', readdirSync(join(out, 'topics'))[0]), 'utf8');
    expect(md).toContain('<if instance="!pdf">\n\nWhole snippet for web.\n\n</if>');
    expect(md).toContain('<if instance="!web">\n\nPrint detail in snippet.\n\n</if>');
    expect(md).toContain('Common <if instance="!pdf">web words </if>end.');
    expect(md).toContain('This is the <if instance="!web">printed</if> edition.');
    expect(md).toContain('**Bold <if instance="!pdf">web</if>** and <if instance="!web">print span</if> text.');
    expect(md).toContain('`run`<if instance="!web"> `--print`</if>.');
    expect(readFileSync(join(out, 'v.list'), 'utf8')).toContain('value="Acme Pro" instance="pdf"');
  });
});

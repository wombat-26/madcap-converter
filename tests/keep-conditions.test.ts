/**
 * Kept conditions (AsciiDoc): topics are written once with ifndef/endif, each target's book
 * includes them and sets its attributes. Rendered with Asciidoctor, every book must show the
 * same text as the resolved conversion of that target.
 */
import { execFileSync } from 'child_process';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import * as cheerio from 'cheerio';
import { conditionAttribute } from '../src/flare2adoc/conditions';
import { convertProject, convertProjectTargets, convertProjectTargetsToWriterside } from '../src/flare2adoc/index';
import { BatchService } from '../src/core/services/batch-service';

function render(file: string): { text: string; html: string; messages: string[] } {
  const out = execFileSync(process.execPath, [join(__dirname, 'utils', 'render-adoc.cjs'), file], { encoding: 'utf8' });
  const { html, messages } = JSON.parse(out) as { html: string; messages: string[] };
  const $ = cheerio.load(html);
  return { text: $.root().text().replace(/\s+/g, ' ').trim(), html, messages };
}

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
  `<?xml version="1.0" encoding="utf-8"?>\n<CatapultTarget Version="2" ${attrs}>${inner}</CatapultTarget>`;

let root: string;
let project: string;

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), 'keep-cond-'));
  project = join(root, 'Manual');
  const c = join(project, 'Content');
  const p = join(project, 'Project');
  for (const d of [join(c, 'Topics'), join(c, 'Snippets'), join(c, 'Images'), join(p, 'TOCs'), join(p, 'Targets'), join(p, 'VariableSets')])
    mkdirSync(d, { recursive: true });
  writeFileSync(join(project, 'Manual.flprj'), '<CatapultProject />');
  writeFileSync(
    join(p, 'VariableSets', 'General.flvar'),
    '<CatapultVariableSet><Variable Name="Product" EvaluatedDefinition="Acme">Acme</Variable></CatapultVariableSet>',
  );
  writeFileSync(join(c, 'Images', 'pic.png'), Buffer.from([137, 80, 78, 71]));
  writeFileSync(
    join(c, 'Snippets', 'Note.flsnp'),
    '<?xml version="1.0" encoding="utf-8"?><html xmlns:MadCap="http://www.madcapsoftware.com/Schemas/MadCap.xsd"><body><p>Snippet text for print.</p></body></html>',
  );
  writeFileSync(
    join(c, 'Topics', 'Intro.htm'),
    topic(
      'Intro',
      null,
      `<p>Welcome to <MadCap:variable name="General.Product" />.</p>
       <p MadCap:conditions="Output.Online">Click the link in the online help.</p>
       <p>Open the menu <MadCap:conditionalText MadCap:conditions="Output.Print">on the printed page </MadCap:conditionalText>and continue.</p>
       <p><MadCap:conditionalText MadCap:conditions="Output.Online">Online only start. </MadCap:conditionalText>Common end.</p>
       <p>Map it as a job<MadCap:conditionalText MadCap:conditions="Output.Print"> or process</MadCap:conditionalText>, for example.</p>
       <p>See the guide (<MadCap:conditionalText MadCap:conditions="Output.Print">printed edition</MadCap:conditionalText>).</p>
       <ol>
         <li><p>Step one.</p><p MadCap:conditions="Output.Online">Online note for step one.</p></li>
         <li>Step two.</li>
       </ol>
       <ul>
         <li>Always there</li>
         <li MadCap:conditions="Status.Deprecated">Old item</li>
         <li><MadCap:conditionalText MadCap:conditions="Output.Print">Printed </MadCap:conditionalText>item text</li>
       </ul>
       <table><tr><th>Name</th><th>Value</th></tr>
         <tr><td>Kept</td><td>1</td></tr>
         <tr MadCap:conditions="Output.Online"><td>Online row</td><td>2</td></tr>
       </table>
       <MadCap:snippetBlock src="../Snippets/Note.flsnp" MadCap:conditions="Output.Print" />
       <p MadCap:conditions="Output.Print, Status.Deprecated">Old printed way.</p>
       <p><img src="../Images/pic.png" alt="Picture" /></p>
       <p><img src="../Images/pic.png" alt="Old screenshot" MadCap:conditions="Status.Deprecated" /></p>
       <p>See <a href="Details.htm#more">the details</a>.</p>
       <p>Open <a href="Details.htm">the [Product] details</a> now.</p>`,
    ),
  );
  writeFileSync(
    join(c, 'Topics', 'Details.htm'),
    topic('Details', null, `<h2><a name="more"></a>More</h2><p>Details for everyone.</p>`),
  );
  // not in the TOC: the resolved conversion attaches a label to whatever follows, so the books are not compared here
  writeFileSync(
    join(c, 'Topics', 'Notes.htm'),
    topic('Notes', null, '<p class="NoteInDiv">Note:</p><p MadCap:conditions="Output.Online">Online notes are searchable.</p><p>After.</p>'),
  );
  writeFileSync(join(c, 'Topics', 'PrintOnly.htm'), topic('Print Only', 'Output.Print', '<p>Only in print.</p>'));
  writeFileSync(
    join(c, 'Topics', 'Heading.htm'),
    topic('Heading', null, '<h2>Title <MadCap:conditionalText MadCap:conditions="Output.Print">for print</MadCap:conditionalText></h2><p>x</p>'),
  );
  writeFileSync(join(p, 'TOCs', 'Main.fltoc'), toc('Topics/Intro', 'Topics/Details', 'Topics/PrintOnly'));
  writeFileSync(
    join(p, 'Targets', 'Handbook.fltar'),
    target(
      'Type="PDF" MasterToc="/Project/TOCs/Main.fltoc" ConditionTagExpression="include[&quot;Output.Print&quot;], exclude[&quot;Output.Online&quot;]"',
      '<Variables><Variable Name="General/Product">Acme Pro</Variable></Variables>',
    ),
  );
  writeFileSync(
    join(p, 'Targets', 'Web Help.fltar'),
    target('Type="WebHelp2" MasterToc="/Project/TOCs/Main.fltoc" ConditionTagExpression="exclude[&quot;Status.Deprecated&quot; or &quot;Output.Print&quot;]"'),
  );
});

afterAll(() => rmSync(root, { recursive: true, force: true }));

describe('conditionAttribute', () => {
  it('names the attribute after the sorted tags', () => {
    expect(conditionAttribute('Status.XX Deprecated')).toBe('flare-drop-status-xx-deprecated');
    expect(conditionAttribute('Output.Print, Status.Deprecated')).toBe(conditionAttribute('Status.Deprecated,Output.Print'));
    expect(conditionAttribute('Ziel.Übersicht')).toBe('flare-drop-ziel-ubersicht');
  });
});

describe('targets with kept conditions', () => {
  let keepOut: string;
  let resolvedOut: string;
  let rep: ReturnType<typeof convertProjectTargets>;
  beforeAll(() => {
    keepOut = join(root, 'keep');
    resolvedOut = join(root, 'resolved');
    rep = convertProjectTargets(project, keepOut, { keepConditions: true });
    convertProjectTargets(project, resolvedOut, {});
  });

  it('writes the topics once and one book per target in the same folder', () => {
    const files = readdirSync(keepOut).sort();
    expect(files).toEqual(expect.arrayContaining(['book-handbook.adoc', 'book-web-help.adoc', 'Topics', '_variables.adoc']));
    expect(files.filter((f) => f.startsWith('book-'))).toHaveLength(2);
    expect(rep.targets.map((t) => t.book && t.book.split('/').pop())).toEqual(['book-handbook.adoc', 'book-web-help.adoc']);
    expect(readdirSync(join(keepOut, 'Topics')).sort()).toEqual(['Details.adoc', 'Heading.adoc', 'Intro.adoc', 'Notes.adoc', 'PrintOnly.adoc']);
  });

  it('wraps conditional blocks, list items, rows, snippets and running text in ifndef/endif', () => {
    const t = readFileSync(join(keepOut, 'Topics', 'Intro.adoc'), 'utf8');
    expect(t).toContain('ifndef::flare-drop-output-online[]\nClick the link in the online help.\nendif::flare-drop-output-online[]');
    expect(t).toContain('Open the menu\nifndef::flare-drop-output-print[]\non the printed page\nendif::flare-drop-output-print[]\nand continue.');
    expect(t).toMatch(/ifndef::flare-drop-status-deprecated\[\]\n\* Old item\nendif::flare-drop-status-deprecated\[\]/);
    expect(t).toMatch(/\* \{empty\}\nifndef::flare-drop-output-print\[\]\nPrinted\nendif::flare-drop-output-print\[\]\nitem text/);
    expect(t).toMatch(/ifndef::flare-drop-output-online\[\]\n\| Online row\n\| 2\nendif::flare-drop-output-online\[\]/);
    expect(t).toContain('ifndef::flare-drop-output-print[]\nSnippet text for print.\nendif::flare-drop-output-print[]');
    expect(t).toContain('ifndef::flare-drop-output-print--status-deprecated[]');
    // text glued to the conditional part goes into both branches (a line break would read as a space)
    expect(t).toContain('Map it as a\nifndef::flare-drop-output-print[]\njob or process,\nendif::flare-drop-output-print[]\nifdef::flare-drop-output-print[]\njob,\nendif::flare-drop-output-print[]\nfor example.');
    expect(t).toContain('See the guide\nifndef::flare-drop-output-print[]\n(printed edition).\nendif::flare-drop-output-print[]\nifdef::flare-drop-output-print[]\n().\nendif::flare-drop-output-print[]');
    // a "Note:" label before conditional content: the whole box is conditional
    expect(readFileSync(join(keepOut, 'Topics', 'Notes.adoc'), 'utf8')).toContain(
      'ifndef::flare-drop-output-online[]\nNOTE: Online notes are searchable.\nendif::flare-drop-output-online[]\n\nAfter.',
    );
    // the list continuation sits inside the condition
    expect(t).toContain('. Step one.\nifndef::flare-drop-output-online[]\n+\nOnline note for step one.\nendif::flare-drop-output-online[]\n. Step two.');
    expect(t).toContain('image::{flare-root}Images/pic.png[');
    expect(t).toMatch(/ifndef::flare-drop-status-deprecated\[\]\nimage::\{flare-root\}Images\/pic.png\[Old screenshot/);
    expect(t).toContain('xref:{flare-root}Topics/Details.adoc#more[the details]');
  });

  it('books set the attributes of what their target leaves out, and the target variables', () => {
    const hb = readFileSync(join(keepOut, 'book-handbook.adoc'), 'utf8');
    expect(hb).toContain(':flare-drop-output-online: Output.Online');
    expect(hb).not.toContain(':flare-drop-output-print:');
    expect(hb).not.toContain(':flare-drop-output-print--status-deprecated:'); // Print is included
    expect(hb).toContain(':general-product: Acme Pro');
    expect(hb).toContain('include::Topics/PrintOnly.adoc[leveloffset=+1]');
    const web = readFileSync(join(keepOut, 'book-web-help.adoc'), 'utf8');
    expect(web).toContain(':flare-drop-output-print: Output.Print');
    expect(web).toContain(':flare-drop-status-deprecated: Status.Deprecated');
    expect(web).not.toContain('PrintOnly.adoc'); // topic-level condition: not in this book
  });

  it('each rendered book shows exactly the text of the resolved target', () => {
    for (const [book, folder] of [
      ['book-handbook.adoc', 'handbook'],
      ['book-web-help.adoc', 'web-help'],
    ]) {
      const kept = render(join(keepOut, book));
      const resolved = render(join(resolvedOut, folder, 'book-main.adoc'));
      expect(kept.messages).toEqual([]);
      expect(kept.text).toBe(resolved.text);
    }
  });

  it('turns cross references between included topics into internal links', () => {
    const { html, text } = render(join(keepOut, 'book-web-help.adoc'));
    expect(html).toContain('href="#more"');
    expect(text).toContain('the [Product] details');
    // resolved books (<<id,text>>) show a ] in link text without a backslash
    expect(render(join(resolvedOut, 'web-help', 'book-main.adoc')).text).toContain('the [Product] details');
  });

  it('a topic on its own shows all content, with paths relative to itself', () => {
    const { text, html, messages } = render(join(keepOut, 'Topics', 'Intro.adoc'));
    expect(messages).toEqual([]);
    for (const s of ['Click the link in the online help.', 'on the printed page', 'Old item', 'Online row', 'Snippet text for print.', 'Acme'])
      expect(text).toContain(s);
    expect(html).toContain('src="../Images/pic.png"');
    expect(html).toContain('href="../Topics/Details.html#more"');
  });

  it('keeps conditional text in a heading and warns', () => {
    const h = readFileSync(join(keepOut, 'Topics', 'Heading.adoc'), 'utf8');
    expect(h).toContain('== Title for print');
    expect(rep.targets[0].report!.topics.flatMap((t) => t.warnings).join('\n')).toMatch(/Conditional text kept without condition/);
  });
});

describe('convertProject with kept conditions (no targets)', () => {
  it('one book per TOC with the run’s conditions', () => {
    const out = join(root, 'keep-plain');
    const r = convertProject(project, out, { keepConditions: true, excludeConditions: ['Output.Online'] });
    expect(r.books.map((b) => b.split('/').pop())).toEqual(['book-main.adoc']);
    const book = readFileSync(r.books[0], 'utf8');
    expect(book).toContain(':flare-drop-output-online: Output.Online');
    expect(render(r.books[0]).text).not.toContain('Click the link in the online help.');
  });
  it('without any condition nothing is wrapped', () => {
    const out = join(root, 'keep-none');
    convertProject(project, out, { keepConditions: true });
    expect(readFileSync(join(out, 'Topics', 'Intro.adoc'), 'utf8')).not.toContain('ifndef::flare-drop');
  });
});

describe('BatchService with kept conditions', () => {
  it('targets: books in the output root, topics once', async () => {
    const out = join(root, 'batch-keep');
    const res = await new BatchService().convertFolder(project, out, { format: 'asciidoc', useTargets: true, keepConditions: true, copyImages: false });
    expect(readdirSync(out).filter((f) => f.startsWith('book-')).sort()).toEqual(['book-handbook.adoc', 'book-web-help.adoc']);
    expect(res.convertedFiles).toBe(5);
  });
});

// ---------------------------------------------------------------------------
// Writerside: instance filters

/** What Writerside shows in an instance: drop <if>/<li>/<tr> whose instance filter leaves it out. */
function forInstance(md: string, id: string): string {
  const excluded = (f: string) => {
    const neg = f.startsWith('!');
    const ids = f.replace(/^!/, '').split(',').map((x) => x.trim());
    return neg ? ids.includes(id) : !ids.includes(id);
  };
  let out = md;
  for (let k = 0; k < 5; k++)
    out = out
      .replace(/<(if|li|tr)\b([^>]*)\binstance="([^"]*)"([^>]*)>([\s\S]*?)<\/\1>/g, (m, tag, a, f, b, inner) =>
        excluded(f) ? '' : tag === 'if' ? inner : `<${tag}${a}${b}>${inner}</${tag}>`);
  return out;
}

/** Text only: no Markdown or XML markup, single spaces. */
function plain(md: string): string {
  return md
    .replace(/<[^>]+>/g, ' ')
    .replace(/^\s*\{[^}]*\}\s*$/gm, ' ')
    .replace(/^\s*(?:[-*]|\d+[.)])\s+/gm, ' ')
    .replace(/^\|?\s*-{3}[-|\s]*$/gm, ' ')
    .replace(/[|#*_`]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

describe('Writerside with kept conditions', () => {
  let out: string;
  let resolved: string;
  let rep: ReturnType<typeof convertProjectTargetsToWriterside>;
  beforeAll(() => {
    out = join(root, 'ws-keep');
    resolved = join(root, 'ws-resolved');
    rep = convertProjectTargetsToWriterside(project, out, { keepConditions: true, copyResources: false });
    convertProjectTargetsToWriterside(project, resolved, { copyResources: false });
  });
  const topicFile = (name: string) => readdirSync(join(out, 'topics')).find((f) => f.startsWith(name))!;

  it('one module with an instance per target and the topics once', () => {
    const cfg = readFileSync(join(out, 'writerside.cfg'), 'utf8');
    expect(cfg).toContain('<instance src="handbook.tree"/>');
    expect(cfg).toContain('<instance src="wh.tree"/>');
    expect(readdirSync(join(out, 'topics')).sort()).toEqual(['details.md', 'heading.md', 'intro.md', 'notes.md', 'print-only.md']);
    expect(readFileSync(join(out, 'handbook.tree'), 'utf8')).toContain('topic="print-only.md"');
    expect(readFileSync(join(out, 'wh.tree'), 'utf8')).not.toContain('print-only.md'); // topic-level condition
    expect(new Set(rep.targets.map((t) => t.report))).toHaveProperty('size', 1);
  });

  it('marks conditional content with the instances that leave it out', () => {
    const md = readFileSync(join(out, 'topics', topicFile('intro')), 'utf8');
    expect(md).toContain('<if instance="!handbook">\n\nClick the link in the online help.\n\n</if>');
    expect(md).toContain('Open the menu <if instance="!wh">on the printed page </if>and continue.');
    expect(md).toMatch(/<li instance="!wh">\n\nOld item\n\n<\/li>/);
    expect(md).toContain('<tr instance="!handbook">');
    expect(md).toContain('<if instance="!wh">\n\nSnippet text for print.\n\n</if>');
    expect(md).toMatch(/<if instance="!wh">\n\n!\[Old screenshot\]/);
    expect(readFileSync(join(out, 'topics', topicFile('notes')), 'utf8')).toMatch(
      /<if instance="!handbook">\n\n> Online notes are searchable.\n\{style="note"\}\n\n<\/if>\n\nAfter./,
    );
  });

  it('instance values of the target variables in v.list', () => {
    const v = readFileSync(join(out, 'v.list'), 'utf8');
    expect(v).toMatch(/<var name="[^"]*Product" value="Acme"\/>/);
    expect(v).toMatch(/<var name="[^"]*Product" value="Acme Pro" instance="handbook"\/>/);
  });

  it('each instance shows the text of the resolved target', () => {
    for (const [id, folder] of [
      ['handbook', 'handbook'],
      ['wh', 'web-help'],
    ]) {
      const tree = readFileSync(join(out, `${id}.tree`), 'utf8');
      for (const f of [...tree.matchAll(/topic="([^"]+)"/g)].map((m) => m[1])) {
        const kept = plain(forInstance(readFileSync(join(out, 'topics', f), 'utf8'), id));
        const res = plain(readFileSync(join(resolved, folder, 'topics', f), 'utf8'));
        expect(`${id}/${f}: ${kept}`).toBe(`${id}/${f}: ${res}`);
      }
    }
  });

  it('keeps conditional text in a heading and warns', () => {
    const md = readFileSync(join(out, 'topics', topicFile('heading')), 'utf8');
    expect(md).toContain('Title for print');
    expect(rep.targets[0].report!.topics.flatMap((t) => t.warnings).join('\n')).toMatch(/Conditional text kept without condition/);
  });
});

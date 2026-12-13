/**
 * Regression tests for the Writerside output of the flare2adoc pipeline
 * (src/flare2adoc/writerside.ts, writerside-project.ts).
 *
 * Same fixture project as tests/flare2adoc.test.ts; the expectations follow the
 * Writerside documentation: Markdown topics with {attribute} lines, %variables%
 * from v.list, images by file name from the images directory, instance trees.
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import * as cheerio from 'cheerio';
import {
  convertProjectToWriterside,
  convertTopicFileToWriterside,
  convertTopicHtmlToWriterside,
} from '../src/flare2adoc/index';

const FIXTURE = join(__dirname, 'fixtures', 'flare2adoc-project');
const TOPIC = join(FIXTURE, 'Content', 'Planning', 'CreateActivity.htm');

const html = (body: string) => `<html xmlns:MadCap="http://www.madcapsoftware.com/Schemas/MadCap.xsd"><body>${body}</body></html>`;
const md = (body: string, opts = {}) => convertTopicHtmlToWriterside(html(body), opts).md;

describe('flare2adoc → Writerside', () => {
  it('takes a plain label paragraph in a note box as its label', () => {
    const out = md('<h1>T</h1><div class="note"><p>Note</p><p>Body text.</p></div>');
    expect(out).toContain('> Body text.\n{style="note"}');
    expect(out).not.toMatch(/> Note\n/);
  });

  let out: string;
  let report: ReturnType<typeof convertProjectToWriterside>;
  beforeAll(() => {
    out = mkdtempSync(join(tmpdir(), 'flare2ws-'));
    report = convertProjectToWriterside(FIXTURE, out, { excludeConditions: ['Status.Deprecated'] });
  });
  afterAll(() => rmSync(out, { recursive: true, force: true }));

  const topic = () => readFileSync(join(out, 'topics', 'create-a-new-activity.md'), 'utf8');

  it('writes a Writerside module: cfg, instance tree, v.list, topics, images', () => {
    for (const f of ['writerside.cfg', 'main.tree', 'v.list', 'topics/create-a-new-activity.md', 'topics/other-topic.md', 'images/Screen.png', 'images/Icon.png'])
      expect(existsSync(join(out, f))).toBe(true);
    const cfg = readFileSync(join(out, 'writerside.cfg'), 'utf8');
    expect(cfg).toContain('<!DOCTYPE ihp SYSTEM "https://resources.jetbrains.com/writerside/1.0/ihp.dtd">');
    expect(cfg).toContain('<topics dir="topics"/>');
    expect(cfg).toContain('<images dir="images" web-path="images"/>');
    expect(cfg).toContain('<vars src="v.list"/>');
    expect(cfg).toContain('<instance src="main.tree"/>');
  });

  it('builds the instance tree from the Flare TOC, only with existing topics', () => {
    const $ = cheerio.load(readFileSync(join(out, 'main.tree'), 'utf8'), { xml: true });
    const profile = $('instance-profile');
    expect(profile.attr('id')).toBe('main');
    expect(profile.attr('start-page')).toBe('create-a-new-activity.md');
    const topics = $('toc-element[topic]').map((_, e) => $(e).attr('topic')).get();
    expect(topics).toEqual(['create-a-new-activity.md', 'other-topic.md']);
    for (const t of topics) expect(existsSync(join(out, 'topics', t))).toBe(true);
  });

  it('writes the variables to v.list and references them as %name%', () => {
    const vlist = readFileSync(join(out, 'v.list'), 'utf8');
    expect(vlist).toContain('<!DOCTYPE vars SYSTEM "https://resources.jetbrains.com/writerside/1.0/vars.dtd">');
    expect(vlist).toContain('<var name="ProductName" value="Plan"/>');
    expect(topic()).toContain('Welcome to %ProductName%.');
  });

  it('starts every topic with exactly one level-1 title', () => {
    for (const f of readdirSync(join(out, 'topics'))) {
      const text = readFileSync(join(out, 'topics', f), 'utf8');
      expect(text.startsWith('# ')).toBe(true);
      expect(text.match(/^# /gm)).toHaveLength(1);
    }
  });

  it('nests lists with four spaces and sets the list type after an empty line', () => {
    expect(topic()).toContain('2. On the *Type* page:\n    1. Pick the activity type.\n    2. Click *Next*.\n\n    {type="alpha-lower"}\n3. ');
  });

  it('turns Flare notes into Writerside admonitions with style', () => {
    const t = topic();
    expect(t).toContain('> Spend data categories are configured in Spend.\n{style="note"}');
    expect(t).toContain('> **Attention! Data loss!**\n>\n> Deleting cannot be reverted.\n{style="warning"}');
    // label-only paragraphs inside the box are not repeated
    expect(t).not.toMatch(/^> \*{0,2}Note:?\*{0,2}$/m);
  });

  it('references images by file name with the width, inline icons sized by the stylesheet', () => {
    const t = topic();
    expect(t).toContain('![Screen](Screen.png){ width="711" }');
    expect(t).toContain('![Icon](Icon.png){ width="18" }');
    expect(t).not.toMatch(/\]\((?:\.\.\/|\/)?[^)]*Images\//);
  });

  it('converts dropdowns to collapsible chapters with their anchor, links included', () => {
    const t = topic();
    expect(t).toContain('## Connecting Activities {id="Connecting" collapsible="true"}');
    expect(t).toContain('[Connecting Activities](#Connecting)');
    expect(t).toContain('[Other Topic](other-topic.md)');
  });

  it('writes plain chapters with collapsible: false', () => {
    const dir = mkdtempSync(join(tmpdir(), 'flare2ws-'));
    try {
      convertProjectToWriterside(FIXTURE, dir, { excludeConditions: ['Status.Deprecated'], collapsible: false });
      const t = readFileSync(join(dir, 'topics', 'create-a-new-activity.md'), 'utf8');
      expect(t).toContain('## Connecting Activities {id="Connecting"}');
      expect(t).not.toContain('collapsible');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('uses <chapter> elements when normal content follows a dropdown', () => {
    const t = md(
      '<h1>T</h1><MadCap:dropdown><MadCap:dropDownHead><MadCap:dropDownHotspot>More</MadCap:dropDownHotspot></MadCap:dropDownHead>' +
        '<MadCap:dropDownBody><p>Inside.</p></MadCap:dropDownBody></MadCap:dropdown><p>After.</p>',
    );
    expect(t).toMatch(/<chapter title="More" id="more" collapsible="true">\n\nInside\.\n\n<\/chapter>\n\nAfter\./);
  });

  it('protects %…% that is not a variable (URLs, code) with ignore-vars', () => {
    const t = md('<h1>T</h1><p>See <a href="https://example.com/a%20b%20c">docs</a> and <code>a%2Cb%2Cc</code>.</p>');
    expect(t).toContain('](https://example.com/a%20b%20c){ignore-vars="true"}');
    expect(t).toContain('`a%2Cb%2Cc`{ignore-vars="true"}');
  });

  it('writes simple tables as Markdown and spanned tables as <table> with Markdown cells', () => {
    const simple = md('<h1>T</h1><table><tr><th>A</th><th>B</th></tr><tr><td>1</td><td><b>2</b></td></tr></table>');
    expect(simple).toContain('| A | B |\n| --- | --- |\n| 1 | **2** |');
    const spanned = md('<h1>T</h1><table><tr><th>A</th><th>B</th></tr><tr><td colspan="2">wide</td></tr></table>');
    expect(spanned).toContain('<table style="header-row">');
    expect(spanned).toMatch(/<td colspan="2">\s*\n\s*wide\s*\n\s*<\/td>/);
  });

  it('keeps a "|" in inline code out of pipe tables', () => {
    const t = md('<h1>T</h1><table><tr><th>A</th><th>B</th></tr><tr><td>IPv4</td><td><code>(25[0-5]|2[0-4][0-9])</code></td></tr></table>');
    expect(t).toContain('<table style="header-row">');
    expect(t).not.toMatch(/^\| /m);
  });

  it('starts list items with their image or box on the marker line', () => {
    const t = md('<h1>T</h1><ol><li><p>One</p></li><li><p><img src="x.png" /></p></li><li><p>Three</p></li></ol>');
    expect(t).toContain('1. One\n2.  ![x](x.png)\n3. Three');
  });

  it('indents continuation blocks to the content column of wide markers', () => {
    const t = md('<h1>T</h1><ol start="99"><li><p>A</p><p>a</p></li><li><p>B</p><p>b</p></li></ol>');
    expect(t).toContain('99. A\n\n    a\n100. B\n\n     b');
  });

  it('reduces links nested in links to their text', () => {
    const t = md('<h1>T</h1><p><a href="https://example.com/a"><a href="https://example.com/b">Inner</a></a></p>');
    expect(t).toContain('[Inner](https://example.com/a)');
    expect(t).not.toContain('[[');
  });

  it('keeps pictures that are missing in the Flare project as comments (no VIS001 in Writerside)', () => {
    const dir = mkdtempSync(join(tmpdir(), 'flare2ws-'));
    try {
      const proj = join(dir, 'P');
      mkdirSync(join(proj, 'Content'), { recursive: true });
      writeFileSync(join(proj, 'Content', 'A.htm'), html('<h1>A</h1><p><img src="../../Elsewhere/pic.png" alt="Pic" /></p>'));
      const rep = convertProjectToWriterside(proj, join(dir, 'out'));
      const t = readFileSync(join(dir, 'out', 'topics', 'a.md'), 'utf8');
      expect(t).toContain('<!-- Image not found in the Flare project: ../../Elsewhere/pic.png (Pic) -->');
      expect(t).not.toContain('](pic.png)');
      expect(rep.missingMedia).toHaveLength(1);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('joins code written as one <pre> per line into one code block', () => {
    const t = md('<h1>T</h1><p>Code:</p><pre>if (a) {</pre><pre>b();</pre>\n<pre>}</pre><p>After</p>');
    expect(t).toContain('```\nif (a) {\nb();\n}\n```');
  });

  it('converts a single topic with a v.list of the variables it uses', () => {
    const res = convertTopicFileToWriterside(TOPIC, { excludeConditions: ['Status.Deprecated'] });
    expect(res.md.startsWith('# Create a New Activity\n')).toBe(true);
    expect(res.vlist).toContain('<var name="ProductName" value="Plan"/>');
    expect(res.vlist).not.toContain('name="Year"');
    expect(res.media.map((m) => m.split(/[\\/]/).pop()).sort()).toEqual(['Icon.png', 'Screen.png']);
  });

  it('converts uploaded HTML without project context', () => {
    const res = convertTopicHtmlToWriterside(html('<h1>Hello</h1><p>World <b>bold</b></p>'));
    expect(res.title).toBe('Hello');
    expect(res.md).toBe('# Hello\n\nWorld **bold**\n');
  });

  it('reports every converted topic', () => {
    expect(report.topics.map((t) => t.title).sort()).toEqual(['Create a New Activity', 'Other Topic']);
    expect(report.missingMedia).toEqual([]);
  });
});

describe('equations', () => {
  it('writes Flare equations as $…$ in the text and as a tex code block', () => {
    const out = md('<h1>T</h1><p>From <MadCap:equation>$h_{dmin} = c$</MadCap:equation> on</p><MadCap:equation>$$\\frac{a}{b}$$</MadCap:equation>');
    expect(out).toContain('From $h_{dmin} = c$ on');
    expect(out).toContain('```tex\n\\frac{a}{b}\n```');
  });
});

describe('subscript and superscript', () => {
  it('writes <sub>/<sup> as <format style>', () => {
    const out = md('<h1>T</h1><p>h<sub>min</sub> and m<sup>2</sup></p>');
    expect(out).toContain('h<format style="subscript">min</format> and m<format style="superscript">2</format>');
  });
});

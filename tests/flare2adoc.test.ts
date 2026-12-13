/**
 * Regression tests for the flare2adoc pipeline.
 *
 * The fixture project reproduces the structures that broke the old converter
 * (see "01-01 CreatActivity.htm"): <ol>/<p> directly inside <ol>, "Note:" labels
 * in their own paragraph, snippets with their own relative paths, dropdowns with
 * anchors, same-page and cross-topic xrefs, variables and conditions.
 */
import { mkdtempSync, readFileSync, rmSync, existsSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { execFileSync } from 'child_process';
import * as cheerio from 'cheerio';
import { convertProject, convertTopicFile, convertTopicHtml } from '../src/flare2adoc/index';

const FIXTURE = join(__dirname, 'fixtures', 'flare2adoc-project');
const TOPIC = join(FIXTURE, 'Content', 'Planning', 'CreateActivity.htm');

// Asciidoctor.js (Opal) cannot run inside Jest's VM sandbox → render in a child process.
function render(file: string) {
  const out = execFileSync(process.execPath, [join(__dirname, 'utils', 'render-adoc.cjs'), file], { encoding: 'utf8' });
  const { html, messages } = JSON.parse(out) as { html: string; messages: string[] };
  return { $: cheerio.load(html), messages };
}

describe('flare2adoc', () => {
  let out: string;
  beforeAll(() => {
    out = mkdtempSync(join(tmpdir(), 'flare2adoc-'));
    convertProject(FIXTURE, out, { excludeConditions: ['Status.Deprecated'] });
  });
  afterAll(() => rmSync(out, { recursive: true, force: true }));

  const adoc = () => readFileSync(join(out, 'Planning', 'CreateActivity.adoc'), 'utf8');

  it('renders without Asciidoctor warnings', () => {
    for (const f of ['Planning/CreateActivity.adoc', 'Planning/Other.adoc', 'book-main.adoc']) {
      expect(render(join(out, f)).messages).toEqual([]);
    }
  });

  it('attaches a stray <ol> inside <ol> to the preceding step, without duplicating it', () => {
    const text = adoc();
    expect(text.match(/Pick the activity type/g)).toHaveLength(1);
    const { $ } = render(join(out, 'Planning', 'CreateActivity.adoc'));
    const steps = $('.olist.arabic > ol > li');
    expect(steps).toHaveLength(4);
    // step 2 ("On the Type page") owns the lower-alpha sub-list
    expect(steps.eq(1).children('p').first().text()).toContain('On the Type page');
    expect(steps.eq(1).find('ol.loweralpha > li')).toHaveLength(2);
    // numbering continues: step 3 is "On the Details page"
    expect(steps.eq(2).children('p').first().text()).toContain('On the Details page');
  });

  it('keeps a stray <p> inside <ol> with the preceding item', () => {
    const { $ } = render(join(out, 'Planning', 'CreateActivity.adoc'));
    const steps = $('.olist.arabic > ol > li');
    expect(steps.eq(2).text()).toContain('The Budget page is displayed.');
  });

  it('turns a label-only "Note:" paragraph plus the next paragraph into one NOTE', () => {
    expect(adoc()).toMatch(/NOTE: Spend data categories are configured in Spend\./);
    expect(adoc()).not.toMatch(/Note:/);
  });

  it('removes label paragraphs inside note boxes, also without colon or label class', () => {
    expect(adoc()).toContain('[NOTE]\n====\nItalic label without colon.\n\nSecond paragraph.\n====');
    expect(adoc()).not.toMatch(/_Note_/);
    expect(adoc()).toContain('IMPORTANT: Label class on the paragraph itself.');
    expect(adoc()).not.toMatch(/^Important$/m);
  });

  it('uses the label word as admonition type and strips "Tip:" from titles', () => {
    expect(adoc()).toContain('TIP: Example box that is labelled as a tip.');
    expect(adoc()).toContain('.Create Multi-Level Dependencies\nTIP: Tip with its own title.');
  });

  it('keeps meaningful admonition labels as title', () => {
    expect(adoc()).toMatch(/\.Attention! Data loss!\nWARNING: Deleting cannot be reverted\./);
  });

  it('resolves snippets with paths relative to the snippet file', () => {
    const text = adoc();
    expect(text).toContain('Snippet text with an icon image:../Images/Icon.png[Icon,width=18] inside.');
    expect(existsSync(join(out, 'Images', 'Icon.png'))).toBe(true);
  });

  it('sizes inline icons like the Flare stylesheet does (img.IconInline)', () => {
    // no size on the <img>, but "p img.IconInline { height: 18px }" in Styles.css
    // written as width (Asciidoctor's CSS ignores height); Icon.png is square → 18
    expect(adoc()).toMatch(/image:\.\.\/Images\/Icon\.png\[Icon,width=18\]/);
  });

  it('converts dropdowns to headings with anchors, and same-page xrefs', () => {
    const text = adoc();
    // dropdown titles become real headings (h2 below the topic title)
    expect(text).toMatch(/\[#Connecting\]\n== Connecting Activities\n\nBody text\./);
    expect(text).not.toContain('%collapsible');
    // MadCap:xref text is regenerated from the target, as Flare does
    expect(text).toContain('<<Connecting,Connecting Activities>>');
  });

  it('writes font icons into topics and books, Apple SF Symbols only on request', () => {
    for (const f of ['Planning/CreateActivity.adoc', 'book-main.adoc']) {
      const head = readFileSync(join(out, f), 'utf8').split('\n\n')[0];
      expect(head).toContain(':icons: font');
      expect(head).not.toContain('icon-set');
    }
    const apple = mkdtempSync(join(tmpdir(), 'apple-'));
    try {
      convertProject(FIXTURE, apple, { appleIcons: true, copyResources: false });
      for (const f of ['Planning/CreateActivity.adoc', 'book-main.adoc']) {
        expect(readFileSync(join(apple, f), 'utf8').split('\n\n')[0]).toContain(':icons: font\n:icon-set: apple');
      }
      expect(convertTopicHtml('<html><body><h1>T</h1></body></html>', { appleIcons: true }).adoc).toContain(':icon-set: apple');
    } finally {
      rmSync(apple, { recursive: true, force: true });
    }
  });

  it('uses plain paths relative to the topic (works in any editor)', () => {
    const text = adoc();
    expect(text).toContain('image::../Images/Screen.png[Screen,width=711]');
    expect(text).not.toMatch(/imagesdir|ifndef|flare-root/);
  });

  it('links other topics relatively and internally inside the book', () => {
    expect(adoc()).toContain('xref:Other.adoc[Other Topic]');
    const book = readFileSync(join(out, 'book-main.adoc'), 'utf8');
    expect(book).toContain('image::Images/Screen.png[Screen,width=711]');
    const { $ } = render(join(out, 'book-main.adoc'));
    expect($('a[href="#topic-planning-other"]').length).toBeGreaterThan(0);
  });

  it('writes variables as attributes and evaluates DateTime variables', () => {
    expect(adoc()).toContain('{general-productname}');
    const vars = readFileSync(join(out, '_variables.adoc'), 'utf8');
    expect(vars).toContain(':general-productname: Plan');
    expect(vars).toMatch(/:general-year: \d{4}/);
  });

  it('drops content whose conditions are all excluded', () => {
    expect(adoc()).not.toContain('Deprecated paragraph');
  });

  it('formats inline markup with correct constrained/unconstrained marks', () => {
    const text = adoc();
    expect(text).toContain('click _Create Activity._ The button');
    expect(text).toContain('marked with an asterisk (*), it is required');
    expect(text).toContain('`+{id}+`');
  });

  it('names output files after the topic title with renameFiles, links included', () => {
    const out2 = mkdtempSync(join(tmpdir(), 'flare2adoc-rename-'));
    try {
      const rep = convertProject(FIXTURE, out2, { renameFiles: true, books: false });
      expect(rep.renamed.get('Planning/CreateActivity.htm')).toBe('Planning/create-a-new-activity.adoc');
      expect(rep.renamed.get('Planning/Other.htm')).toBe('Planning/other-topic.adoc');
      const text = readFileSync(join(out2, 'Planning', 'create-a-new-activity.adoc'), 'utf8');
      expect(text).toContain('xref:other-topic.adoc[Other Topic]');
      expect(text).toContain('image::../Images/Screen.png[');
      expect(existsSync(join(out2, 'Planning', 'CreateActivity.adoc'))).toBe(false);
    } finally {
      rmSync(out2, { recursive: true, force: true });
    }
  });

  it('writes a separate glossary document from the .flglo without touching the topics', () => {
    const out2 = mkdtempSync(join(tmpdir(), 'flare2adoc-glossary-'));
    try {
      const rep = convertProject(FIXTURE, out2, { books: false, glossaryFile: { title: 'Terms' } });
      const g = readFileSync(rep.glossary!, 'utf8');
      expect(g).toMatch(/^= Terms\n/);
      // alphabetical; HTML definitions converted, not lost
      expect(g).toContain('Activity:: Any _targeted_ action of a company.');
      expect(g.indexOf('Activity::')).toBeLessThan(g.indexOf('Budget::'));
      expect(g).toContain('Budget:: Planned spend for a period.');
      expect(readFileSync(join(out2, 'Planning', 'CreateActivity.adoc'), 'utf8')).not.toContain('glossary');
      const appendix = convertProject(FIXTURE, out2, { books: false, glossaryFile: { format: 'book-appendix' } });
      expect(readFileSync(appendix.glossary!, 'utf8')).toMatch(/^\[appendix\]\n== Glossary\n/);
    } finally {
      rmSync(out2, { recursive: true, force: true });
    }
  });

  it('keeps dropdowns collapsible only when asked to', () => {
    const res = convertTopicFile(TOPIC, { collapsible: true });
    expect(res.adoc).toMatch(/\[#Connecting%collapsible,caption=\]\n\.Connecting Activities\n====\nBody text\.\n====/);
    expect(convertTopicFile(TOPIC).adoc).not.toContain('%collapsible');
  });

  it('converts a single topic with plain relative paths', () => {
    const res = convertTopicFile(TOPIC);
    expect(res.adoc).toContain('image::../Images/Screen.png[Screen,width=711]');
    expect(res.adoc).toContain('xref:Other.adoc[Other Topic]');
    expect(res.adoc).not.toContain('{flare-root}');
  });

  it('reduces nested links to one xref and makes xref targets parseable', () => {
    const res = convertTopicHtml(
      '<html><body><h1>T</h1><p><a href="Other.htm"><MadCap:xref href="Other.htm">Other</MadCap:xref></a> and <a href="@-Mention.htm">Mention</a></p></body></html>',
    );
    expect(res.adoc).toContain('xref:Other.adoc[Other] and xref:./@-Mention.adoc[Mention]');
  });

  it('takes a plain label paragraph in a note box as its label (no extra "Note" line)', () => {
    const res = convertTopicHtml('<html><body><h1>T</h1><div class="note"><p>Note</p><p>Body text.</p></div><div class="warning"><p>Hinweis:</p><p>Warn text.</p></div><div class="note"><p>Note that this stays.</p></div></body></html>');
    expect(res.adoc).toContain('NOTE: Body text.');
    expect(res.adoc).toContain('NOTE: Warn text.'); // the label word decides the type, as for other labels
    expect(res.adoc).toContain('NOTE: Note that this stays.');
    expect(res.adoc).not.toMatch(/^Note$/m);
  });

  it('escapes text that looks like an attribute reference, also with umlauts', () => {
    const res = convertTopicHtml('<html><body><h1>T</h1><p>~{Sprachkürzel}Bezeichnung and {EN}</p></body></html>');
    expect(res.adoc).toContain('~\\{Sprachkürzel}Bezeichnung and \\{EN}');
  });

  it('joins code written as one <pre> per line into one listing', () => {
    const res = convertTopicHtml('<html><body><h1>T</h1><pre>if (a) {</pre><pre>b();</pre><pre>}</pre></body></html>');
    expect(res.adoc).toContain('----\nif (a) {\nb();\n}\n----');
  });

  it('converts uploaded HTML without project context', () => {
    const res = convertTopicHtml('<html><body><h1>T</h1><ol><li><p>a</p></li><ol><li><p>b</p></li></ol></ol></body></html>');
    expect(res.adoc).toBe(
      '= T\n:icons: font\n\n. a\n.. b\n',
    );
  });

  it('writes Flare equations (LaTeX) as latexmath, inline and as a block', () => {
    const res = convertTopicHtml(
      '<html xmlns:MadCap="http://www.madcapsoftware.com/Schemas/MadCap.xsd"><body><h1>T</h1>' +
        '<p>From <MadCap:equation>$h_{dmin} = h_p/(100\\%+d_h)-c$</MadCap:equation> to [x]</p>' +
        '<MadCap:equation>$$\\frac{a}{b} = c_{x}$$</MadCap:equation><p>After <MadCap:equation>$a[1]$</MadCap:equation></p></body></html>',
    );
    expect(res.adoc).toContain(':stem: latexmath');
    expect(res.adoc).toContain('From latexmath:[h_{dmin} = h_p/(100\\%+d_h)-c] to [x]');
    expect(res.adoc).toContain('[latexmath]\n++++\n\\frac{a}{b} = c_{x}\n++++');
    expect(res.adoc).toContain('latexmath:[a[1\\]]');
    const dir = mkdtempSync(join(tmpdir(), 'eq-'));
    const f = join(dir, 'eq.adoc');
    require('fs').writeFileSync(f, res.adoc);
    const r = render(f);
    rmSync(dir, { recursive: true, force: true });
    expect(r.messages).toEqual([]);
    expect(r.$.html()).toContain('\\(h_{dmin} = h_p/(100\\%+d_h)-c\\)');
    expect(r.$.html()).toContain('\\(a[1]\\)');
  });

  it('keeps micro content in the topic without its id anchor', () => {
    const res = convertTopicHtml(
      '<html xmlns:MadCap="http://www.madcapsoftware.com/Schemas/MadCap.xsd"><body><h1>T</h1>' +
        '<MadCap:microContent id="microcontent1"><p>Shown in the topic.</p></MadCap:microContent></body></html>',
    );
    expect(res.adoc).toContain('Shown in the topic.');
    expect(res.adoc).not.toContain('microcontent1');
  });

  it('writes Flare index keywords as concealed AsciiDoc index terms', () => {
    const res = convertTopicHtml(
      '<html xmlns:MadCap="http://www.madcapsoftware.com/Schemas/MadCap.xsd"><body>' +
        '<h1><MadCap:keyword term="Tables" />My Title</h1>' +
        '<MadCap:keyword term="Status:gelöscht" /><MadCap:keyword term="Asset:löschen;Board" />' +
        '<p>You cannot undo it.</p>' +
        '<p>The <i>Review</i><MadCap:keyword term="Asset:Eigentümer:Wechsel:alt" /><MadCap:keyword term="a, b" />-Widget, <a href="x.htm">link<MadCap:keyword term="L" /></a>.</p>' +
        '<p><MadCap:keyword term="Last" /></p></body></html>',
    );
    expect(res.adoc).toContain('= indexterm:[Tables]My Title');
    expect(res.adoc).toContain('indexterm:[Status,gelöscht]indexterm:[Asset,löschen]indexterm:[Board]You cannot undo it.');
    expect(res.adoc).toContain('__Review__indexterm:[Asset,Eigentümer,Wechsel: alt]indexterm:["a, b"]-Widget');
    expect(res.adoc).toMatch(/-Widget, xref:x\.adoc\[link\]\.indexterm:\[Last\]\n/);
    expect(res.adoc).not.toContain('indexterm:[L]');
    const dir = mkdtempSync(join(tmpdir(), 'ix-'));
    const f = join(dir, 'ix.adoc');
    require('fs').writeFileSync(f, res.adoc);
    const r = render(f);
    rmSync(dir, { recursive: true, force: true });
    expect(r.messages).toEqual([]);
    expect(r.$('p').toArray().filter((p) => !r.$(p).text().trim())).toHaveLength(0); // no empty paragraphs
    expect(r.$.root().text()).not.toContain('indexterm');
  });
});

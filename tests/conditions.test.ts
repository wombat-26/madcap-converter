/**
 * Condition filtering: "exclude" and "include only", for elements, snippets, topics,
 * glossary entries and TOC entries (books and Writerside instances).
 */
import { cpSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { conditionFilter, isExcludedBy, loadHtml } from '../src/flare2adoc/preprocess';
import { convertProject, convertProjectToWriterside } from '../src/flare2adoc/index';
import { matchPresetConditions } from '../lib/condition-presets';

const FIXTURE = join(__dirname, 'fixtures', 'flare2adoc-project');
const set = (...t: string[]) => new Set(t);

describe('isExcludedBy', () => {
  it('keeps content without conditions in every mode', () => {
    expect(isExcludedBy(undefined, set('A.x'))).toBe(false);
    expect(isExcludedBy('', set(), set('A.x'))).toBe(false);
  });

  it('exclude: drops content only when all of its tags are excluded', () => {
    expect(isExcludedBy('A.x', set('A.x'))).toBe(true);
    expect(isExcludedBy('A.x, A.y', set('A.x'))).toBe(false);
    expect(isExcludedBy('A.x, A.y', set('A.x', 'A.y'))).toBe(true);
    expect(isExcludedBy('A.y', set('A.x'))).toBe(false);
  });

  it('include only: keeps content with at least one included tag', () => {
    expect(isExcludedBy('A.x', set(), set('A.x'))).toBe(false);
    expect(isExcludedBy('A.y', set(), set('A.x'))).toBe(true);
    expect(isExcludedBy('A.x, A.y', set(), set('A.x'))).toBe(false);
    expect(isExcludedBy('A.y, A.z', set(), set('A.x'))).toBe(true);
  });

  it('an included tag wins over the same tag in the exclude list', () => {
    expect(isExcludedBy('A.x', set('A.x'), set('A.x'))).toBe(false);
    expect(isExcludedBy('A.y', set('A.x'), set('A.x'))).toBe(true);
  });

  it('an empty include list does not filter', () => {
    expect(isExcludedBy('A.y', set(), set())).toBe(false);
  });

  it('normalises spaces and no-break spaces in tag names', () => {
    const dropped = conditionFilter({ includeConditions: ['Status.4 Completed'] });
    expect(dropped('Status.4  Completed')).toBe(false);
    expect(dropped('Status.Draft')).toBe(true);
  });
});

describe('loadHtml with conditions', () => {
  const html = `<html><body>
    <p>always</p>
    <p MadCap:conditions="Default.Print">print</p>
    <p MadCap:conditions="Default.Online">online</p>
    <p MadCap:conditions="Default.Print, Default.Internal">print and internal</p>
    <p MadCap:conditions="Default.Internal">internal</p>
  </body></html>`;
  it('include only keeps untagged and included content', () => {
    const doc = loadHtml(html, '/x/topic.htm', { includeConditions: ['Default.Print'] });
    expect(doc.$('p').map((_, p) => doc.$(p).text()).get()).toEqual(['always', 'print', 'print and internal']);
  });

  it('exclude drops only fully excluded content', () => {
    const doc = loadHtml(html, '/x/topic.htm', { excludeConditions: ['Default.Internal'] });
    expect(doc.$('p').map((_, p) => doc.$(p).text()).get()).toEqual(['always', 'print', 'online', 'print and internal']);
    expect(loadHtml(html, '/x/topic.htm', {}).$('p')).toHaveLength(5);
  });

  it('marks a whole topic as excluded by its topic-level condition', () => {
    const topic = '<html MadCap:conditions="Default.Online"><body><p>x</p></body></html>';
    expect(loadHtml(topic, '/x/t.htm', { includeConditions: ['Default.Print'] }).excluded).toBe(true);
    expect(loadHtml(topic, '/x/t.htm', { includeConditions: ['Default.Online'] }).excluded).toBe(false);
  });
});

describe('project conversion with include only', () => {
  let work: string;
  let project: string;

  beforeEach(() => {
    work = mkdtempSync(join(tmpdir(), 'flare-cond-'));
    project = join(work, 'project');
    cpSync(FIXTURE, project, { recursive: true });
  });
  afterEach(() => rmSync(work, { recursive: true, force: true }));

  it('skips a topic whose topic-level condition is not included, and drops it from the book', () => {
    const out = join(work, 'out');
    const rep = convertProject(project, out, { includeConditions: ['Status.Deprecated'] });
    expect(rep.skipped.some((f) => f.endsWith('CreateActivity.htm'))).toBe(true);
    const book = readFileSync(rep.books[0], 'utf8');
    expect(book).not.toMatch(/CreateActivity/i);
  });

  it('keeps the topic when its tag is included, and drops tagged paragraphs with other tags', () => {
    const out = join(work, 'out');
    convertProject(project, out, { includeConditions: ['Status.4 Completed'] });
    const adoc = readFileSync(join(out, 'Planning', 'CreateActivity.adoc'), 'utf8');
    expect(adoc).not.toContain('Deprecated paragraph');
  });

  it('leaves out TOC entries whose conditions are filtered, with their children', () => {
    const toc = join(project, 'Project', 'TOCs', 'Main.fltoc');
    writeFileSync(
      toc,
      readFileSync(toc, 'utf8').replace(
        '<TocEntry Title="[%=System.LinkedTitle%]" Link="/Content/Planning/Other.htm" />',
        '<TocEntry Title="[%=System.LinkedTitle%]" Link="/Content/Planning/Other.htm" Conditions="Default.Online" />',
      ),
    );
    const out = join(work, 'out');
    const kept = convertProject(project, out, { includeConditions: ['Status.4 Completed', 'Default.Online'] });
    expect(readFileSync(kept.books[0], 'utf8')).toContain('[#topic-planning-other]');

    const out2 = join(work, 'out2');
    const dropped = convertProject(project, out2, { includeConditions: ['Status.4 Completed'] });
    expect(readFileSync(dropped.books[0], 'utf8')).not.toContain('[#topic-planning-other]');

    const ws = join(work, 'ws');
    const wsRep = convertProjectToWriterside(project, ws, { includeConditions: ['Status.4 Completed'] });
    const tree = readFileSync(wsRep.instances[0], 'utf8');
    expect(tree).not.toMatch(/topic="other/i);
    expect(readdirSync(join(ws, 'topics')).length).toBeGreaterThan(0);
    expect(existsSync(wsRep.instances[0])).toBe(true);
  });
});

describe('matchPresetConditions', () => {
  const available = ['Status.Draft', 'Default.PrintOnly', 'Default.Print', 'Status.4 Completed', 'Custom.Internal docs'];

  it('matches plain preset names against the tag part, ignoring case and separators', () => {
    expect(matchPresetConditions(['Draft', 'Print-Only'], available)).toEqual(['Status.Draft', 'Default.PrintOnly']);
  });

  it('matches full names exactly', () => {
    expect(matchPresetConditions(['Status.4 Completed'], available)).toEqual(['Status.4 Completed']);
  });

  it('does not match partial names', () => {
    expect(matchPresetConditions(['Internal'], available)).toEqual([]);
  });
});

/**
 * Condition semantics checked against a real Flare build (Spend EN, PDF target, April 2025):
 *
 *  - The PDF target's expression is include["Target Presentation.PDF"], exclude["Target Presentation.Online Help"].
 *  - Topics tagged only with tags the target does not mention (Status.4 Completed, …) ARE in Flare's PDF.
 *    So Flare's include[] does not restrict; converting the target means excluding Online Help.
 *  - "Include only" Target Presentation.PDF would drop those topics (3 of 324 left in Spend EN).
 *
 * The project below is a small neutral copy of that situation (no customer content).
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { convertProject } from '../src/flare2adoc/index';
import { BUILTIN_PRESETS, matchPresetConditions } from '../lib/condition-presets';

const topic = (title: string, topicConditions: string | null, body: string) =>
  `<?xml version="1.0" encoding="utf-8"?>
<html xmlns:MadCap="http://www.madcapsoftware.com/Schemas/MadCap.xsd"${topicConditions ? ` MadCap:conditions="${topicConditions}"` : ''}>
  <head><title>${title}</title></head>
  <body><h1>${title}</h1>${body}</body>
</html>`;

let root: string;
let project: string;

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), 'flare-target-'));
  project = join(root, 'Manual');
  const content = join(project, 'Content');
  mkdirSync(join(project, 'Project', 'TOCs'), { recursive: true });
  mkdirSync(content, { recursive: true });
  writeFileSync(join(project, 'Manual.flprj'), '<?xml version="1.0" encoding="utf-8"?><CatapultProject />');
  writeFileSync(
    join(content, 'Completed.htm'),
    topic(
      'Completed Topic',
      'Status.4 Completed',
      `<p>Paragraph for every output.</p>
       <p MadCap:conditions="Target Presentation.Online Help">Watch the video in the online help.</p>
       <p MadCap:conditions="Target Presentation.PDF">See the printed appendix.</p>
       <p MadCap:conditions="Target Presentation.PDF, Target Presentation.Online Help">Shared by PDF and online help.</p>
       <p MadCap:conditions="Status.XX&#160;Deprecated">Deprecated with no-break space.</p>`,
    ),
  );
  writeFileSync(join(content, 'Translated.htm'), topic('Translated Topic', 'Status.3 Ready for/in Translation,Status.4 Completed', '<p>Ready for translation.</p>'));
  writeFileSync(join(content, 'OnlineOnly.htm'), topic('Online Only Topic', 'Target Presentation.Online Help', '<p>Only online.</p>'));
  writeFileSync(join(content, 'Untagged.htm'), topic('Untagged Topic', null, '<p>No conditions.</p>'));
  writeFileSync(
    join(project, 'Project', 'TOCs', 'PDF User.fltoc'),
    `<?xml version="1.0" encoding="utf-8"?>
<CatapultToc Version="1">
  <TocEntry Title="[%=System.LinkedTitle%]" Link="/Content/Completed.htm" />
  <TocEntry Title="[%=System.LinkedTitle%]" Link="/Content/Translated.htm" />
  <TocEntry Title="[%=System.LinkedTitle%]" Link="/Content/OnlineOnly.htm" />
  <TocEntry Title="[%=System.LinkedTitle%]" Link="/Content/Untagged.htm" />
</CatapultToc>`,
  );
});

afterAll(() => rmSync(root, { recursive: true, force: true }));

const book = (out: string) => readFileSync(join(out, 'book-pdf-user.adoc'), 'utf8');

describe('a Flare PDF target (exclude Online Help) as the converter reproduces it', () => {
  let text: string;
  beforeAll(() => {
    const out = join(root, 'out-target');
    convertProject(project, out, { excludeConditions: ['Target Presentation.Online Help'] });
    text = book(out);
  });

  it('keeps topics whose tags the target does not mention', () => {
    expect(text).toContain('Completed Topic');
    expect(text).toContain('Translated Topic');
    expect(text).toContain('Untagged Topic');
  });

  it('drops online-only topics and paragraphs', () => {
    expect(text).not.toContain('Online Only Topic');
    expect(text).not.toContain('Watch the video');
  });

  it('keeps PDF paragraphs, also when they also carry the excluded tag', () => {
    expect(text).toContain('See the printed appendix.');
    expect(text).toContain('Shared by PDF and online help.');
  });

  it('treats the no-break-space and the plain spelling of a tag as the same tag', () => {
    const out = join(root, 'out-deprecated');
    convertProject(project, out, { excludeConditions: ['Status.XX Deprecated'] });
    expect(readFileSync(join(out, 'Completed.adoc'), 'utf8')).not.toContain('Deprecated with no-break space.');
  });
});

describe('"Include only" is not the same as a Flare include[]', () => {
  it('drops every topic tagged with other tags', () => {
    const out = join(root, 'out-include-only');
    const rep = convertProject(project, out, { includeConditions: ['Target Presentation.PDF'] });
    const text = book(out);
    expect(text).toContain('Untagged Topic');
    expect(text).not.toContain('Completed Topic');
    expect(text).not.toContain('Translated Topic');
    expect(rep.skipped.length).toBe(3);
  });
});

describe('the Print Output preset', () => {
  const tags = ['Target Presentation.PDF', 'Target Presentation.Online Help', 'Status.4 Completed', 'Status.XX Deprecated'];
  const preset = BUILTIN_PRESETS.find((p) => p.id === 'print-output')!;

  it('only excludes, like a Flare print target', () => {
    expect(preset.includeConditions).toEqual([]);
    expect(matchPresetConditions(preset.excludeConditions, tags)).toEqual(['Target Presentation.Online Help']);
  });
});

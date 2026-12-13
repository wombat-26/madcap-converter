/**
 * Single documents → AsciiDoc or Writerside Markdown.
 *
 * MadCap Flare topics (and plain HTML) go through the flare2adoc pipeline
 * (src/flare2adoc); Word documents are turned into HTML with mammoth first and
 * then take the same path, so both outputs follow the same rules.
 */
import { existsSync } from 'fs';
import { copyFile, mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'fs/promises';
import { tmpdir } from 'os';
import { basename, dirname, extname, join } from 'path';
import { ConversionOptions, ConversionResult } from '../types/index';

type Options = Partial<ConversionOptions> & {
  copyImages?: boolean;
  markdownOptions?: { collapsible?: boolean };
  glossaryOptions?: { includeGlossary?: boolean; glossaryFormat?: 'separate' | 'book-appendix'; glossaryTitle?: string };
};

const TOPIC_EXT = new Set(['htm', 'html']);
const WORD_EXT = new Set(['docx']);

/** Same file names as in the Writerside images directory (writerside-project.ts). */
const mediaFileName = (p: string) => basename(p).normalize('NFC').replace(/[^\p{L}\p{N}._-]+/gu, '-');

export class DocumentService {
  async convertFile(inputPath: string, options: Options): Promise<ConversionResult>;
  async convertFile(inputPath: string, outputPath: string, options?: Options): Promise<ConversionResult>;
  async convertFile(inputPath: string, outputPathOrOptions: string | Options, options?: Options): Promise<ConversionResult> {
    const outputPath = typeof outputPathOrOptions === 'string' ? outputPathOrOptions : outputPathOrOptions.outputPath;
    const opts: Options = (typeof outputPathOrOptions === 'string' ? options : outputPathOrOptions) ?? {};

    const info = await stat(inputPath).catch(() => null);
    if (!info?.isFile()) throw new Error(`Invalid input file: ${inputPath} does not exist or is not a file`);

    const ext = extname(inputPath).toLowerCase().slice(1);
    const format = opts.format || 'asciidoc';
    if (WORD_EXT.has(ext)) return this.convertWord(await readFile(inputPath), basename(inputPath, extname(inputPath)), outputPath, { ...opts, format });
    if (!TOPIC_EXT.has(ext)) {
      throw new Error(`Unsupported file type: ${ext || '(none)'}. Supported types: htm, html, docx`);
    }
    return format === 'writerside-markdown' ? this.topicToWriterside(inputPath, outputPath, opts) : this.topicToAdoc(inputPath, outputPath, opts);
  }

  /** HTML text (pasted or uploaded without project); with options.inputPath the file's project is used. */
  async convertString(content: string, options: ConversionOptions): Promise<ConversionResult> {
    if (options.inputType === 'word') throw new Error('Word documents must be converted from a file or buffer');
    if (!content || !content.trim()) throw new Error('Invalid input content: empty');
    const { convertTopicFile, convertTopicHtml, convertTopicFileToWriterside, convertTopicHtmlToWriterside } = await import('../../flare2adoc/index');
    const fromFile = !!options.inputPath && /\.html?$/i.test(options.inputPath) && existsSync(options.inputPath);
    if (options.format === 'writerside-markdown') {
      const wsOpts = { excludeConditions: options.excludeConditions, includeConditions: options.includeConditions, collapsible: (options as Options).markdownOptions?.collapsible !== false };
      const res = fromFile ? convertTopicFileToWriterside(options.inputPath!, wsOpts) : convertTopicHtmlToWriterside(content, wsOpts);
      return writersideResult(res);
    }
    const adocOpts = {
      excludeConditions: options.excludeConditions,
      includeConditions: options.includeConditions,
      collapsible: options.asciidocOptions?.useCollapsibleBlocks === true,
      appleIcons: options.asciidocOptions?.useAppleIcons === true,
    };
    const res = fromFile ? convertTopicFile(options.inputPath!, adocOpts) : convertTopicHtml(content, adocOpts);
    return adocResult(res);
  }

  /** Word documents (inputType 'word') or HTML bytes. */
  async convertBuffer(buffer: Buffer, options: ConversionOptions): Promise<ConversionResult> {
    if (options.inputType === 'word') return this.convertWord(buffer, 'document', options.outputPath, options);
    return this.convertString(buffer.toString('utf8'), options);
  }

  getSupportedFormats(): string[] {
    return ['asciidoc', 'writerside-markdown'];
  }

  // ---------------------------------------------------------------------------

  /** Flare topic → AsciiDoc (snippets, variables, conditions, glossary …). */
  private async topicToAdoc(inputPath: string, outputPath: string | undefined, options: Options): Promise<ConversionResult> {
    const { convertTopicFile, renderGlossaryDocument, loadProject } = await import('../../flare2adoc/index');
    const res = convertTopicFile(inputPath, {
      excludeConditions: options.excludeConditions,
      includeConditions: options.includeConditions,
      inlineVariables: options.variableOptions?.extractVariables === false ? true : undefined,
      collapsible: options.asciidocOptions?.useCollapsibleBlocks === true,
      appleIcons: options.asciidocOptions?.useAppleIcons === true,
    });
    const result = adocResult(res);
    if (outputPath) {
      await mkdir(dirname(outputPath), { recursive: true });
      await writeFile(outputPath, res.adoc, 'utf8');
      if (res.variablesAdoc) await writeFile(join(dirname(outputPath), '_variables.adoc'), res.variablesAdoc, 'utf8');
      // glossary file next to the topic
      const g = options.asciidocOptions?.glossaryOptions ?? options.glossaryOptions;
      if (g?.includeGlossary) {
        const rel = g.glossaryFormat === 'book-appendix' ? 'appendices/glossary.adoc' : 'glossary.adoc';
        const glossaryAdoc = renderGlossaryDocument(
          loadProject(inputPath),
          join(dirname(inputPath), rel.replace(/\.adoc$/, '.htm')),
          rel,
          { format: g.glossaryFormat, title: g.glossaryTitle },
          { ...options, appleIcons: options.asciidocOptions?.useAppleIcons === true },
        );
        if (glossaryAdoc) {
          await mkdir(dirname(join(dirname(outputPath), rel)), { recursive: true });
          await writeFile(join(dirname(outputPath), rel), glossaryAdoc, 'utf8');
          result.glossaryContent = glossaryAdoc;
        }
      }
    }
    return result;
  }

  /** Flare topic → Writerside Markdown (images by file name, variables as %name% + v.list). */
  private async topicToWriterside(inputPath: string, outputPath: string | undefined, options: Options): Promise<ConversionResult> {
    const { convertTopicFileToWriterside } = await import('../../flare2adoc/index');
    const res = convertTopicFileToWriterside(inputPath, {
      excludeConditions: options.excludeConditions,
      includeConditions: options.includeConditions,
      collapsible: options.markdownOptions?.collapsible !== false,
    });
    if (outputPath) {
      const dir = dirname(outputPath);
      await mkdir(dir, { recursive: true });
      await writeFile(outputPath, res.md, 'utf8');
      if (res.vlist) await writeFile(join(dir, 'v.list'), res.vlist, 'utf8');
      if (options.copyImages !== false && res.media.length) {
        await mkdir(join(dir, 'images'), { recursive: true });
        for (const m of res.media) if (existsSync(m)) await copyFile(m, join(dir, 'images', mediaFileName(m)));
      }
    }
    return writersideResult(res);
  }

  /**
   * Word → HTML (mammoth, pictures as files) → the topic pipeline.
   * Pictures end up in images/ next to the output file.
   */
  private async convertWord(buffer: Buffer, name: string, outputPath: string | undefined, options: Options): Promise<ConversionResult> {
    const mammoth = (await import('mammoth')).default;
    const work = await mkdtemp(join(tmpdir(), 'word2doc-'));
    try {
      await mkdir(join(work, 'images'));
      let n = 0;
      const html = await mammoth.convertToHtml(
        { buffer },
        {
          styleMap: [
            "p[style-name='Code'] => pre:separator('\\n')",
            "r[style-name='Code Char'] => code",
            "p[style-name='Quote'] => blockquote:fresh",
          ],
          convertImage: mammoth.images.imgElement(async (image) => {
            const ext = (image.contentType?.split('/')[1] || 'png').replace('jpeg', 'jpg').replace(/\+.*$/, '');
            const file = `${name.replace(/[^\p{L}\p{N}_-]+/gu, '-')}-${++n}.${ext}`;
            await writeFile(join(work, 'images', file), await image.read());
            return { src: `images/${file}` };
          }),
        },
      );
      const topic = join(work, `${name}.htm`);
      await writeFile(topic, `<html><head><title>${escapeHtml(name)}</title></head><body>${html.value}</body></html>`, 'utf8');
      const res =
        options.format === 'writerside-markdown'
          ? await this.topicToWriterside(topic, outputPath, options)
          : await this.topicToAdoc(topic, outputPath, options);
      if (outputPath && options.format !== 'writerside-markdown' && n) {
        // AsciiDoc refers to images/… relative to the document
        const target = join(dirname(outputPath), 'images');
        await mkdir(target, { recursive: true });
        for (const f of await readdir(join(work, 'images'))) await copyFile(join(work, 'images', f), join(target, f));
      }
      const warnings = html.messages.map((m) => m.message);
      if (warnings.length) res.metadata = { ...res.metadata!, warnings: [...(res.metadata?.warnings ?? []), ...warnings] };
      return res;
    } finally {
      await rm(work, { recursive: true, force: true });
    }
  }
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function adocResult(res: { adoc: string; title: string | null; variablesAdoc?: string; resources: string[]; warnings: string[] }): ConversionResult {
  return {
    content: res.adoc,
    variablesFile: res.variablesAdoc,
    metadata: {
      title: res.title ?? undefined,
      wordCount: res.adoc.split(/\s+/).filter(Boolean).length,
      images: res.resources,
      warnings: res.warnings,
      format: 'asciidoc',
    },
  };
}

function writersideResult(res: { md: string; title: string; vlist: string; media: string[]; warnings: string[] }): ConversionResult {
  return {
    content: res.md,
    variablesFile: res.vlist || undefined,
    metadata: {
      title: res.title,
      wordCount: res.md.split(/\s+/).filter(Boolean).length,
      images: res.media,
      warnings: res.warnings,
      format: 'writerside-markdown',
    },
  };
}

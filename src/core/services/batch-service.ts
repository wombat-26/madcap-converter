/**
 * Folders / Flare projects → AsciiDoc or a Writerside help module.
 *
 * Flare projects go through the flare2adoc pipeline (src/flare2adoc); Word
 * documents found in the folder are converted one by one next to them.
 */
import { readdirSync, statSync } from 'fs';
import { join, relative, sep, extname, basename, dirname } from 'path';
import { ConversionOptions, ConversionResult } from '../types/index';
import { DocumentService } from './document-service';

export interface BatchConversionOptions extends Partial<ConversionOptions> {
  recursive?: boolean;
  preserveStructure?: boolean;
  copyImages?: boolean;
  renameFiles?: boolean;
  /** Flare projects: one output folder per target (.fltar) with its conditions, TOC and variables. */
  useTargets?: boolean;
  /** AsciiDoc: keep conditions as ifndef/endif; topics once, one book per TOC or target sets the attributes. */
  keepConditions?: boolean;
  snippetFiles?: boolean;
  /** With useTargets: only these targets (default: all). */
  targetNames?: string[];
  includePatterns?: string[];
  excludePatterns?: string[];
  useTOCStructure?: boolean;
  generateMasterDoc?: boolean;
  writersideOptions?: import('../types/index').WritersideOptions;
  /** Writerside: collapsible chapters, one instance per TOC (web UI options) */
  markdownOptions?: { collapsible?: boolean; instances?: boolean };
  glossaryOptions?: { includeGlossary?: boolean; glossaryFormat?: 'separate' | 'book-appendix'; glossaryTitle?: string };
  onProgress?: (progress: ConversionProgress) => void;
}

export interface ConversionProgress {
  currentFile: string;
  currentFileIndex: number;
  totalFiles: number;
  percentage: number;
  status: 'discovering' | 'converting' | 'completed' | 'error';
  message?: string;
  phase?: string;
  fileProgress?: number;
  processedFiles?: number;
  processedSize?: number;
  totalSize?: number;
}

export interface BatchConversionResult {
  totalFiles: number;
  convertedFiles: number;
  skippedFiles: number;
  errors: Array<{ file: string; error: string }>;
  skippedFilesList: Array<{ file: string; reason: string }>;
  results: Array<{ inputPath: string; outputPath: string; result: ConversionResult }>;
  /** old relative path → new relative path (renamed files, Writerside topics) */
  filenameMapping?: Map<string, string>;
  tocStructure?: {
    totalTOCs: number;
    discoveredFiles: number;
    masterDocumentPath?: string;
  };
}

/** Folders that never hold content (Flare output, VCS, build caches). */
const SKIP_DIRS = new Set(['Output', 'output', 'Analyzer', 'FileSync', 'node_modules', '.git', '.svn', '__MACOSX']);
const IMAGE_EXT = new Set(['.png', '.jpg', '.jpeg', '.gif', '.bmp', '.svg', '.webp']);

export class BatchService {
  private documentService = new DocumentService();

  async convertFolder(inputDir: string, outputDir: string, options: BatchConversionOptions = {}): Promise<BatchConversionResult> {
    const format = options.format || 'asciidoc';
    const result =
      format === 'writerside-markdown'
        ? await this.flareToWriterside(inputDir, outputDir, options)
        : await this.flareToAdoc(inputDir, outputDir, options);
    await this.convertWordFiles(inputDir, outputDir, { ...options, format }, result);
    return result;
  }

  /** What was uploaded (log output of the batch route). */
  async analyzeUploadedStructure(inputDir: string): Promise<{
    totalFiles: number;
    supportedFiles: number;
    snippetFiles: number;
    contentFiles: number;
    imageFiles: number;
    otherFiles: number;
    foundSnippets: string[];
    missingCommonDirs: string[];
    excludedDirectories: string[];
  }> {
    const a = {
      totalFiles: 0,
      supportedFiles: 0,
      snippetFiles: 0,
      contentFiles: 0,
      imageFiles: 0,
      otherFiles: 0,
      foundSnippets: [] as string[],
      missingCommonDirs: [] as string[],
      excludedDirectories: [] as string[],
    };
    for (const { path, skipped } of walk(inputDir)) {
      if (skipped) {
        a.excludedDirectories.push(relative(inputDir, path).split(sep).join('/'));
        continue;
      }
      a.totalFiles++;
      const ext = extname(path).toLowerCase();
      if (ext === '.htm' || ext === '.html') a.contentFiles++;
      else if (ext === '.flsnp') {
        a.snippetFiles++;
        a.foundSnippets.push(relative(inputDir, path).split(sep).join('/'));
      } else if (IMAGE_EXT.has(ext)) a.imageFiles++;
      else if (ext !== '.docx' && !ext.startsWith('.fl')) a.otherFiles++;
    }
    a.supportedFiles = a.totalFiles - a.otherFiles;
    const top = safeList(inputDir);
    for (const d of ['Content', 'Project']) if (!top.includes(d) && !safeList(join(inputDir, top[0] ?? '')).includes(d)) a.missingCommonDirs.push(d);
    return a;
  }

  /** Directory tree for the log, `maxDepth` levels deep. */
  async logDirectoryStructureWithAnalysis(dirPath: string, prefix = '', maxDepth = 3): Promise<void> {
    if (maxDepth < 0) return;
    const names = safeList(dirPath).filter((n) => !n.startsWith('.'));
    names.forEach((name, i) => {
      const p = join(dirPath, name);
      const last = i === names.length - 1;
      const isDir = isDirectory(p);
      console.log(`${prefix}${last ? '└── ' : '├── '}${isDir ? '📁 ' : ''}${name}`);
      if (isDir && !SKIP_DIRS.has(name)) void this.logDirectoryStructureWithAnalysis(p, prefix + (last ? '    ' : '│   '), maxDepth - 1);
    });
  }

  // ---------------------------------------------------------------------------

  private progress(options: BatchConversionOptions) {
    return (p: Partial<ConversionProgress>) =>
      options.onProgress?.({ currentFile: '', currentFileIndex: 0, totalFiles: 0, percentage: 0, status: 'converting', ...p });
  }

  private fileProgress(options: BatchConversionOptions) {
    const progress = this.progress(options);
    return (done: number, total: number, file: string) =>
      progress({
        currentFile: file.split(/[\\/]/).pop() || file,
        currentFileIndex: done,
        totalFiles: total,
        processedFiles: done,
        percentage: total ? Math.round((done / total) * 100) : 0,
      });
  }

  private async flareToAdoc(inputDir: string, outputDir: string, options: BatchConversionOptions): Promise<BatchConversionResult> {
    const { convertProject } = await import('../../flare2adoc/index');
    const progress = this.progress(options);
    progress({ status: 'discovering', message: 'Analysing Flare project' });
    const glossary = options.asciidocOptions?.glossaryOptions ?? options.glossaryOptions;
    if (options.useTargets) return this.flareTargetsToAdoc(inputDir, outputDir, options);
    const rep = convertProject(inputDir, outputDir, {
      excludeConditions: options.excludeConditions,
      includeConditions: options.includeConditions,
      inlineVariables: options.variableOptions?.extractVariables === false ? true : undefined,
      collapsible: options.asciidocOptions?.useCollapsibleBlocks === true,
      appleIcons: options.asciidocOptions?.useAppleIcons === true,
      copyResources: options.copyImages !== false,
      // the web UI's "copy images" copies the complete image folders, used or not
      copyAllMedia: options.copyImages !== false,
      renameFiles: options.renameFiles,
      keepConditions: options.keepConditions,
      snippetFiles: options.snippetFiles,
      glossaryFile: glossary?.includeGlossary ? { format: glossary.glossaryFormat, title: glossary.glossaryTitle } : undefined,
      onProgress: this.fileProgress(options),
    });
    progress({ status: 'completed', percentage: 100, totalFiles: rep.topics.length, processedFiles: rep.topics.length, currentFileIndex: rep.topics.length });
    return {
      totalFiles: rep.topics.length + rep.skipped.length,
      convertedFiles: rep.topics.length,
      skippedFiles: rep.skipped.length,
      errors: [],
      skippedFilesList: rep.skipped.map((file) => ({ file, reason: 'excluded by condition' })),
      results: rep.topics.map((t) => ({
        inputPath: t.source,
        outputPath: t.output,
        result: { content: '', metadata: { title: t.title, wordCount: 0, warnings: t.warnings, format: 'asciidoc' } },
      })),
      tocStructure: rep.books.length ? { totalTOCs: rep.books.length, discoveredFiles: rep.topics.length, masterDocumentPath: rep.books[0] } : undefined,
      filenameMapping: options.renameFiles ? rep.renamed : undefined,
    };
  }

  /** One run per Flare target; results of all targets in one report. */
  private async flareTargetsToAdoc(inputDir: string, outputDir: string, options: BatchConversionOptions): Promise<BatchConversionResult> {
    const { convertProjectTargets } = await import('../../flare2adoc/index');
    const glossary = options.asciidocOptions?.glossaryOptions ?? options.glossaryOptions;
    const rep = convertProjectTargets(inputDir, outputDir, {
      targetNames: options.targetNames,
      excludeConditions: options.excludeConditions,
      includeConditions: options.includeConditions,
      inlineVariables: options.variableOptions?.extractVariables === false ? true : undefined,
      collapsible: options.asciidocOptions?.useCollapsibleBlocks === true,
      appleIcons: options.asciidocOptions?.useAppleIcons === true,
      copyResources: options.copyImages !== false,
      copyAllMedia: options.copyImages !== false,
      renameFiles: options.renameFiles,
      keepConditions: options.keepConditions,
      snippetFiles: options.snippetFiles,
      glossaryFile: glossary?.includeGlossary ? { format: glossary.glossaryFormat, title: glossary.glossaryTitle } : undefined,
      onProgress: this.fileProgress(options),
    });
    // kept conditions: all targets share one report
    const runs = rep.targets.filter((t, i, all) => t.report && all.findIndex((x) => x.report === t.report) === i);
    const topics = runs.flatMap((t) => t.report!.topics);
    const skipped = runs.flatMap((t) => t.report!.skipped);
    this.progress(options)({ status: 'completed', percentage: 100, totalFiles: topics.length, processedFiles: topics.length, currentFileIndex: topics.length });
    const books = runs.flatMap((t) => t.report!.books);
    return {
      totalFiles: topics.length + skipped.length,
      convertedFiles: topics.length,
      skippedFiles: skipped.length,
      errors: rep.targets
        .filter((t) => !t.report)
        .map((t) => ({ file: `target ${t.target.name}`, error: `skipped (${t.skippedReason})` })),
      skippedFilesList: skipped.map((file) => ({ file, reason: 'excluded by condition' })),
      results: topics.map((t) => ({
        inputPath: t.source,
        outputPath: t.output,
        result: { content: '', metadata: { title: t.title, wordCount: 0, warnings: t.warnings, format: 'asciidoc' } },
      })),
      tocStructure: books.length ? { totalTOCs: books.length, discoveredFiles: topics.length, masterDocumentPath: books[0] } : undefined,
    };
  }

  private async flareTargetsToWriterside(inputDir: string, outputDir: string, options: BatchConversionOptions): Promise<BatchConversionResult> {
    const { convertProjectTargetsToWriterside } = await import('../../flare2adoc/index');
    const md = options.markdownOptions ?? {};
    const rep = convertProjectTargetsToWriterside(inputDir, outputDir, {
      targetNames: options.targetNames,
      excludeConditions: options.excludeConditions,
      includeConditions: options.includeConditions,
      collapsible: md.collapsible !== false,
      keepConditions: options.keepConditions,
      snippetFiles: options.snippetFiles,
      copyResources: options.copyImages !== false,
      copyAllMedia: options.copyImages !== false,
      onProgress: this.fileProgress(options),
    });
    // kept conditions: all targets share one module
    const runs = rep.targets.filter((t, i, all) => t.report && all.findIndex((x) => x.report === t.report) === i);
    const topics = runs.flatMap((t) => t.report!.topics);
    const skipped = runs.flatMap((t) => t.report!.skipped);
    this.progress(options)({ status: 'completed', percentage: 100, totalFiles: topics.length, processedFiles: topics.length, currentFileIndex: topics.length });
    return {
      totalFiles: topics.length + skipped.length,
      convertedFiles: topics.length,
      skippedFiles: skipped.length,
      errors: rep.targets
        .filter((t) => !t.report)
        .map((t) => ({ file: `target ${t.target.name}`, error: `skipped (${t.skippedReason})` })),
      skippedFilesList: skipped.map((file) => ({ file, reason: 'excluded by condition' })),
      results: topics.map((t) => ({
        inputPath: t.source,
        outputPath: t.output,
        result: { content: '', metadata: { title: t.title, wordCount: 0, warnings: t.warnings, format: 'writerside-markdown' } },
      })),
      tocStructure: runs.length
        ? { totalTOCs: runs.length, discoveredFiles: topics.length, masterDocumentPath: join(runs[0].outDir, 'writerside.cfg') }
        : undefined,
    };
  }

  private async flareToWriterside(inputDir: string, outputDir: string, options: BatchConversionOptions): Promise<BatchConversionResult> {
    const { convertProjectToWriterside } = await import('../../flare2adoc/index');
    const md = options.markdownOptions ?? {};
    const progress = this.progress(options);
    progress({ status: 'discovering', message: 'Analysing Flare project' });
    if (options.useTargets) return this.flareTargetsToWriterside(inputDir, outputDir, options);
    const rep = convertProjectToWriterside(inputDir, outputDir, {
      excludeConditions: options.excludeConditions,
      includeConditions: options.includeConditions,
      collapsible: md.collapsible !== false,
      keepConditions: options.keepConditions,
      snippetFiles: options.snippetFiles,
      instances: md.instances !== false,
      copyResources: options.copyImages !== false,
      copyAllMedia: options.copyImages !== false,
      onProgress: this.fileProgress(options),
    });
    progress({ status: 'completed', percentage: 100, totalFiles: rep.topics.length, processedFiles: rep.topics.length, currentFileIndex: rep.topics.length });
    return {
      totalFiles: rep.topics.length + rep.skipped.length,
      convertedFiles: rep.topics.length,
      skippedFiles: rep.skipped.length,
      errors: [],
      skippedFilesList: rep.skipped.map((file) => ({ file, reason: 'excluded by condition' })),
      results: rep.topics.map((t) => ({
        inputPath: t.source,
        outputPath: t.output,
        result: { content: '', metadata: { title: t.title, wordCount: 0, warnings: t.warnings, format: 'writerside-markdown' } },
      })),
      tocStructure: rep.instances.length
        ? { totalTOCs: rep.instances.length, discoveredFiles: rep.topics.length, masterDocumentPath: join(outputDir, 'writerside.cfg') }
        : undefined,
      // topic files are named after their titles (source → output, both relative, posix)
      filenameMapping: new Map([...rep.topicFiles].map(([src, file]) => [relative(rep.projectRoot, src).split(sep).join('/'), `topics/${file}`])),
    };
  }

  /** .docx files in the folder: AsciiDoc next to their place, Writerside into topics/. */
  private async convertWordFiles(inputDir: string, outputDir: string, options: BatchConversionOptions, result: BatchConversionResult) {
    const docs = walk(inputDir).filter((f) => !f.skipped && extname(f.path).toLowerCase() === '.docx' && !basename(f.path).startsWith('~$'));
    for (const { path } of docs) {
      const rel = relative(inputDir, path);
      const out =
        options.format === 'writerside-markdown'
          ? join(outputDir, 'topics', basename(rel, extname(rel)).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-') + '.md')
          : join(outputDir, dirname(rel), basename(rel, extname(rel)) + '.adoc');
      result.totalFiles++;
      try {
        const res = await this.documentService.convertFile(path, out, options);
        result.convertedFiles++;
        result.results.push({ inputPath: path, outputPath: out, result: res });
      } catch (e) {
        result.errors.push({ file: rel, error: e instanceof Error ? e.message : String(e) });
      }
    }
  }
}

function safeList(dir: string): string[] {
  try {
    return readdirSync(dir).sort();
  } catch {
    return [];
  }
}

function isDirectory(p: string): boolean {
  try {
    return statSync(p).isDirectory();
  } catch {
    return false;
  }
}

/** All files below `dir`; skipped folders are reported, not entered. */
function walk(dir: string, out: { path: string; skipped?: boolean }[] = []) {
  for (const name of safeList(dir)) {
    if (name.startsWith('.')) continue;
    const p = join(dir, name);
    if (isDirectory(p)) {
      if (SKIP_DIRS.has(name)) out.push({ path: p, skipped: true });
      else walk(p, out);
    } else out.push({ path: p });
  }
  return out;
}

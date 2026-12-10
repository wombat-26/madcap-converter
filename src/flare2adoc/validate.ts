/**
 * Renders AsciiDoc files with Asciidoctor.js and collects its log messages
 * (warnings about broken structure, missing attributes, unresolved includes, …).
 */
import { createRequire } from 'module';

const require = createRequire(import.meta.url);

export function validateFiles(files: string[]): { file: string; messages: string[]; html: string }[] {
  const Asciidoctor = require('asciidoctor');
  const A = Asciidoctor();
  return files.map((file) => {
    const logger = A.MemoryLogger.create();
    A.LoggerManager.setLogger(logger);
    const html = A.convertFile(file, {
      to_file: false,
      safe: 'unsafe',
      standalone: false,
      attributes: { 'attribute-missing': 'warn' },
    }) as string;
    const messages = logger.getMessages().map((m: any) => `${m.getSeverity()}: ${m.getText()}`);
    return { file, messages, html };
  });
}

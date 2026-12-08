// Renders an AsciiDoc file with Asciidoctor.js and prints {html, messages} as JSON.
// Runs as a separate process because Opal does not work inside Jest's VM sandbox.
const A = require('asciidoctor')();
const logger = A.MemoryLogger.create();
A.LoggerManager.setLogger(logger);
const html = A.convertFile(process.argv[2], {
  to_file: false,
  safe: 'unsafe',
  standalone: false,
  attributes: { 'attribute-missing': 'warn' },
});
process.stdout.write(JSON.stringify({ html, messages: logger.getMessages().map((m) => m.getText()) }));

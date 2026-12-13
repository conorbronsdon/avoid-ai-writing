// Produce a self-contained local file without fetching dependencies.
'use strict';
const fs = require('node:fs');
const path = require('node:path');

const scripts = ['../detector/patterns.js', '../detector/validate.js', 'audit.js', 'ui.js'];
const readFile = name => fs.readFileSync(path.join(__dirname, name), 'utf8');

function build(readRaw = readFile) {
  // core.autocrlf checkouts give every file CRLF line endings. Work in LF so
  // the markers match and every checkout builds the same page.
  const read = name => readRaw(name).replace(/\r\n?/g, '\n');
  let page = read('index.html');
  function inline(marker, content) {
    const parts = page.split(marker);
    if (parts.length !== 2) throw new Error('Expected one template marker: ' + marker);
    page = parts.join(content);
  }
  inline('<head>', '<head>\n<!--\n' + read('../LICENSE') + '\n-->');
  inline('<link rel="stylesheet" href="style.css">', '<style>' + read('style.css') + '</style>');
  // Inline only the fixed, versioned resources. Fail if the template drifts.
  const tags = scripts.map(file => '<script src="' + file + '"></script>');
  const sources = scripts.map(file => {
    const text = read(file);
    if (text.toLowerCase().includes('</script')) throw new Error('Cannot inline ' + file);
    return '<script>' + text + '</script>';
  });
  inline(tags.join('\n'), sources.join('\n'));
  return page;
}
if (require.main === module) {
  fs.writeFileSync(process.argv[2] || 'playground.html', build());
}
module.exports = build;

// Produce a self-contained local file without fetching dependencies.
'use strict';
const fs = require('node:fs');
const path = require('node:path');

function build() {
  const read = name => fs.readFileSync(path.join(__dirname, name), 'utf8');
  return read('index.html')
    .replace('<head>', () => '<head>\n<!--\n' + read('../LICENSE') + '\n-->')
    .replace('<link rel="stylesheet" href="style.css">', () => '<style>' + read('style.css') + '</style>')
    .replace(/<script src="([^"]+)"><\/script>/g, (_, file) =>
      '<script>' + read(file).replace(/<\/script/gi, '<\\/script') + '</script>');
}
if (require.main === module) {
  fs.writeFileSync(process.argv[2] || 'playground.html', build());
}
module.exports = build;

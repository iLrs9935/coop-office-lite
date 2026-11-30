import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import fs from 'node:fs';
import { createHash } from 'node:crypto';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../src/compiler');
const require = createRequire(path.join(root, 'package.json'));
require('esbuild').buildSync({
  entryPoints: [path.join(root, 'worker.mjs')],
  bundle: true,
  platform: 'node',
  target: 'node20',
  format: 'cjs',
  outfile: path.join(root, 'compiler.bundle.cjs'),
  legalComments: 'eof'
});
const sources = Object.fromEntries(['worker.mjs', 'policy.mjs', 'ooxml.mjs', 'markdown.mjs', 'spec.json'].map(file => [file, createHash('sha256').update(fs.readFileSync(path.join(root, file))).digest('hex')]));
fs.writeFileSync(path.join(root, 'build-manifest.json'), JSON.stringify({
  spec_version: JSON.parse(fs.readFileSync(path.join(root,'spec.json'),'utf8')).version,
  sources,
  bundle_sha256: createHash('sha256').update(fs.readFileSync(path.join(root, 'compiler.bundle.cjs'))).digest('hex')
}, null, 2) + '\n');
console.log('Built COLite compiler (HTML parser bundled; no npm packages required at runtime)');

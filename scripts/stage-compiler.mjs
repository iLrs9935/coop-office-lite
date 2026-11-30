// Build-time packaging only. The installed product never downloads runtimes.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'),
  source = path.join(repo, 'src/compiler');
const argv = process.argv.slice(2),
  options = {};
for (let i = 0; i < argv.length; i += 2) {
  if (!argv[i].startsWith('--') || !argv[i + 1]) throw new Error('Use --resources DIR [--target RUST_TARGET] [--runtime NODE --license LICENSE]');
  options[argv[i].slice(2)] = argv[i + 1];
}
const resources = path.resolve(options.resources || path.join(repo, 'src-tauri')),
  target = options.target || `${process.arch === 'arm64' ? 'aarch64' : 'x86_64'}-${process.platform === 'darwin' ? 'apple-darwin' : process.platform === 'win32' ? 'pc-windows-msvc' : 'unknown-linux-gnu'}`;
const platform = target.includes('apple') ? 'darwin' : target.includes('windows') ? 'win' : 'linux',
  arch = target.startsWith('aarch64') ? 'arm64' : 'x64';
const hash = file => createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const manifest = JSON.parse(fs.readFileSync(path.join(source, 'build-manifest.json'), 'utf8'));
for (const [name, expected] of Object.entries(manifest.sources)) if (hash(path.join(source, name)) !== expected) throw new Error(`Compiler source ${name} changed: run npm --prefix src/compiler ci and npm --prefix src/compiler run build`);
if (hash(path.join(source, 'compiler.bundle.cjs')) !== manifest.bundle_sha256) throw new Error('Compiler bundle differs from its build manifest');
const out = path.join(resources, 'compiler');
fs.mkdirSync(out, {
  recursive: true
});
for (const file of ['spec.json', 'compiler.bundle.cjs', 'build-manifest.json', 'THIRD-PARTY-NOTICES.txt', 'workbench.html', 'workbench.js', 'workbench.css', 'i18n.json']) fs.copyFileSync(path.join(source, file), path.join(out, file));
fs.copyFileSync(path.join(repo, 'src/ui-language.js'), path.join(resources, 'ui-language.js'));
fs.cpSync(path.join(source, 'examples'), path.join(out, 'examples'), {
  recursive: true
});
const spec = JSON.parse(fs.readFileSync(path.join(source, 'spec.json'), 'utf8'));
fs.writeFileSync(path.join(out, 'spec.md'), '# COLite HTML Compiler · ' + spec.version + '\n\n' + spec.recommendations.map(v => '- ' + v).join('\n') + '\n\n' + Object.entries(spec.targets_detail).map(([target, v]) => '## ' + target.toUpperCase() + '\n\n' + v.native_output + '\n\nSupported: ' + v.elements.join(', ') + '.\n\nStyles: ' + v.styles.join(', ') + '.\n\n' + v.degradation.map(s => '- ' + s).join('\n') + '\n\n```html\n' + v.minimal_html + '\n```').join('\n\n') + '\n');
if (platform === 'darwin') {
  if (process.platform !== 'darwin') throw new Error('macOS compiler helper must be built on macOS');
  execFileSync('xcrun', ['swiftc', '-O', '-target', `${arch === 'arm64' ? 'arm64' : 'x86_64'}-apple-macos12.0`, path.join(source, 'native/colite-webkit.swift'), '-o', path.join(out, 'colite-webkit')], {
    stdio: 'inherit'
  });
}
let runtime = options.runtime,
  license = options.license,
  version,
  archiveSha;
if (!runtime) {
  version = process.env.COLITE_NODE_VERSION || '24.22.1';
  const extension = platform === 'win' ? 'zip' : 'tar.gz',
    folder = `node-v${version}-${platform}-${arch}`,
    archive = `${folder}.${extension}`,
    base = `https://nodejs.org/dist/v${version}/`;
  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'colite-node-stage-'));
  try {
    const checks = await fetch(base + 'SHASUMS256.txt', {
      signal: AbortSignal.timeout(30000)
    }).then(r => {
      if (!r.ok) throw new Error('Could not fetch official Node checksums');
      return r.text();
    });
    const expected = checks.split('\n').map(v => v.trim().split(/\s+/)).find(v => v[1] === archive)?.[0];
    if (!expected) throw new Error('Official Node archive not found for ' + target);
    const response = await fetch(base + archive, {
      signal: AbortSignal.timeout(180000)
    });
    if (!response.ok) throw new Error('Could not download official Node runtime');
    const file = path.join(temporary, archive);
    fs.writeFileSync(file, Buffer.from(await response.arrayBuffer()));
    archiveSha = hash(file);
    if (archiveSha !== expected) throw new Error('Node archive checksum mismatch');
    execFileSync('tar', ['-xf', file, '-C', temporary], {
      stdio: 'inherit'
    });
    const dist = path.join(temporary, folder);
    runtime = path.join(dist, platform === 'win' ? 'node.exe' : 'bin/node');
    license = path.join(dist, 'LICENSE');
    stageRuntime(runtime, license);
    fs.writeFileSync(path.join(resources, 'automation/runtime.json'), JSON.stringify({
      version: 'v' + version,
      platform,
      arch,
      archive_sha256: archiveSha,
      source: base + archive
    }, null, 2) + '\n');
  } finally {
    fs.rmSync(temporary, {
      recursive: true,
      force: true
    });
  }
} else {
  if (!license) throw new Error('The matching Node license is required');
  stageRuntime(runtime, license);
}
function stageRuntime(runtime, license) {
  const out = path.join(resources, 'automation');
  fs.mkdirSync(out, {
    recursive: true
  });
  const file = path.join(out, platform === 'win' ? 'node.exe' : 'node');
  fs.copyFileSync(runtime, file);
  fs.chmodSync(file, 0o755);
  fs.copyFileSync(license, path.join(out, 'NODE-LICENSE'));
}
console.log(JSON.stringify({
  resources,
  target,
  compiler_bytes: fs.statSync(path.join(out, 'compiler.bundle.cjs')).size,
  runtime: path.join(resources, 'automation', platform === 'win' ? 'node.exe' : 'node')
}));

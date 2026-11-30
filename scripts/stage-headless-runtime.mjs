// Bundle a standalone Node distribution's executable and its matching license.
// No downloads or changes to the system Node installation.
import { copyFileSync, mkdirSync, chmodSync, realpathSync, readFileSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';

const [runtime, license, resources] = process.argv.slice(2);
if (!runtime || !license || !resources || process.argv.length !== 5) {
  throw new Error('Usage: node scripts/stage-headless-runtime.mjs NODE_EXECUTABLE NODE_LICENSE RESOURCE_DIRECTORY');
}
const source = realpathSync(runtime);
const version = execFileSync(source, ['--version'], {
  timeout: 5000, encoding: 'utf8', env: { ...process.env, NODE_OPTIONS: '', NODE_PATH: '' },
}).trim();
if (!/^v(?:2[0-9]|[3-9][0-9])\./.test(version)) throw new Error('Node.js 20+ is required');
const target = join(resolve(resources), 'automation');
mkdirSync(target, { recursive: true });
const executable = join(target, process.platform === 'win32' ? 'node.exe' : 'node');
copyFileSync(source, executable);
chmodSync(executable, 0o755);
copyFileSync(license, join(target, 'NODE-LICENSE'));
console.log(JSON.stringify({ executable, version, sha256: createHash('sha256').update(readFileSync(executable)).digest('hex') }));

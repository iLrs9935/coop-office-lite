// The vector master and motion stylesheet supply every static and animated SVG.
import { readFile, writeFile } from 'node:fs/promises';

const root = new URL('../', import.meta.url);
const master = await readFile(new URL('logo/colite-master.svg', root), 'utf8');
const motion = await readFile(new URL('logo/colite-motion.css', root), 'utf8');
const animated = master.replace('</defs>', '</defs>\n<style>\n' + motion + '</style>');
const staticLogo = master.replace(/<!-- launch-only:start -->[\s\S]*?<!-- launch-only:end -->\n?/g, '');

await writeFile(new URL('src/brand/colite-launch.svg', root), animated);
for (const destination of [
  'src/brand/colite-logo.svg',
  'logo/approved/colite-logo.svg',
  'logo/icon-pack/icon.svg',
]) {
  await writeFile(new URL(destination, root), staticLogo);
}
console.log('Built animated and static SVGs from the shared vector master.');

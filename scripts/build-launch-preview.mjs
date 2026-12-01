import { readFile, writeFile } from 'node:fs/promises';

const root = new URL('../', import.meta.url);
let html = await readFile(new URL('src/index.html', root), 'utf8');
html = html.replace('<head>', '<head>\n<base href="../src/">')
  .replace(/  <script src="([^"]+)"><\/script>\n/g,
    (tag, source) => source === 'launch.js' ? tag : '')
  .replace('<title>COLite</title>', '<title>COLite · 启动动画预览</title>');

const controls = `<style>
.preview-controls { position:fixed; bottom:14px; left:50%; transform:translateX(-50%); z-index:10002;
  display:flex; gap:12px; align-items:center; padding:10px 14px; border:1px solid var(--line-hi);
  border-radius:12px; background:var(--pop); color:var(--fg); font-size:12px; white-space:nowrap; }
.preview-controls button { font:inherit; background:transparent; border:0; color:inherit; cursor:pointer; padding:6px; }
.preview-controls label { display:flex; gap:5px; align-items:center; }
</style>
<div class="preview-controls">
  <button id="preview-replay">重新播放</button>
  <button id="preview-theme">切换深浅背景</button>
  <label><input id="preview-loop" type="checkbox" checked>循环</label>
</div>
<script>
let loopTimer;
function schedule() {
  clearTimeout(loopTimer);
  if (document.getElementById('preview-loop').checked) loopTimer = setTimeout(replay, 6500);
}
function replay() {
  COLiteLaunch.play();
  schedule();
}
document.getElementById('preview-replay').onclick = replay;
document.getElementById('preview-loop').onchange = schedule;
document.getElementById('preview-theme').onclick = function () {
  const root = document.documentElement;
  root.dataset.theme = root.dataset.theme === 'light' ? 'dark' : 'light';
  replay();
};
schedule();
</script>`;
await writeFile(new URL('outputs/launch-animation-preview.html', root), html.replace('</body>', controls + '</body>'));

let svg = await readFile(new URL('src/brand/colite-launch.svg', root), 'utf8');
svg = svg.replace('<svg ', '<svg class="brand-mark" ')
  .replace('width="512" height="512" viewBox=', 'width="80" height="80" viewBox=');
const inspector = html
  .replace('<img class="brand-mark" src="brand/colite-logo.svg" alt="" width="80" height="80">', svg)
  .replace('<script>COLiteLaunch.init();</script>', '');
const timeline = `<style>
.inspect { position:fixed; z-index:10002; bottom:14px; left:50%; transform:translateX(-50%);
  display:flex; align-items:center; gap:12px; width:min(540px,90vw); padding:12px;
  background:var(--pop); border:1px solid var(--line-hi); border-radius:12px; }
.inspect input { flex:1; }
</style>
<div class="inspect"><label for="timeline">时间</label>
  <input id="timeline" type="range" min="0" max="4490" value="0" step="10">
  <output id="seconds">0.00s</output>
</div>
<script>
const timeline = document.getElementById('timeline');
function scrub() {
  const time = Number(timeline.value);
  document.getElementById('seconds').textContent = (time / 1000).toFixed(2) + 's';
  for (const animation of document.getAnimations()) {
    animation.pause();
    animation.currentTime = time;
  }
}
window.addEventListener('keydown', function (event) {
  if (event.target === timeline) event.stopPropagation();
}, true);
timeline.addEventListener('input', scrub);
COLiteLaunch.play({ autoFinish: false });
scrub();
</script>`;
await writeFile(new URL('outputs/launch-keyframe-inspector.html', root), inspector.replace('</body>', timeline + '</body>'));
console.log('Built previews using the application launch controller.');

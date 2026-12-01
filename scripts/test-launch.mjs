// Regression checks for replay, early exit, and ownership of launch state.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

const source = await readFile(new URL('../src/launch.js', import.meta.url), 'utf8');
function fixture(reduced = false, storedMode = null, secondary = false) {
  const timers = new Map();
  const observers = [];
  const animations = [];
  let timerId = 0;
  let screen;
  class Element {
    constructor(tag = 'div') {
      this.tagName = tag;
      this.attributes = new Map();
      this.listeners = new Map();
      const classes = new Set();
      this.classList = {
        add: name => classes.add(name),
        remove: name => classes.delete(name),
        contains: name => classes.has(name),
      };
    }
    setAttribute(name, value) { this.attributes.set(name, value); }
    getAttribute(name) { return this.attributes.get(name); }
    addEventListener(name, callback) {
      if (!this.listeners.has(name)) this.listeners.set(name, new Set());
      this.listeners.get(name).add(callback);
    }
    removeEventListener(name, callback) { this.listeners.get(name)?.delete(callback); }
    emit(name) { for (const callback of [...(this.listeners.get(name) || [])]) callback(); }
    appendChild() {}
    remove() { if (screen === this) screen = null; }
    getBoundingClientRect() { return { left: 0, top: 0, width: 1280, height: 800 }; }
  }
  const home = new Element('img');
  home.setAttribute('src', 'brand/colite-launch.svg');
  home.getBoundingClientRect = () => ({ left: 600, top: 100, width: 80, height: 80 });
  home.animate = (frames, options) => {
    const animation = { frames, options, cancelled: false, cancel() { this.cancelled = true; } };
    animations.push(animation);
    return animation;
  };
  const start = new Element();
  const select = new Element('select');
  const document = new Element();
  const window = new Element();
  document.documentElement = new Element();
  document.querySelector = () => home;
  document.getElementById = id => {
    if (id === 'start-screen') return start;
    if (id === 'launch-animation-select') return select;
    return screen;
  };
  document.createElement = tag => new Element(tag);
  document.body = { prepend: element => { screen = element; } };
  window.matchMedia = () => ({ matches: reduced });
  window._eoSecondaryWindow = secondary;
  const context = {
    window, document,
    localStorage: {
      getItem: () => storedMode,
      setItem: (_key, value) => { storedMode = value; },
    },
    setTimeout(callback) { const id = ++timerId; timers.set(id, callback); return id; },
    clearTimeout: id => timers.delete(id),
    MutationObserver: class {
      constructor(callback) { this.callback = callback; observers.push(this); }
      observe() {}
      disconnect() { this.disconnected = true; }
    },
  };
  vm.runInNewContext(source, context);
  return { player: window.COLiteLaunch, document, window, start, home, select, timers, observers, animations,
    storedMode: () => storedMode,
    hasScreen: () => Boolean(screen) };
}

for (const [mode, primaryPlays, secondaryPlays] of [
  [null, true, false], ['startup', true, false], ['off', false, false],
  ['window', true, true], ['invalid', true, false],
]) {
  for (const secondary of [false, true]) {
    const f = fixture(false, mode, secondary);
    const shouldPlay = secondary ? secondaryPlays : primaryPlays;
    f.player.init();
    assert.equal(f.hasScreen(), shouldPlay);
    let ready = false;
    const finished = f.player.whenStartupFinished().then(() => { ready = true; });
    await Promise.resolve();
    assert.equal(ready, !shouldPlay, 'pending files wait only for an animation that plays');
    if (shouldPlay) f.animations[0].onfinish();
    await finished;
    f.select.value = 'window';
    f.select.emit('change');
    assert.equal(f.storedMode(), 'window');
  }
}
console.log('PASS startup modes, preference persistence, and launch-file timing');

{
  const f = fixture();
  const first = f.player.play();
  const staleTimeout = [...f.timers.values()][0];
  const second = f.player.play();
  assert(f.animations[0].cancelled);
  assert.equal(f.timers.size, 1);
  assert.equal(f.document.listeners.get('keydown').size, 1);
  assert.match(f.home.getAttribute('src'), /colite-launch\.svg\?play=/);
  staleTimeout();
  assert(f.hasScreen(), 'an obsolete timeout must not stop a replay');
  first.finish();
  assert(f.hasScreen(), 'an obsolete controller must not stop a replay');
  second.finish();
  second.finish();
  assert(!f.hasScreen());
  assert.equal(f.timers.size, 0);
  assert.equal(f.home.getAttribute('src'), 'brand/colite-logo.svg');
  assert.equal(f.document.listeners.get('keydown').size, 0);
  assert(f.observers.every(observer => observer.disconnected));
  console.log('PASS replay owns its state and cleans obsolete handlers');
}
for (const reason of ['keyboard', 'resize', 'image-error', 'document-open', 'finish']) {
  const f = fixture();
  f.player.play();
  if (reason === 'keyboard') f.document.emit('keydown');
  if (reason === 'resize') f.window.emit('resize');
  if (reason === 'image-error') f.home.emit('error');
  if (reason === 'document-open') {
    f.start.classList.add('hidden');
    f.observers[0].callback();
  }
  if (reason === 'finish') f.animations[0].onfinish();
  assert(!f.hasScreen(), reason);
  assert(!f.document.documentElement.classList.contains('launch-active'), reason);
  assert.equal(f.home.getAttribute('src'), 'brand/colite-logo.svg');
  assert.equal(f.timers.size, 0);
  console.log('PASS ' + reason + ' reveals the standard logo');
}
{
  const f = fixture(true);
  f.player.play();
  assert.equal(f.animations.length, 0);
  assert(!f.hasScreen());
  assert.equal(f.home.getAttribute('src'), 'brand/colite-logo.svg');
  console.log('PASS reduced motion immediately displays the standard logo');
}

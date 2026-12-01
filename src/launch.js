// The home image remains the animation's image until it reaches its final slot.
(function () {
  'use strict';
  var duration = 4500;
  var renderScale = 2;
  var active = null;
  var replayCount = 0;
  var preferenceKey = 'eo-launch-animation';
  var startupFinished = Promise.resolve();

  function preference() {
    try {
      var value = localStorage.getItem(preferenceKey);
      if (value === 'off' || value === 'window') return value;
    } catch (_) {}
    return 'startup';
  }

  function shouldPlay() {
    var mode = preference();
    return !window.matchMedia('(prefers-reduced-motion: reduce)').matches &&
      (mode === 'window' || (mode === 'startup' && !window._eoSecondaryWindow));
  }

  function init() {
    var select = document.getElementById('launch-animation-select');
    if (select) {
      select.value = preference();
      select.addEventListener('change', function () {
        try { localStorage.setItem(preferenceKey, select.value); } catch (_) {}
      });
      window.addEventListener('storage', function (event) {
        if (event.key === preferenceKey || event.key === null) select.value = preference();
      });
    }
    if (shouldPlay()) {
      var controller = play();
      if (controller) startupFinished = controller.finished;
    } else {
      document.documentElement.classList.remove('launch-active');
    }
  }

  function play(options) {
    options = options || {};
    if (active) active.finish();
    var home = document.querySelector('.brand-mark');
    var start = document.getElementById('start-screen');
    if (!home || !start) return null;
    var screen = document.getElementById('launch-screen');
    if (!screen) {
      screen = document.createElement('div');
      screen.id = 'launch-screen';
      screen.className = 'launch-screen';
      screen.setAttribute('aria-hidden', 'true');
      var backdrop = document.createElement('div');
      backdrop.className = 'launch-backdrop';
      screen.appendChild(backdrop);
      document.body.prepend(screen);
    }
    var motion;
    var timer;
    var observer;
    var finished = false;
    var resolveFinished;
    var finishedPromise = new Promise(function (resolve) { resolveFinished = resolve; });
    var controller = { finish: finish, finished: finishedPromise };
    active = controller;
    document.documentElement.classList.add('launch-active');

    function finish() {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      if (observer) observer.disconnect();
      if (motion) motion.cancel();
      // This asset is generated from the same vector master at its final state.
      home.setAttribute('src', 'brand/colite-logo.svg');
      screen.remove();
      document.documentElement.classList.remove('launch-active');
      document.removeEventListener('keydown', finish, true);
      window.removeEventListener('resize', finish);
      home.removeEventListener('error', finish);
      active = null;
      resolveFinished();
    }
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches ||
        start.classList.contains('hidden') || !home.animate) {
      finish();
      return controller;
    }
    var target = home.getBoundingClientRect();
    var viewport = screen.getBoundingClientRect();
    if (!target.width || !viewport.width) {
      finish();
      return controller;
    }
    if (home.tagName.toLowerCase() === 'img' &&
        home.getAttribute('src') !== 'brand/colite-launch.svg') {
      replayCount += 1;
      home.setAttribute('src', 'brand/colite-launch.svg?play=' + replayCount);
    }
    var size = Math.min(330, viewport.width * 0.68, viewport.height * 0.6);
    var dx = viewport.left + viewport.width / 2 - (target.left + target.width / 2);
    var dy = viewport.top + viewport.height / 2 - (target.top + target.height / 2);
    function frame(offset, progress) {
      var remaining = 1 - progress;
      // Give the SVG a 2× viewport and downscale from the top-left corner.
      // Keep the movement and the visible bounds in display pixels.
      var width = target.width + (size - target.width) * remaining;
      var height = target.height + (size - target.height) * remaining;
      var x = dx * remaining - (width - target.width) / 2;
      var y = dy * remaining - (height - target.height) / 2;
      return {
        offset: offset,
        width: width * renderScale + 'px',
        height: height * renderScale + 'px',
        transform: 'translate(' + x + 'px,' + y + 'px) scale(' + 1 / renderScale + ')',
        opacity: 1,
      };
    }
    // Zero speed and acceleration at both ends of the quintic curve.
    var frames = [frame(0, 0), frame(0.69, 0)];
    for (var i = 1; i <= 64; i++) {
      var t = i / 64;
      var progress = t * t * t * (10 + t * (-15 + 6 * t));
      frames.push(frame(0.69 + 0.29 * t, progress));
    }
    frames.push(frame(1, 1));
    motion = home.animate(frames, { duration: duration, fill: 'forwards', easing: 'linear' });
    screen.addEventListener('pointerdown', finish, { once: true });
    document.addEventListener('keydown', finish, true);
    window.addEventListener('resize', finish);
    home.addEventListener('error', finish, { once: true });
    observer = new MutationObserver(function () {
      if (start.classList.contains('hidden')) finish();
    });
    observer.observe(start, { attributes: true, attributeFilter: ['class'] });
    if (options.autoFinish !== false) {
      motion.onfinish = finish;
      timer = setTimeout(finish, duration + 100);
    }
    return controller;
  }
  window.COLiteLaunch = {
    init: init,
    play: play,
    whenStartupFinished: function () { return startupFinished; },
    duration: duration,
  };
  if (shouldPlay()) document.documentElement.classList.add('launch-active');
})();

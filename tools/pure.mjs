// Is the picture made from the time alone?
//
// A film is a function of time: give it an instant, get a frame. Anything else it reads — the wall clock, a random
// number, a timer, an animation the browser runs by itself — makes frames depend on when and how often they were
// drawn. Some of that `repeat` sees, because the same instant comes out different twice. Some it cannot: a random
// number drawn while the film is being set up is the same for the whole page, so one browser agrees with itself,
// but the renderer runs several browsers, each with its own draw, and the film changes where one hands over to the
// next. So the page is watched from before its first line runs, and every such read is noted with the line that
// made it.
//
// What counts:
//   Math.random(), crypto.getRandomValues(), Date.now(), new Date() with no arguments, performance.now()
//     anywhere: while the page loads and acts are set up, and while frames are drawn
//   setTimeout / setInterval / requestAnimationFrame asked for while a frame is drawn (it would finish later, by the clock)
//   setInterval and requestAnimationFrame asked for at any time (a loop of its own)
//   an animation or transition the browser is running by itself after a frame is drawn, an SVG animation that is
//   not paused, a video or sound that is playing
// What does not: Three.js giving each object a random id (generateUUID) — an id is never drawn.

/** Installed before the page's first script. Keeps a tally in window.__tlPure. */
export const HOOK = `(() => {
  const tally = new Map(), state = { phase: 'load' };
  const where = () => {
    const lines = (new Error().stack || '').split('\\n').slice(1);
    for (const l of lines) {
      if (l.includes('__tlPure')) continue;
      if (/generateUUID/.test(l)) return null;
      const m = l.match(/\\(?((?:https?|file):[^\\s)]+?):(\\d+):\\d+\\)?$/);
      if (m) return m[1].split('/').pop().split('?')[0] + ':' + m[2];
    }
    return '(unknown)';
  };
  const note = (what, always) => {
    if (!always && state.phase !== 'seek' && state.phase !== 'load') return true;
    const w = where();
    if (w === null) return true;
    const key = what + '|' + state.phase + '|' + w, n = tally.get(key);
    tally.set(key, n ? { ...n, n: n.n + 1 } : { what, phase: state.phase, where: w, n: 1 });
    return true;
  };
  const wrap = (obj, name, what, rule) => {
    const orig = obj[name];
    if (typeof orig !== 'function') return;
    obj[name] = { [name]: function __tlPure(...a) { if (rule(a)) note(what, false); return orig.apply(this, a); } }[name];
  };
  const always = () => true, drawing = () => state.phase === 'seek';
  wrap(Math, 'random', 'Math.random()', always);
  wrap(Date, 'now', 'Date.now()', always);
  if (window.performance) wrap(performance, 'now', 'performance.now()', always);
  if (window.crypto) wrap(crypto, 'getRandomValues', 'crypto.getRandomValues()', always);
  const D = Date;
  window.Date = new Proxy(D, { construct(t, a, nt) { if (!a.length) note('new Date()', false); return Reflect.construct(t, a, nt); } });
  wrap(window, 'setTimeout', 'setTimeout()', drawing);
  const loop = (name) => { const orig = window[name]; window[name] = { [name]: function __tlPure(...a) { note(name + '()', true); return orig.apply(this, a); } }[name]; };
  loop('setInterval'); loop('requestAnimationFrame');

  // the film is published as window.throughline: follow its seek, so reads while drawing are told apart
  let film;
  Object.defineProperty(window, 'throughline', {
    configurable: true, enumerable: true,
    get() { return film; },
    set(v) {
      film = v;
      if (!v || typeof v.seek !== 'function') return;
      const seek = v.seek;
      v.seek = function __tlPure(t) { const was = state.phase; state.phase = 'seek'; try { return seek.call(this, t); } finally { state.phase = was === 'seek' ? 'seek' : 'idle'; } };
      Promise.resolve(v.ready).then(() => { if (state.phase === 'load') state.phase = 'idle'; });
    },
  });
  window.__tlPure = {
    reads: () => [...tally.values()],
    running() {
      const out = [];
      const name = e => !e ? '?' : e.nodeType === 1 ? e.tagName.toLowerCase() + (e.id ? '#' + e.id : '') + (typeof e.className === 'string' && e.className ? '.' + e.className.trim().split(/\\s+/).join('.') : '') : '?';
      for (const an of document.getAnimations ? document.getAnimations() : []) {
        if (an.playState !== 'running') continue;
        const what = an.transitionProperty ? 'transition of ' + an.transitionProperty : an.animationName ? 'animation ' + an.animationName : 'animation';
        out.push({ what, on: name(an.effect && an.effect.target) });
      }
      for (const svg of document.querySelectorAll('svg')) {
        if (svg.querySelector('animate, animateTransform, animateMotion, set') && !(svg.animationsPaused && svg.animationsPaused())) out.push({ what: 'SVG animation', on: name(svg) });
      }
      for (const m of document.querySelectorAll('video, audio')) if (!m.paused) out.push({ what: m.tagName.toLowerCase() + ' playing', on: name(m) });
      return out;
    },
  };
})();`;

/** After the film has been drawn at a few instants: what was read, and what runs by itself. → { reads, running, pure } */
export async function pure(page, film, { count = 6 } = {}) {
  for (let i = 0; i < count; i++) await page.eval(`throughline.seek(${film.duration * (i + 0.53) / count})`);
  const { reads, running } = await page.eval('window.__tlPure ? { reads: __tlPure.reads(), running: __tlPure.running() } : null') || { reads: null, running: [] };
  if (!reads) return { reads: [], running: [], pure: null };      // the hook was not installed: nothing to say
  return { reads, running, pure: reads.length === 0 && running.length === 0 };
}

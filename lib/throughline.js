/*!
 * throughline 0.5 — the engine of Vibing Video: one thread, one camera, no cuts.
 *
 * A film is a pure function of time. It is a row of acts (effects that share one contract),
 * and a single shape, the thread, that every act holds for a while and then hands to the next.
 * The next act grows out of the thread; the camera rides on it. Nothing is ever swapped.
 *
 * An act may be drawn on a 2-D canvas, built from HTML and CSS, or rendered with WebGL. Each one gets its own
 * plate on the stage; the film moves the plates with one camera and draws the thread above them all.
 *
 * MIT License.
 */
(function (root) {
  'use strict';

  // ───────────────────────────────────────────────────────────── numbers

  const VERSION = '0.6.1', TAU = Math.PI * 2;
  const clamp = (v, lo = 0, hi = 1) => (v < lo ? lo : v > hi ? hi : v);
  const mix = (a, b, k) => a + (b - a) * k;
  /** How far v is through [a, b], 0…1. */
  const span = (a, b, v) => (a === b ? (v < a ? 0 : 1) : clamp((v - a) / (b - a)));
  const mixLog = (a, b, k) => Math.exp(mix(Math.log(a), Math.log(b), k));
  const mixAngle = (a, b, k) => {
    let d = (b - a) % TAU;
    if (d > Math.PI) d -= TAU; else if (d < -Math.PI) d += TAU;
    return a + d * k;
  };
  const rad = deg => deg * Math.PI / 180;

  const ease = {
    linear: k => k,
    in2: k => k * k,
    out2: k => 1 - (1 - k) * (1 - k),
    io2: k => (k < 0.5 ? 2 * k * k : 1 - 2 * (1 - k) * (1 - k)),
    in3: k => k * k * k,
    out3: k => 1 - (1 - k) ** 3,
    io3: k => (k < 0.5 ? 4 * k * k * k : 1 - 4 * (1 - k) ** 3),
    out5: k => 1 - (1 - k) ** 5,
    io5: k => (k < 0.5 ? 16 * k ** 5 : 1 - 16 * (1 - k) ** 5),
    outExpo: k => (k >= 1 ? 1 : 1 - 2 ** (-10 * k)),
    ioSine: k => 0.5 - 0.5 * Math.cos(Math.PI * k),
    outBack: (k, s = 1.4) => 1 + (s + 1) * (k - 1) ** 3 + s * (k - 1) ** 2,
  };

  /** CSS-style cubic Bézier timing function. */
  function bezier(x1, y1, x2, y2) {
    const cx = 3 * x1, bx = 3 * (x2 - x1) - cx, ax = 1 - cx - bx;
    const cy = 3 * y1, by = 3 * (y2 - y1) - cy, ay = 1 - cy - by;
    const X = s => ((ax * s + bx) * s + cx) * s, Y = s => ((ay * s + by) * s + cy) * s;
    return k => {
      if (k <= 0) return 0;
      if (k >= 1) return 1;
      let lo = 0, hi = 1, s = k;
      for (let i = 0; i < 40; i++) {
        const e = X(s) - k;
        if (Math.abs(e) < 1e-7) break;
        if (e > 0) hi = s; else lo = s;
        s = (lo + hi) / 2;
      }
      return Y(s);
    };
  }

  /** A damped spring released at 0 and settling on 1, in closed form. hz: natural frequency; damp: 1 = no overshoot. */
  function spring(t, { hz = 3, damp = 0.6 } = {}) {
    if (t <= 0) return 0;
    const w = TAU * hz;
    if (damp < 1) {
      const wd = w * Math.sqrt(1 - damp * damp);
      return 1 - Math.exp(-damp * w * t) * (Math.cos(wd * t) + (damp * w / wd) * Math.sin(wd * t));
    }
    if (damp === 1) return 1 - Math.exp(-w * t) * (1 + w * t);
    const s = Math.sqrt(damp * damp - 1), r1 = -w * (damp - s), r2 = -w * (damp + s);
    return 1 - (r2 * Math.exp(r1 * t) - r1 * Math.exp(r2 * t)) / (r2 - r1);
  }

  /** A ring-down after a hit at t = 0: starts at 0, swings, dies. */
  const pulse = (t, { hz = 4, decay = 8 } = {}) => (t <= 0 ? 0 : Math.exp(-decay * t) * Math.sin(TAU * hz * t));

  /** Seeded random numbers (mulberry32). Never use Math.random() on the render path. */
  function rng(seed = 1) {
    let a = seed >>> 0;
    return () => {
      a = (a + 0x6D2B79F5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  // ───────────────────────────────────────────────────────────── colour (#rrggbb only)

  const hex = h => { const n = parseInt(h.slice(1), 16); return [n >> 16 & 255, n >> 8 & 255, n & 255]; };
  const toLinear = c => { c /= 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
  const toByte = v => Math.round(255 * (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055));
  /** Mix two colours in linear light. */
  function mixColor(a, b, k) {
    if (a === b || k <= 0) return a;
    if (k >= 1) return b;
    const p = hex(a), q = hex(b);
    return '#' + [0, 1, 2].map(i => toByte(mix(toLinear(p[i]), toLinear(q[i]), k)).toString(16).padStart(2, '0')).join('');
  }
  const rgba = (h, a) => { const [r, g, b] = hex(h); return `rgba(${r},${g},${b},${a})`; };

  // ───────────────────────────────────────────────────────────── 2-D transforms [a b c d e f], as in canvas

  const M = {
    of(tx, ty, s, rot) { const c = Math.cos(rot) * s, n = Math.sin(rot) * s; return [c, n, -n, c, tx, ty]; },
    mul(p, q) {   // apply q, then p
      return [
        p[0] * q[0] + p[2] * q[1], p[1] * q[0] + p[3] * q[1],
        p[0] * q[2] + p[2] * q[3], p[1] * q[2] + p[3] * q[3],
        p[0] * q[4] + p[2] * q[5] + p[4], p[1] * q[4] + p[3] * q[5] + p[5],
      ];
    },
    inv(m) {
      const d = m[0] * m[3] - m[1] * m[2];
      return [m[3] / d, -m[1] / d, -m[2] / d, m[0] / d, (m[2] * m[5] - m[3] * m[4]) / d, (m[1] * m[4] - m[0] * m[5]) / d];
    },
    pt(m, x, y) { return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]]; },
  };

  // ───────────────────────────────────────────────────────────── 3-D: 4 × 4 matrices, column by column, as WebGL takes them

  const M4 = {
    mul(a, b) {   // apply b, then a
      const o = new Array(16);
      for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++)
        o[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
      return o;
    },
    /** Perspective projection; fovy in radians. */
    persp(fovy, aspect, near, far) {
      const f = 1 / Math.tan(fovy / 2), o = new Array(16).fill(0);
      o[0] = f / aspect; o[5] = f; o[10] = (far + near) / (near - far); o[11] = -1; o[14] = 2 * far * near / (near - far);
      return o;
    },
    /** A camera at `eye` looking at `at`. */
    look(eye, at, up = [0, 1, 0]) {
      let zx = eye[0] - at[0], zy = eye[1] - at[1], zz = eye[2] - at[2], l = Math.hypot(zx, zy, zz);
      zx /= l; zy /= l; zz /= l;
      let xx = up[1] * zz - up[2] * zy, xy = up[2] * zx - up[0] * zz, xz = up[0] * zy - up[1] * zx;
      l = Math.hypot(xx, xy, xz); xx /= l; xy /= l; xz /= l;
      const yx = zy * xz - zz * xy, yy = zz * xx - zx * xz, yz = zx * xy - zy * xx;
      return [xx, yx, zx, 0, xy, yy, zy, 0, xz, yz, zz, 0,
        -(xx * eye[0] + xy * eye[1] + xz * eye[2]), -(yx * eye[0] + yy * eye[1] + yz * eye[2]), -(zx * eye[0] + zy * eye[1] + zz * eye[2]), 1];
    },
    pt(m, x, y, z) {
      return [m[0] * x + m[4] * y + m[8] * z + m[12], m[1] * x + m[5] * y + m[9] * z + m[13], m[2] * x + m[6] * y + m[10] * z + m[14], m[3] * x + m[7] * y + m[11] * z + m[15]];
    },
    /** A point of the scene → where the act's own projection puts it in its box (px), and how deep (≤ 0: behind the camera). */
    toBox(m, p, box) {
      const c = M4.pt(m, p[0], p[1], p[2]);
      return { x: (c[0] / c[3] + 1) / 2 * box[0], y: (1 - c[1] / c[3]) / 2 * box[1], depth: c[3] };
    },
  };

  /**
   * The film's camera as one more matrix for a 3-D act: gl_Position = lens · projection · view · model.
   * `m` puts the act's box on the screen (2-D, px). The act projects its scene onto its box as if nothing else
   * existed; the lens then carries that picture to wherever the box is on screen right now — moved, scaled, rolled.
   * So a 3-D act is rendered at the screen's own resolution at every zoom, and its scene runs on past the box.
   */
  function lensOf(m, box, W, H) {
    const bw = box[0], bh = box[1];
    return [m[0] * bw / W, -m[1] * bw / H, 0, 0, -m[2] * bh / W, m[3] * bh / H, 0, 0, 0, 0, 1, 0,
      (m[0] * bw + m[2] * bh + 2 * m[4]) / W - 1, 1 - (m[1] * bw + m[3] * bh + 2 * m[5]) / H, 0, 1];
  }

  /** Compile and link a WebGL program, or throw what the compiler said. */
  function program(gl, vertex, fragment) {
    const p = gl.createProgram();
    for (const [type, src] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]]) {
      const sh = gl.createShader(type);
      gl.shaderSource(sh, src.trim()); gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw new Error('throughline: shader — ' + gl.getShaderInfoLog(sh));
      gl.attachShader(p, sh);
    }
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error('throughline: program — ' + gl.getProgramInfoLog(p));
    return p;
  }

  // ───────────────────────────────────────────────────────────── acts

  const registry = new Map(), styled = new Set(), KINDS = ['2d', 'dom', 'gl'];

  /**
   * Register an act. An act is one effect, written once, usable in any film:
   *
   *   kind     what it is made of: '2d' (default) a canvas · 'dom' HTML and CSS · 'gl' WebGL 2
   *   box      [w, h] of its own drawing space (default 1600 × 900)
   *   bg       its ground colour; the ground runs on past the box in every direction
   *   setup    (props, kit, info) → state                once; build, measure, precompute, seed
   *   draw     (target, state, u, env)                   show the act at local time u, in its own coordinates
   *   thread   (state, u) → {x, y, w, h, r, rot?, color?}   where the thread is while this act holds it (x, y: its centre)
   *   focus    (state, u) → {x, y, w, h}                 what the camera should frame (default: the box)
   *   motion   (state, u0, u1) → px                      optional: the farthest anything inside moves between two instants
   *   cues     (state) → [{u, kind, strength?}]          optional: the instants at which something lands, strikes or is typed
   *                                                       (for whoever puts sound to the film; see tools/cues.mjs)
   *
   * And what it says about itself, for the catalogue (tools/acts.mjs) and for whoever writes a film with it:
   *   about    one line: what the act shows and what its thread is
   *   props    { name: { default, note } }               everything a film may set; a prop that is not listed is refused
   *   steps    (state, u) → [{x, y, w, h}]              optional: the parts of the box where things are switched at once on
   *            purpose — digits ticking over, letters appearing. The checker fails a film for anything else that pops.
   *            (`steps: true` says it of the whole act, and gives up the check for it.)
   *
   * What `draw` is handed depends on the kind:
   *   '2d'   a CanvasRenderingContext2D already in the act's coordinates. env adds lattice(), shadow(), noShadow().
   *   'dom'  the act's own element (box-sized; the film moves it with a CSS transform). Build its children in setup
   *          (info.el, info.measure(node, u?) → {x, y, w, h}), then set them to time u in draw. CSS animations and Web
   *          Animations inside the element are paused and moved to u for you, so `draw` may be left out. `css` on the
   *          act is added to the page once; prefix its selectors with .tl-<name>. `thread` may return a node instead
   *          of numbers: the film then measures where that node is at every instant.
   *   'gl'   a WebGL2RenderingContext on a canvas the size of the screen (info.gl, info.canvas in setup). Project
   *          the scene onto the box, then multiply by env.lens: gl_Position = lens · projection · view · model.
   * 'dom' and 'gl' acts may ask for the world's dot grid under them with `lattice: {color, alpha}`.
   *
   * draw / thread / focus must be pure functions of u. u runs below 0 while the act is still arriving
   * and past dur while it is leaving: hold the first and last pose there.
   */
  function act(name, def) { def.name = name; registry.set(name, def); return def; }
  // ───────────────────────────────────────────────────────────── what is said

  const CJK = /[\u2e80-\u9fff\uac00-\ud7af\uf900-\ufaff\uff00-\uffef]/;
  /** Words → a line: a space between two words, none next to a Chinese, Japanese or Korean character. */
  const joinWords = words => words.reduce((s, w) => (s && !CJK.test(s.slice(-1)) && !CJK.test(w[0]) ? `${s} ${w}` : s + w), '');
  /** A line → its words, for setting it: words split at spaces, and every Chinese, Japanese or Korean character a word. */
  const splitWords = text => {
    const out = [];
    for (const w of String(text).split(/\s+/).filter(Boolean)) {
      if (!CJK.test(w)) { out.push(w); continue; }
      let run = '';
      for (const ch of w) {
        // a character starts a word; punctuation and letters from other scripts hold on to the one before
        if (CJK.test(ch) && !/[\u3000-\u303f\uff01-\uff0f\uff1a-\uff20]/.test(ch)) { if (run) out.push(run); run = ch; } else run += ch;
      }
      if (run) out.push(run);
    }
    return out;
  };

  /**
   * Captions from SRT or WebVTT text, or from a list of lines (segments from a speech-to-text tool work as they are:
   * start/end or t0/t1, text, and words with start/end or t0/t1).
   *   → [{ t0, t1, text, words: [{ w, t0, t1 }] or null }], in order
   * In WebVTT a timestamp inside a line (<00:00:01.200>) is the time the words after it are said: word timing.
   */
  function subs(input) {
    if (!input) return [];
    if (input.track) input = input.track;
    const stamp = v => String(v).trim().replace(',', '.').split(':').map(Number).reduce((a, x) => a * 60 + x, 0);
    let out = [];
    if (Array.isArray(input)) {
      out = input.map(c => {
        const words = Array.isArray(c.words) && c.words.length
          ? c.words.map(w => ({ w: String(w.w ?? w.word ?? w.text ?? '').trim(), t0: +(w.t0 ?? w.start), t1: +(w.t1 ?? w.end) })).filter(w => w.w) : null;
        return { t0: +(c.t0 ?? c.start), t1: +(c.t1 ?? c.end), text: String(c.text ?? '').trim() || (words ? joinWords(words.map(w => w.w)) : ''), words };
      });
    } else {
      for (const block of String(input).replace(/\r/g, '').split(/\n\s*\n/)) {
        const rows = block.split('\n'), i = rows.findIndex(l => l.includes('-->'));
        if (i < 0) continue;
        const [a, b] = rows[i].split('-->'), t0 = stamp(a), t1 = stamp(b.trim().split(/\s+/)[0]), raw = rows.slice(i + 1).join('\n');
        let words = null;
        if (/<\d[\d:.,]*>/.test(raw)) {
          words = [];
          let when = t0;
          for (const part of raw.split(/(<\d[\d:.,]*>)/)) {
            const m = /^<(\d[\d:.,]*)>$/.exec(part);
            if (m) { when = stamp(m[1]); continue; }
            for (const w of splitWords(part.replace(/<[^>]*>/g, ''))) words.push({ w, t0: when, t1: t1 });
          }
          words.forEach((w, k) => { if (k + 1 < words.length) w.t1 = Math.max(w.t0, words[k + 1].t0); });
        }
        const text = raw.replace(/<[^>]*>/g, '').replace(/\s*\n\s*/g, ' ').trim();
        if (text) out.push({ t0, t1, text, words });
      }
    }
    out = out.filter(c => c.text && c.t1 > c.t0).sort((p, q) => p.t0 - q.t0);
    for (const c of out) if (!(c.t0 >= 0)) throw new Error(`throughline: a caption has no start time: "${c.text}"`);
    return out;
  }

  /**
   * A warp: shown time → film time, as straight pieces between anchors [[shown, film], …]. Before the first anchor the
   * film runs from 0 to it; after the last it runs at its own speed to its end. Shown times must rise; film times may
   * stand still (the picture holds) but never go back. → { F: shown → film, O: film → shown, end: shown duration }
   */
  function warper(pairs, end) {
    if (!pairs || !pairs.length) return { F: t => t, O: t => t, end, pairs: null };
    const p = pairs.map(q => [+q[0], +q[1]]);
    if (p[0][0] > 0) p.unshift([0, Math.min(0, p[0][1])]);
    for (let i = 1; i < p.length; i++) {
      if (!(p[i][0] > p[i - 1][0]) || !(p[i][1] >= p[i - 1][1])) throw new Error(`throughline: the warp must run forward: [${p[i - 1]}] is followed by [${p[i]}]`);
    }
    const last = p[p.length - 1];
    if (last[1] < end) p.push([last[0] + end - last[1], end]);
    const piece = (xs, ys, v) => {
      if (v <= xs[0]) return ys[0];
      for (let i = 1; i < xs.length; i++) if (v <= xs[i]) return xs[i] === xs[i - 1] ? ys[i - 1] : ys[i - 1] + (ys[i] - ys[i - 1]) * (v - xs[i - 1]) / (xs[i] - xs[i - 1]);
      return ys[ys.length - 1];
    };
    const S = p.map(q => q[0]), Fm = p.map(q => q[1]);
    return { F: t => clamp(piece(S, Fm, t), 0, end), O: t => piece(Fm, S, t), end: piece(Fm, S, end), pairs: p };
  }

  /**
   * A row of a table of band energies made by tools/music.mjs --features, at film time t (between two frames, the
   * mixture of both): → { bands: [low … high], total, flatness }, each 0…1. An act that moves to the music reads it
   * here, so that it stays a function of time. Outside the song, everything is 0.
   */
  function feature(table, t) {
    const n = table.columns.length - 2, rows = table.frames, x = t * table.fps - 0.5, i = Math.floor(x), k = x - i;
    const row = j => rows[clamp(j, 0, rows.length - 1)];
    const v = x < -0.5 || x > rows.length - 0.5 ? new Array(n + 2).fill(0) : row(i).map((a, c) => a + (row(i + 1)[c] - a) * clamp(k, 0, 1));
    return { bands: v.slice(0, n), total: v[n], flatness: v[n + 1] };
  }

  /** Every registered act, as the catalogue shows it. */
  const catalogue = () => [...registry.values()].map(d => ({
    name: d.name, kind: d.kind || '2d', box: d.box || [1600, 900], dur: d.dur ?? 3, bg: d.bg || '#000',
    about: d.about || '', props: d.props || {}, steps: !!d.steps, cues: !!d.cues,
  }));

  /** Setup-time helpers handed to every act. */
  function makeKit() {
    const c = document.createElement('canvas');
    c.width = c.height = 8;
    const x = c.getContext('2d', { willReadFrequently: true });
    return {
      rng,
      /** text → width in px, for a CSS font string. */
      measurer(font) { return text => { x.font = font; return x.measureText(text).width; }; },
      /**
       * Where the ink of one glyph is: its separate blobs from top to bottom, as boxes relative to the
       * pen position on the baseline. The dot of an "i" is blobs[0].
       */
      inkBlobs(char, font, size) {
        const n = Math.ceil(size * 2);
        c.width = c.height = n;
        x.font = font; x.textBaseline = 'alphabetic'; x.fillStyle = '#000';
        const ox = Math.round(size * 0.5), oy = Math.round(size * 1.5);
        x.clearRect(0, 0, n, n); x.fillText(char, ox, oy);
        const px = x.getImageData(0, 0, n, n).data, blobs = [];
        let cur = null;
        for (let row = 0; row < n; row++) {
          let l = -1, r = -1;
          for (let col = 0; col < n; col++) if (px[(row * n + col) * 4 + 3] > 96) { if (l < 0) l = col; r = col; }
          if (l >= 0) {
            if (!cur) blobs.push(cur = { top: row - oy, bottom: row + 1 - oy, left: l - ox, right: r + 1 - ox });
            else { cur.bottom = row + 1 - oy; cur.left = Math.min(cur.left, l - ox); cur.right = Math.max(cur.right, r + 1 - ox); }
          } else cur = null;
        }
        c.width = c.height = 8;
        return blobs;
      },
    };
  }

  // ───────────────────────────────────────────────────────────── the film

  const HANDOFF = { via: 'iris', dur: 1, scale: 1, turn: 0, travel: [0, 0], toward: 0, arc: 0, flood: 0, ease: ease.io3, camEase: ease.io3, bloom: [0.06, 0.94], bloomEase: ease.io2 };
  const VIAS = ['iris', 'frame', 'pan', 'curtain', 'trace', 'pass', 'flip'];
  const TRAIL = 32;                                 // the points a trace keeps of the thread's flight
  const SHUT = { state: 0 }, WIDE = { state: 2 };   // an act that has not begun to open, and one that fills the frame

  /**
   * Compile a film.
   *
   *   { width, height, fps, bg, thread: {color, glow}, lead, tail,
   *     acts: [ { use: 'name', dur, props, bg?, fit?,
   *               handoff: { via, dur, scale, turn, travel, toward, arc, flood, ease, camEase, bloom, bloomEase } }, … ],
   *     tempo: { bpm, meter }, sound, captions, dub, warp, covered }
   *
   * `sound` is the film's score, plain data for tools/mix.mjs: which sounds sit on which cues, and a music track.
   * The film does not play it; it only publishes it, so the mix follows the cues wherever the film moves them.
   * `tempo` lets acts be measured in music: an act may say `bars: 2` or `beats: 6` instead of `dur`, and a handoff
   * `beats: 2`. The film then starts on a bar line (plus `lead`), so every handoff begins and lands on a beat; let the
   * music's first bar line fall at that instant (tools/music.mjs finds it; `from` in the score's music).
   *
   * `captions` is what is said and when: SRT or WebVTT text, a list (TL.subs), or { track, show, size, color, back,
   * bottom, width, rows, mark, fade }. The core sets the line being said along the bottom of the frame, above every act,
   * and underlines the word being said when the track has word timing (`mark`, the thread's colour unless given).
   * `show: false` leaves them to the platform; the band they would take is still kept clear (see `covered`).
   * An act may end `through: n` instead of lasting `dur`: it ends as caption n does, so its handoff starts there.
   * `dub` plays the same film to another voice: another track with as many lines, whose captions are shown instead, and
   * the film is warped so that each of its lines falls where the dub's line is said. `warp` is the same done by hand:
   * [[shown, film], …], straight pieces between anchors. Everything the film tells the tools is in shown time.
   * `covered`: parts of the frame something else will lie over (a platform's buttons), [{ name, box: [x0, y0, x1, y1] }]
   * in parts of the frame; tools/read.mjs flags text that would be under them, and under the captions while they show.
   *
   * `handoff` on act n describes how the thread passes from act n−1 into act n:
   *   via     how the new act comes into the picture:
   *             'iris'   it opens in a circle around the thread (the default)
   *             'frame'  the thread's own outline grows until it is the frame: a caret becomes a window
   *             'pan'    it lies beside the old act in the world, behind a straight seam; the thread flies across
   *                      and the camera goes with it. Nothing opens: the seam was always there, out of frame.
   *             'curtain' the thread stretches into a bar right across the frame, and the bar parts: the new act
   *                      is between its two halves, in the same place as the old one
   *             'trace'  the thread flies and leaves its path behind as a line fixed in the world; the line
   *                      widens until it is the frame, so the new act grows out of what the thread drew
   *             'pass'   the thread comes at the lens until it is all there is to see, and goes on into the new
   *                      act, which took the old one's place behind it. The camera never stops.
   *             'flip'   the old act turns away about an axis through the thread like a card, edge on at the
   *                      half-way point, and the new act is its other side
   *   dur     seconds of overlap
   *   scale   how big the new act is in the world relative to the old one (< 1: the camera dives in; > 1: it pulls out)
   *   turn    degrees the new act is rotated against the old one (the camera rolls to level it)
   *   travel  [dx, dy] the thread flies before it lands, in the old act's units (0, 0: the new act grows where the thread already is)
   *   toward  'pan': the direction of the flight in degrees (0 right, 90 down, 180 left, −90 up), seen from the old
   *           act. The film then works out how far the flight has to be for the seam to start and end out of frame.
   *           'curtain': the direction the curtain parts in, on screen (0: the bar stands upright and parts sideways).
   *           Left out, the bar runs along the thread's own long side. 'flip': the direction the card turns in, on
   *           screen (0: about an upright axis, like a door; 90: about a level one, like a flap).
   *   arc     sideways bow of that flight, as a share of its length
   *   flood   'iris' only, 0…1: the thread's colour runs ahead of the opening and fills the frame before the new act
   *           shows through it (1: the whole frame is the thread's colour for a moment)
   *   bloom   the part of the handoff during which the new act opens out of the thread (not 'pan' or 'pass').
   *           A trace opens late, [0.34, 1], and slowly at first, so that there is a line before there is an opening.
   */
  function film(spec) {
    const W = spec.width || 1920, H = spec.height || 1080, fps = spec.fps || 30;
    const query = new URLSearchParams(root.location ? root.location.search : '');
    // The control: the same acts as a slideshow, every handoff collapsed into a swap. The checker must reject it.
    const slides = (spec.mode || query.get('mode')) === 'slides';
    const TH = Object.assign({ color: '#ff5b2e', glow: 0.55, min: 2.5 }, spec.thread);
    // with a tempo, an act may last `bars` or `beats` and a handoff `beats`: then every handoff begins and lands on the beat
    const tempo = spec.tempo ? Object.assign({ meter: 4 }, spec.tempo) : null, beat = tempo ? 60 / tempo.bpm : 0;
    const inBeats = o => {
      if (!o || (o.bars === undefined && o.beats === undefined)) return undefined;
      if (!tempo) throw new Error('throughline: `bars` and `beats` need a tempo: TL.film({ tempo: { bpm }, … })');
      return (o.bars || 0) * tempo.meter * beat + (o.beats || 0) * beat;
    };
    // what is said, in film time (the film is cut to it), and what is shown, in shown time (the dub's, when there is one)
    const CAP = Object.assign({ size: 0.046, font: '600 {px}px system-ui, -apple-system, "Segoe UI", "Hiragino Sans", "PingFang SC", sans-serif',
      color: '#ffffff', back: 'rgba(0,0,0,0.62)', bottom: 0.075, width: 0.8, rows: 2, show: true, mark: null, fade: 0.12 },
    spec.captions && !Array.isArray(spec.captions) && typeof spec.captions === 'object' ? spec.captions : null);
    const said = subs(spec.captions), dubbed = spec.dub ? subs(spec.dub) : null;
    if (dubbed && dubbed.length !== said.length) throw new Error(`throughline: the dub has ${dubbed.length} lines and the film's captions ${said.length}; a dub needs one line for each`);
    // each act's length, known before any is set up: given, in bars or beats, or up to the end of a caption
    const lengths = [];
    {
      let T = spec.lead || 0;
      spec.acts.forEach((o, i) => {
        if (i > 0) T += inBeats(o.handoff) ?? (o.handoff && o.handoff.dur) ?? HANDOFF.dur;
        const def = typeof o.use === 'string' ? registry.get(o.use) : o.use;
        let d;
        if (o.through !== undefined) {
          const c = said[o.through - 1];
          if (!c) throw new Error(`throughline: act ${i} ends through caption ${o.through}, and there are ${said.length} captions`);
          d = c.t1 - T;
          if (!(d > 0)) throw new Error(`throughline: act ${i} starts at ${T.toFixed(2)} s, after caption ${o.through} has ended (${c.t1.toFixed(2)} s)`);
        } else d = inBeats(o) ?? o.dur ?? (def && def.dur) ?? 3;
        lengths.push(d); T += d;
      });
    }
    const kit = makeKit(), n4 = v => +v.toFixed(4);
    const dpr = spec.dpr || root.devicePixelRatio || 1, PW = Math.round(W * dpr), PH = Math.round(H * dpr);

    // The stage: one plate per act, stacked in film order, and one canvas above them for the thread.
    // It waits in the page, unseen, so that acts made of HTML can be laid out and measured before the film is mounted.
    const node = (tag, css, parent) => { const e = document.createElement(tag); e.style.cssText = css; if (parent) parent.appendChild(e); return e; };
    const FULL = `position:absolute;left:0;top:0;width:${W}px;height:${H}px;`;
    const stage = node('div', `${FULL}overflow:hidden;visibility:hidden;transform-origin:0 0;background:${spec.bg || '#000'}`, document.body || document.documentElement);
    stage.className = 'tl-stage';
    // 2-D sheets are as big as the screen, so they are lent to whichever acts are showing and taken back afterwards
    const spare = [];
    const borrow = () => { const c = spare.pop() || document.createElement('canvas'); if (c.width !== PW || c.height !== PH) { c.width = PW; c.height = PH; } c.style.cssText = FULL; return c; };

    /** Take the clock away from an HTML act's animations: stop them all; from now on the film sets their time. */
    const hold = a => {
      a.anims = a.el.getAnimations({ subtree: true });
      for (const x of a.anims) x.pause();
    };
    /**
     * Take an HTML act out of the page and put it straight back, so the browser draws it from nothing.
     * A browser keeps the pictures it has already made of animated layers and reuses them at nearly the same size,
     * which makes a frame depend a little on the frames shown before it. A film has to be a function of time alone.
     * (The browser also starts CSS animations afresh when an element comes back, so they are held again.)
     */
    const renew = a => { const next = a.el.nextSibling; a.el.remove(); a.plate.insertBefore(a.el, next); hold(a); };

    // WebGL acts. A browser keeps 16 WebGL contexts alive on a page and drops the oldest beyond that without a word
    // (measured in Chrome: of 24 made, the first 8 were lost). So only a few are kept. The act that has been off stage
    // longest gives its context back and is set up again when it is next on show: setup is pure, so it comes back
    // the same. What an act says of itself (thread, focus, cues, motion) needs no context and goes on working.
    const KEEP = Math.max(1, +(spec.keep || query.get('keep')) || 6), glLive = [];
    const glDrop = a => {
      for (const fn of a.releases) fn();
      const lose = a.gl.getExtension('WEBGL_lose_context');
      if (lose) lose.loseContext();
      a.canvas.remove(); a.gl = a.canvas = null;
      glLive.splice(glLive.indexOf(a), 1);
    };
    const glMake = (a, info) => {
      for (let old; glLive.length >= KEEP && (old = glLive.find(x => !x.on));) glDrop(old);       // never one that is on show
      a.canvas = node('canvas', FULL, a.plate);
      a.canvas.width = PW; a.canvas.height = PH;
      a.gl = a.canvas.getContext('webgl2', Object.assign({ antialias: true, alpha: true, premultipliedAlpha: true, preserveDrawingBuffer: true }, a.def.context));
      if (!a.gl) throw new Error(`throughline: act "${a.name}" needs WebGL 2 and this browser has none (a headless Chrome has to be started with --enable-unsafe-swiftshader; the tools do that)`);
      a.releases = [];
      info.gl = a.gl; info.canvas = a.canvas; info.pixels = [PW, PH];
      info.release = fn => a.releases.push(fn);      // for whatever must be let go before the context is: a renderer, say
      glLive.push(a);
    };
    /** A WebGL act back on show after its context was given up: a new context, and setup again. */
    const revive = a => { const info = { dur: a.dur, box: a.box, kind: a.kind }; glMake(a, info); a.state = a.def.setup ? a.def.setup(Object.assign({}, a.props), kit, info) : {}; };

    const acts = spec.acts.map((o, i) => {
      const def = typeof o.use === 'string' ? registry.get(o.use) : o.use;
      if (!def) throw new Error(`throughline: there is no act called "${o.use}"`);
      const kind = def.kind || '2d', box = def.box || [1600, 900], dur = lengths[i], bg = o.bg || def.bg || '#000';
      if (!KINDS.includes(kind)) throw new Error(`throughline: act "${def.name}" has kind "${kind}"; it must be one of ${KINDS.join(', ')}`);
      if (!def.thread) throw new Error(`throughline: act "${def.name}" has no thread()`);
      const a = { i, def, kind, name: def.name || `act ${i}`, box, dur, bg, fit: o.fit ?? def.fit ?? 0.9, opts: o, on: false, clip: '' };
      a.plate = node('div', `${FULL}overflow:hidden;visibility:hidden;z-index:${i};background:${bg}`, stage);
      const info = { dur, box, kind };
      if (kind === 'dom') {
        if (def.css && !styled.has(def)) { styled.add(def); const st = document.createElement('style'); st.textContent = def.css; (document.head || document.documentElement).appendChild(st); }
        a.el = node('div', `position:absolute;left:0;top:0;width:${box[0]}px;height:${box[1]}px;transform-origin:0 0`, a.plate);
        a.el.className = `tl-act tl-${a.name}`;
        info.el = a.el;
        // measure(node) → its box as it stands; measure(node, u) → its box with the act's CSS animations moved to u first
        info.measure = (n, u) => {
          if (u !== undefined) for (const x of a.el.getAnimations({ subtree: true })) { x.pause(); x.currentTime = u * 1000; }
          const L = a.el.getBoundingClientRect(), r = n.getBoundingClientRect();
          return { x: r.left - L.left, y: r.top - L.top, w: r.width, h: r.height };
        };
      } else if (kind === 'gl') {
        glMake(a, info);
      }
      const props = {};
      if (def.props) {
        for (const k of Object.keys(o.props || {})) if (!(k in def.props)) throw new Error(`throughline: act "${a.name}" has no prop "${k}" (it takes: ${Object.keys(def.props).join(', ') || 'none'})`);
        for (const k of Object.keys(def.props)) if (def.props[k] && def.props[k].default !== undefined) props[k] = def.props[k].default;
      }
      a.props = Object.assign(props, o.props);
      a.state = def.setup ? def.setup(Object.assign({}, a.props), kit, info) : {};
      if (kind === 'dom') { a.anims = []; a.sensed = new Map(); hold(a); }
      a.lattice = kind === '2d' ? null : (o.lattice ?? def.lattice ?? null);
      return a;
    });
    const last = acts.length - 1;
    const over = node('canvas', `${FULL}z-index:${acts.length};pointer-events:none`, stage);
    over.width = PW; over.height = PH;
    const octx = over.getContext('2d');
    const sheet = said.length && CAP.show ? node('canvas', `${FULL}z-index:${acts.length + 1};pointer-events:none`, stage) : null;
    if (sheet) { sheet.width = PW; sheet.height = PH; sheet.className = 'tl-captions'; }

    // timeline: act · handoff · act · handoff · act
    const hands = [];
    let T = spec.lead || 0;
    for (const a of acts) {
      if (a.i > 0) {
        const given = a.opts.handoff || {};
        const h = Object.assign({}, HANDOFF, given.via === 'trace' ? { bloom: [0.34, 1], bloomEase: ease.in3 } : null, given);
        h.dur = inBeats(given) ?? h.dur;
        h.aimed = given.toward !== undefined;
        if (!VIAS.includes(h.via)) throw new Error(`throughline: the handoff into "${a.name}" goes via "${h.via}"; it must be one of ${VIAS.join(', ')}`);
        hands.push(Object.assign(h, { i: a.i - 1, from: acts[a.i - 1], to: a, t0: T, t1: T + h.dur }));
        T += h.dur;
      }
      a.t0 = T; a.t1 = T + a.dur; T = a.t1;
    }
    const duration = T + (spec.tail || 0);

    // shown time and film time: the same, unless the film is warped (by hand, or to a dub)
    const warp = warper(dubbed ? said.flatMap((c, i) => [[dubbed[i].t0, c.t0], [dubbed[i].t1, c.t1]]) : spec.warp, duration);
    // a dub brings its own times; a warp by hand carries the film's captions along with the picture
    const shownCaps = dubbed || (warp.pairs ? said.map(c => Object.assign({}, c, { t0: warp.O(c.t0), t1: warp.O(c.t1),
      words: c.words && c.words.map(w => ({ w: w.w, t0: warp.O(w.t0), t1: warp.O(w.t1) })) })) : said);

    // the captions: one line of text per row, centred, rows counted up from `bottom`, each on its own dark bar
    const capPx = Math.round(CAP.size * H), capFont = CAP.font.replace('{px}', capPx), capLH = Math.round(capPx * 1.34), capPad = Math.round(0.34 * capPx);
    const capBase = Math.round(H * (1 - CAP.bottom)), capMax = CAP.width * W;
    const band = [Math.round((W - capMax) / 2 - capPad), capBase - (CAP.rows - 1) * capLH - Math.round(0.8 * capLH), Math.round((W + capMax) / 2 + capPad), capBase + Math.round(0.2 * capLH)];
    const setCaption = (ctx, c) => {
      if (c.set) return c.set;
      const settled = !root.document || !document.fonts || document.fonts.status === 'loaded';      // not kept while fonts still load
      ctx.font = capFont;
      const words = c.words ? c.words.map(w => w.w) : splitWords(c.text), rows = [[]];
      words.forEach((w, k) => {
        const row = rows[rows.length - 1];
        if (row.length && ctx.measureText(joinWords([...row.map(j => words[j]), w])).width > capMax) rows.push([k]); else row.push(k);
      });
      const set = rows.map(r => {
        const text = joinWords(r.map(j => words[j])), at = r.map((j, m) => {
          const upto = ctx.measureText(joinWords(r.slice(0, m + 1).map(q => words[q]))).width;
          return { k: j, x0: upto - ctx.measureText(words[j]).width, x1: upto };
        });
        return { text, width: ctx.measureText(text).width, at };
      });
      if (settled) c.set = set;
      return set;
    };
    // what the captions cover: each line set by the core covers its own bars while it is up; captions left to the
    // platform (show: false) are of a size nobody here knows, so they keep the whole band
    const captionZones = () => {
      if (!said.length) return [];
      if (!sheet) return [{ name: 'captions', box: band.slice(), when: shownCaps.map(c => [c.t0, c.t1]) }];
      const ctx = sheet.getContext('2d');
      return shownCaps.map(c => {
        const rows = setCaption(ctx, c), w = Math.round(Math.max(...rows.map(r => r.width))), x = Math.round((W - w) / 2);
        return { name: 'captions', box: [x - capPad, capBase - (rows.length - 1) * capLH - Math.round(0.8 * capLH), x + w + capPad, capBase + Math.round(0.2 * capLH)], when: [[c.t0, c.t1]] };
      });
    };
    const captionAt = t => { const i = shownCaps.findIndex(c => t >= c.t0 && t < c.t1); return i < 0 ? null : { c: shownCaps[i], i }; };
    function drawCaptions(t) {
      const ctx = sheet.getContext('2d');
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, W, H);
      const on = captionAt(t);
      if (!on) return;
      const { c, i } = on, rows = setCaption(ctx, c), prev = shownCaps[i - 1], next = shownCaps[i + 1];
      // a line fades in from nothing and out to nothing; from one line straight into the next it is simply replaced
      let k = 1;
      if (CAP.fade > 0 && (!prev || c.t0 - prev.t1 > 0.05)) k = Math.min(k, (t - c.t0) / CAP.fade);
      if (CAP.fade > 0 && (!next || next.t0 - c.t1 > 0.05)) k = Math.min(k, (c.t1 - t) / CAP.fade);
      ctx.globalAlpha = clamp(k, 0, 1);
      ctx.font = capFont; ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
      const said = c.words ? c.words.reduce((last, w, j) => (t >= w.t0 ? j : last), -1) : -1;
      rows.forEach((r, j) => {
        const y = capBase - (rows.length - 1 - j) * capLH, x = Math.round((W - r.width) / 2);
        if (CAP.back) { ctx.fillStyle = CAP.back; ctx.beginPath(); ctx.roundRect(x - capPad, y - Math.round(0.8 * capLH), Math.round(r.width) + 2 * capPad, capLH, Math.round(0.16 * capPx)); ctx.fill(); }
        ctx.fillStyle = CAP.color;
        ctx.fillText(r.text, x, y);
        const w = r.at.find(q => q.k === said);
        if (w) { ctx.fillStyle = CAP.mark || TH.color; ctx.fillRect(x + w.x0, y + Math.round(0.17 * capPx), w.x1 - w.x0, Math.max(2, Math.round(0.07 * capPx))); }
      });
      ctx.globalAlpha = 1;
    }

    // ── acts made of HTML: put one at an instant, and ask the browser where one of its nodes is then

    let painting = false, painted = null, mending = false;

    function pose(a, u, env) {
      for (const x of a.anims) x.currentTime = u * 1000;
      if (a.def.draw) a.def.draw(a.el, a.state, u, env);
    }

    /**
     * A node as the thread: pose the act at u, take the node's box, give it back in the act's own units.
     * A pose is a pure function of u, so answers are remembered. Asking outside a paint leaves the page at the
     * wrong instant; it is put back before the caller gets control again.
     */
    function sense(a, n, u) {
      let e = a.sensed.get(u);
      if (e) return e;
      pose(a, u, { t: a.t0 + u, u, dur: a.dur, W, H, enter: 1, exit: 0, zoom: 1, px: 1, dpr, sensing: true });
      // measured flat: without the camera's transform on the act, and without the turn a flip may have left on its plate
      const keep = a.el.style.transform, tilt = a.plate.style.transform;
      a.el.style.transform = 'none';
      if (tilt) a.plate.style.transform = 'none';
      const L = a.el.getBoundingClientRect(), r = n.getBoundingClientRect(), k = L.width / a.box[0] || 1;
      a.el.style.transform = keep;
      if (tilt) a.plate.style.transform = tilt;
      // The node's own width, height and turn. The browser's rectangle is the upright box around the node, which is
      // bigger than the node once it is turned; its centre is still the node's centre.
      let m = new DOMMatrix();
      for (let x = n; x && x !== a.el; x = x.parentElement) { const tf = getComputedStyle(x).transform; if (tf && tf !== 'none') m = new DOMMatrix(tf).multiply(m); }
      const turned = Math.abs(m.b) > 1e-6 || Math.abs(m.c) > 1e-6, laid = n.offsetWidth > 0 && n.offsetHeight > 0;
      const w = turned && laid ? n.offsetWidth * Math.hypot(m.a, m.b) : r.width / k, h = turned && laid ? n.offsetHeight * Math.hypot(m.c, m.d) : r.height / k;
      const corner = getComputedStyle(n).borderTopLeftRadius;
      const round = corner.includes('%') ? parseFloat(corner) / 100 * Math.min(w, h) : parseFloat(corner) * w / (n.offsetWidth || w);
      e = { x: (r.left + r.width / 2 - L.left) / k, y: (r.top + r.height / 2 - L.top) / k, w, h, r: round || 0 };
      if (turned && laid) e.rot = Math.atan2(m.b, m.a);
      if (a.sensed.size > 4096) a.sensed.clear();
      a.sensed.set(u, e);
      if (!painting && !mending) { mending = true; queueMicrotask(() => { mending = false; if (painted) paint(painted.t, painted.hud); }); }
      return e;
    }

    /** The thread as the act describes it, in the act's own units. */
    const own = (a, u) => { const e = a.def.thread(a.state, u, a); return e && e.nodeType === 1 ? sense(a, e, u) : e; };

    /** The thread as act `a` holds it at local time u, in world units. */
    const held = (a, u) => {
      const e = own(a, u), p = M.pt(a.m, e.x, e.y), s = a.place.s, half = Math.min(e.w, e.h) / 2;
      return { x: p[0], y: p[1], w: e.w * s, h: e.h * s, round: clamp((e.r ?? half) / half), rot: (e.rot || 0) + a.place.rot, color: e.color || TH.color };
    };

    /** The camera that would frame act `a` on its own. */
    function frameOf(a, u) {
      const f = a.def.focus ? a.def.focus(a.state, u, a) : { x: 0, y: 0, w: a.box[0], h: a.box[1] };
      const c = M.pt(a.m, f.x + f.w / 2, f.y + f.h / 2);
      return { x: c[0], y: c[1], zoom: Math.min(W * a.fit / (f.w * a.place.s), H * a.fit / (f.h * a.place.s)), roll: a.place.rot };
    }
    const lens = c => { const m = M.of(0, 0, c.zoom, -c.roll); m[4] = W / 2 - (m[0] * c.x + m[2] * c.y); m[5] = H / 2 - (m[1] * c.x + m[3] * c.y); return m; };
    /** How far a camera's frame reaches from the point (px, py) in the direction (dx, dy), in world units. */
    const reach = (cam, px, py, dx, dy) => {
      const c = Math.cos(cam.roll), n = Math.sin(cam.roll);
      return (cam.x - px) * dx + (cam.y - py) * dy + (Math.abs(c * dx + n * dy) * W + Math.abs(c * dy - n * dx) * H) / 2 / cam.zoom;
    };

    // placement: every act is put in the world where the thread enters it
    for (const a of acts) {
      if (a.i === 0) {
        const p = a.opts.place || {};
        a.place = { x: p.x ?? -a.box[0] / 2, y: p.y ?? -a.box[1] / 2, s: p.s ?? 1, rot: rad(p.turn || 0) };
        a.m = M.of(a.place.x, a.place.y, a.place.s, a.place.rot);
        continue;
      }
      const h = hands[a.i - 1], p = h.from.place, out = held(h.from, h.from.dur);
      const s = p.s * h.scale, rot = p.rot + rad(h.turn);
      const e = own(a, 0), c = Math.cos(rot) * s, n = Math.sin(rot) * s;
      const put = (tx, ty) => { a.place = { x: tx - (c * e.x - n * e.y), y: ty - (n * e.x + c * e.y), s, rot }; a.m = M.of(a.place.x, a.place.y, s, rot); };
      const c0 = Math.cos(p.rot) * p.s, n0 = Math.sin(p.rot) * p.s;
      let tx = out.x + c0 * h.travel[0] - n0 * h.travel[1], ty = out.y + n0 * h.travel[0] + c0 * h.travel[1];
      h.along = out.w >= out.h ? 0 : Math.PI / 2;
      if (h.via === 'pan') {
        // The new act lies beside the old one, behind a seam across the thread's flight. The seam has to be out of
        // frame when the handoff starts and out of frame again when it ends, so the flight must be at least as long
        // as both framings reach toward each other.
        const given = Math.hypot(tx - out.x, ty - out.y), angle = given > 0 ? Math.atan2(ty - out.y, tx - out.x) : p.rot + rad(h.toward);
        const dx = Math.cos(angle), dy = Math.sin(angle);
        put(out.x, out.y);                                        // anywhere, to learn how the new act is framed around its thread
        const camA = frameOf(h.from, h.from.dur), camB = frameOf(a, 0), margin = 0.04 * W / Math.max(camA.zoom, camB.zoom);
        const rA = reach(camA, out.x, out.y, dx, dy) + margin, rB = reach(camB, out.x, out.y, -dx, -dy) + margin;
        if (given > 0 && given < rA + rB - 1e-6) throw new Error(`throughline: the pan into "${a.name}" is too short: its seam would be in frame when the handoff starts or ends. Leave "travel" out and give "toward" (the film then chooses the distance), or fly at least ${Math.ceil((rA + rB) / p.s)} of the old act's units`);
        const far = given > 0 ? given : rA + rB, at = rA + (far - rA - rB) / 2;
        h.seam = { x: out.x + dx * at, y: out.y + dy * at, nx: dx, ny: dy };
        tx = out.x + dx * far; ty = out.y + dy * far;
      }
      put(tx, ty);
    }

    function where(t) {
      for (const h of hands) if (t >= h.t0 && t < h.t1) return { hand: h, k: slides ? (t < (h.t0 + h.t1) / 2 ? 0 : 1) : span(h.t0, h.t1, t) };
      let cur = acts[0];
      for (const a of acts) if (t >= a.t0) cur = a;
      return { act: cur };
    }

    /** The thread at time t (world units). During a handoff it is a blend of both acts' holds, so it never jumps. */
    function thread(t, w = where(t)) {
      if (w.act) return held(w.act, t - w.act.t0);
      const h = w.hand, A = held(h.from, t - h.from.t0), B = held(h.to, t - h.to.t0), k = h.ease(w.k);
      let x = mix(A.x, B.x, k), y = mix(A.y, B.y, k);
      if (h.arc) { const bow = Math.sin(Math.PI * k) * h.arc; x -= (B.y - A.y) * bow; y += (B.x - A.x) * bow; }
      return { x, y, w: mixLog(A.w, B.w, k), h: mixLog(A.h, B.h, k), round: mix(A.round, B.round, k), rot: mixAngle(A.rot, B.rot, k), color: mixColor(A.color, B.color, k) };
    }

    /**
     * The camera at time t. Inside an act it frames the act. During a handoff it is anchored to the thread:
     * the thread's place on screen slides from where the old framing had it to where the new framing wants it,
     * while zoom and roll blend. Both ends are on screen, so the thread cannot leave the frame in between.
     */
    function camera(t, w = where(t), th = thread(t, w)) {
      if (w.act) return frameOf(w.act, t - w.act.t0);
      const h = w.hand, uA = t - h.from.t0, uB = t - h.to.t0;
      const cA = frameOf(h.from, uA), cB = frameOf(h.to, uB), pA = held(h.from, uA), pB = held(h.to, uB);
      const sA = M.pt(lens(cA), pA.x, pA.y), sB = M.pt(lens(cB), pB.x, pB.y), k = h.camEase(w.k);
      const zoom = mixLog(cA.zoom, cB.zoom, k), roll = mixAngle(cA.roll, cB.roll, k);
      const sx = mix(sA[0], sB[0], k) - W / 2, sy = mix(sA[1], sB[1], k) - H / 2, c = Math.cos(roll), n = Math.sin(roll);
      return { x: th.x - (c * sx - n * sy) / zoom, y: th.y - (n * sx + c * sy) / zoom, zoom, roll };
    }

    /** How far through its opening a handoff is, between two points of the handoff (shares of its length): 0 … 1. */
    const through = (h, from, to, t) => (slides ? (t < (h.t0 + h.t1) / 2 ? 0 : 1) : span(mix(h.t0, h.t1, from), mix(h.t0, h.t1, to), t));

    /** A rounded rectangle on screen, turned about its centre, as an SVG path (CSS clips with it, the canvas strokes it). */
    function outline(o) {
      const c = Math.cos(o.rot), n = Math.sin(o.rot), hw = o.w / 2, hh = o.h / 2, r = n4(Math.min(o.r, hw, hh));
      const P = (x, y) => `${n4(o.x + c * x - n * y)} ${n4(o.y + n * x + c * y)}`, A = `A ${r} ${r} 0 0 1 `;
      return `M ${P(r - hw, -hh)} L ${P(hw - r, -hh)} ${A}${P(hw, r - hh)} L ${P(hw, hh - r)} ${A}${P(hw - r, hh)} L ${P(r - hw, hh)} ${A}${P(-hw, hh - r)} L ${P(-hw, r - hh)} ${A}${P(r - hw, -hh)} Z`;
    }

    /** The part of the screen beyond a seam, as a polygon: true when that is all of it, null when it is none of it. */
    function beyond(cm, seam) {
      const p = M.pt(cm, seam.x, seam.y), nx = cm[0] * seam.nx + cm[2] * seam.ny, ny = cm[1] * seam.nx + cm[3] * seam.ny;
      const corners = [[0, 0], [W, 0], [W, H], [0, H]], side = corners.map(q => (q[0] - p[0]) * nx + (q[1] - p[1]) * ny), poly = [];
      for (let i = 0; i < 4; i++) {
        const j = (i + 1) % 4;
        if (side[i] >= 0) poly.push(corners[i]);
        if ((side[i] >= 0) !== (side[j] >= 0)) { const k = side[i] / (side[i] - side[j]); poly.push([mix(corners[i][0], corners[j][0], k), mix(corners[i][1], corners[j][1], k)]); }
      }
      return side.every(v => v >= 0) ? true : poly.length >= 3 ? poly : null;
    }

    /**
     * How act `a` is coming into the picture at time t: SHUT, WIDE, or { state: 1, via, … } with its edge in screen px.
     *   iris   R: radius of the circle around the thread; F: how far the thread's colour has run ahead of it
     *   frame  x, y, w, h, rot, r: the thread's outline on its way to being the frame; path: the same, as a path
     *   pan    poly: the part of the screen that lies beyond the seam
     *   curtain  as frame: the bar the thread has stretched into, then the gap between its two halves; band: how thick
     *            each half still is; none: the bar has not parted yet, so nothing of the act shows
     *   trace  R: how far the opening reaches from the line the thread has drawn (S.trail)
     * A pass and a flip have no opening: the act is not there, and then it is. What hides the change is the thread
     * filling the frame (pass) or both acts standing edge on (flip).
     */
    function opening(a, t, S) {
      if (a.i === 0) return WIDE;
      const h = hands[a.i - 1];
      if (h.via === 'pan') {
        // A seam belongs to its own handoff. Before it there is nothing of this act; after it this act is the whole
        // world, so a later move that looks back the way the film came does not find the act before still there.
        // (The seam is out of frame at both ends of the handoff — placement saw to that — so neither switch shows.)
        if (t < h.t0) return SHUT;
        if (t >= h.t1) return WIDE;
        const poly = beyond(S.cm, h.seam);
        return poly === true ? WIDE : poly ? { state: 1, via: 'pan', poly } : SHUT;
      }
      const flood = h.via === 'iris' ? clamp(h.flood) : 0, b0 = h.bloom[0], b1 = h.bloom[1];
      if (h.via === 'pass') return t < (h.t0 + h.t1) / 2 ? SHUT : WIDE;
      if (h.via === 'flip') return h.bloomEase(through(h, b0, b1, t)) < 0.5 ? SHUT : WIDE;
      const lead = through(h, b0, mix(b1, b0, flood / 2), t), b = through(h, mix(b0, b1, flood / 2), b1, t);
      if (lead <= 0) return SHUT;
      if (b >= 1) return WIDE;
      if (h.via === 'curtain') {
        const k = h.bloomEase(span(PART, 1, b));
        return Object.assign(slit(S, h, ease.io2(span(0, PART, b)), k), { state: 1, via: 'curtain', k, none: k <= 0 });
      }
      const k = h.bloomEase(b);
      if (h.via === 'frame') return Object.assign(window_(S, k), { state: 1, via: 'frame', k });
      if (h.via === 'trace') return { state: 1, via: 'trace', k, R: k * S.far };
      return { state: 1, via: 'iris', k, R: k * S.far, F: flood ? h.bloomEase(lead) * S.far : k * S.far };
    }

    /**
     * A curtain. First the thread stretches into a bar (ku: 0 it is no longer than the thread is thick, 1 it reaches
     * right across the frame); then the bar parts (kn: 1 the gap is the whole screen). Each side goes at its own
     * pace, so that both reach their edge of the frame together: a thread near one edge gives a wipe.
     */
    const PART = 0.36;      // the share of the opening spent stretching
    function slit(S, h, ku, kn) {
      const th = S.th, T = Math.max(Math.min(th.w, th.h) * S.cam.zoom, TH.min);
      const phi = h.aimed ? rad(h.toward) + Math.PI / 2 : th.rot - S.cam.roll + h.along, ux = Math.cos(phi), uy = Math.sin(phi);
      let u0 = 0, u1 = 0, n0 = 0, n1 = 0;       // how far the frame reaches from the thread, along the bar and across it
      for (const [x, y] of [[0, 0], [W, 0], [W, H], [0, H]]) {
        const u = (x - S.ts[0]) * ux + (y - S.ts[1]) * uy, n = (y - S.ts[1]) * ux - (x - S.ts[0]) * uy;
        u0 = Math.min(u0, u); u1 = Math.max(u1, u); n0 = Math.min(n0, n); n1 = Math.max(n1, n);
      }
      const q = mix(T / 2, Math.min(T / 2, 4), ku);       // half the bar's thickness: a thick thread thins as it stretches
      const a = mix(-T / 2, u0 * 1.04 - 2, ku), b = mix(T / 2, u1 * 1.04 + 2, ku), c = mix(-q, n0 * 1.04 - 2, kn), d = mix(q, n1 * 1.04 + 2, kn);
      const mu = (a + b) / 2, mn = (c + d) / 2;
      return { x: S.ts[0] + ux * mu - uy * mn, y: S.ts[1] + uy * mu + ux * mn, w: b - a, h: d - c, rot: phi, r: q * (1 - kn),
        band: kn > 0 ? Math.max(q * (1 - kn) ** 2, mix(1.5, 0.5, kn)) : q };
    }

    /**
     * The line a trace's thread has drawn so far, on screen. Its points are taken at fixed instants of the handoff,
     * so the part already drawn never shifts in the world; the last point is the thread itself.
     */
    function trail(h, S) {
      const step = (h.t1 - h.t0) / TRAIL, n = Math.min(TRAIL, Math.floor((S.t - h.t0) / step + 1e-9)), pts = [];
      if (!h.trail) h.trail = [];
      for (let j = 0; j <= n; j++) {
        if (!h.trail[j]) { const p = thread(h.t0 + j * step); h.trail[j] = [p.x, p.y]; }
        pts.push(M.pt(S.cm, h.trail[j][0], h.trail[j][1]));
      }
      pts.push(S.ts);
      return pts;
    }
    /**
     * Everything within r of a line through the given points, as an SVG path: one capsule for every stretch of it,
     * all wound the same way, so that together they fill as one shape.
     */
    function ribbon(pts, r) {
      const R = n4(Math.max(r, 0.01));
      let d = '';
      for (let i = 0; i + 1 < pts.length; i++) {
        const x0 = pts[i][0], y0 = pts[i][1], x1 = pts[i + 1][0], y1 = pts[i + 1][1], len = Math.hypot(x1 - x0, y1 - y0);
        if (len < 0.01 && i + 2 < pts.length) continue;
        const nx = len < 0.01 ? 0 : -(y1 - y0) / len * R, ny = len < 0.01 ? R : (x1 - x0) / len * R;
        d += `M${n4(x0 + nx)} ${n4(y0 + ny)}L${n4(x1 + nx)} ${n4(y1 + ny)}A${R} ${R} 0 0 0 ${n4(x1 - nx)} ${n4(y1 - ny)}L${n4(x0 - nx)} ${n4(y0 - ny)}A${R} ${R} 0 0 0 ${n4(x0 + nx)} ${n4(y0 + ny)}Z`;
      }
      return d;
    }

    /** Where a point of the screen is drawn once the plate it is on has been turned for a flip. */
    function flipped(F, angle, x, y) {
      if (!F || !angle) return [x, y];
      const dx = x - F.x, dy = y - F.y, s = dx * F.ax + dy * F.ay, c = dx * F.ay - dy * F.ax, k = F.P / (F.P + c * Math.sin(angle)), cc = c * Math.cos(angle);
      return [F.x + (F.ax * s + F.ay * cc) * k, F.y + (F.ay * s - F.ax * cc) * k];
    }
    /**
     * How an act lies on screen at an instant: its matrix, and how far it is turned if a flip has hold of it. The act
     * a flip is not showing is edge on, which is somewhere: its sheet is a line along the hinge.
     */
    function lie(S, a) {
      const F = S.flip, mine = !!F && (a === F.h.from || a === F.h.to), v = S.shown[a.i];
      if (!v && !mine) return null;
      return { m: v ? v.m : M.mul(S.cm, a.m), F: mine ? F : null, angle: !mine ? 0 : a === F.h.from ? Math.min(F.angle, Math.PI / 2) : Math.max(F.angle - Math.PI, -Math.PI / 2) };
    }

    /** The thread's outline on its way to being the frame: k = 0 it is the thread, k = 1 it covers the screen. */
    function window_(S, k) {
      const z = S.cam.zoom, th = S.th, w0 = Math.max(th.w * z, TH.min), h0 = Math.max(th.h * z, TH.min), rot0 = th.rot - S.cam.roll;
      const w = mix(w0, 2.08 * Math.max(S.ts[0], W - S.ts[0]), k), h = mix(h0, 2.08 * Math.max(S.ts[1], H - S.ts[1]), k);
      // level again by the time it is the frame; its corners square off as it grows
      return { x: S.ts[0], y: S.ts[1], w, h, rot: mix(rot0, Math.round(rot0 / Math.PI) * Math.PI, k), r: mix(th.round, 0, k) * Math.min(w, h) / 2 };
    }
    const cornersOf = o => { const c = Math.cos(o.rot), n = Math.sin(o.rot); return [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([i, j]) => [o.x + (c * i * o.w - n * j * o.h) / 2, o.y + (n * i * o.w + c * j * o.h) / 2]); };

    /** How far the edge of an act's opening moves between two instants, in px. */
    function edgeMoved(a, A, B) {
      const h = hands[a.i - 1], oa = A.open[a.i], ob = B.open[a.i];
      // a seam is fixed in the world: it moves as the acts do. A pass and a flip have no edge: the thread's own size
      // and the turning sheets are what moves, and travel() counts those.
      if (!h || h.via === 'pan' || h.via === 'pass' || h.via === 'flip' || (oa.state === ob.state && oa.state !== 1)) return 0;
      if (h.via === 'frame' || h.via === 'curtain') {
        const shape = (o, S) => (o.state === 1 ? o : h.via === 'frame' ? window_(S, o.state / 2) : slit(S, h, o.state / 2, o.state / 2));
        const pa = cornersOf(shape(oa, A)), pb = cornersOf(shape(ob, B));
        return Math.max(...pa.map((q, i) => Math.hypot(pb[i][0] - q[0], pb[i][1] - q[1])));
      }
      // an iris is centred on the thread and a trace on a line fixed in the world; both of those are counted elsewhere
      const R = (o, S) => (o.state === 1 ? o.R : o.state / 2 * S.far), F = (o, S) => (o.state === 1 ? o.F ?? o.R : o.state / 2 * S.far);
      return Math.max(Math.abs(R(ob, B) - R(oa, A)), Math.abs(F(ob, B) - F(oa, A)));
    }

    /** Everything about one instant. */
    function at(t) {
      t = clamp(t, 0, duration);
      const w = where(t), h = w.hand;
      let th = thread(t, w);
      const cam = camera(t, w, th), cm = lens(cam), ts = M.pt(cm, th.x, th.y);
      const far = Math.max(Math.hypot(ts[0], ts[1]), Math.hypot(W - ts[0], ts[1]), Math.hypot(ts[0], H - ts[1]), Math.hypot(W - ts[0], H - ts[1])) * 1.02;
      if (h && h.via === 'pass') {
        // The thread comes at the lens: it grows until it is all there is, stays so while the acts change places
        // behind it, and shrinks into the next act. Its size is the thread's size: the checker and the blur see it.
        const c = w.k < 0.5 ? ease.io2(span(0, 0.44, w.k)) : 1 - ease.io2(span(0.56, 1, w.k)), full = 2 * far / cam.zoom;
        if (c > 0) th = Object.assign({}, th, { w: mixLog(th.w, Math.max(full, th.w), c), h: mixLog(th.h, Math.max(full, th.h), c), swell: c, own: Math.min(th.w, th.h) });
      }
      const S = { t, w, th, cam, cm, ts, far };
      if (h && h.via === 'flip') {
        const aim = rad(h.toward);        // the hinge goes through the thread, across the direction of the turn
        S.flip = { h, angle: Math.PI * h.bloomEase(through(h, h.bloom[0], h.bloom[1], t)), x: ts[0], y: ts[1], ax: -Math.sin(aim), ay: Math.cos(aim), P: 2.4 * far };
      }
      if (h && h.via === 'trace' && !slides) S.trail = trail(h, S);
      S.open = acts.map(a => opening(a, t, S));
      // shown: the acts that are actually visible (begun to open, and not buried under a later act that fills the frame)
      S.shown = new Array(acts.length).fill(null);
      for (let i = last; i >= 0; i--) {
        const o = S.open[i];
        if (o.state && !(o.R <= 0) && !o.none) S.shown[i] = { a: acts[i], o, full: o.state === 2, m: M.mul(cm, acts[i].m) };
        if (o.state === 2) break;
      }
      return S;
    }

    // ── painting

    function lattice(ctx, S, o = {}) {
      // A dot grid fixed to the world, so camera moves read on an empty ground. Finer rows fade in as the camera
      // closes in and coarser ones take over as it pulls out; the pattern looks the same at every zoom.
      const base = o.spacing || 60, lo = 30, color = o.color || '#000', alpha = o.alpha ?? 0.12, z = S.cam.zoom;
      const n = Math.ceil(Math.log(lo / (base * z)) / Math.log(4)), g = base * 4 ** n, fade = span(lo, lo * 4, g * z);
      const inv = M.inv(S.cm), xs = [], ys = [];
      for (const [x, y] of [[0, 0], [W, 0], [0, H], [W, H]]) { const p = M.pt(inv, x, y); xs.push(p[0]); ys.push(p[1]); }
      const x0 = Math.floor(Math.min(...xs) / g), x1 = Math.ceil(Math.max(...xs) / g), y0 = Math.floor(Math.min(...ys) / g), y1 = Math.ceil(Math.max(...ys) / g);
      ctx.save();
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      for (const coarse of [false, true]) {
        ctx.beginPath();
        const r = coarse ? (o.r || 1.5) * 1.25 : (o.r || 1.5);
        for (let iy = y0; iy <= y1; iy++) for (let ix = x0; ix <= x1; ix++) {
          if (((ix & 3) === 0 && (iy & 3) === 0) !== coarse) continue;
          const p = M.pt(S.cm, ix * g, iy * g);
          if (p[0] < -4 || p[0] > W + 4 || p[1] < -4 || p[1] > H + 4) continue;
          ctx.moveTo(p[0] + r, p[1]); ctx.arc(p[0], p[1], r, 0, TAU);
        }
        ctx.fillStyle = rgba(color, coarse ? alpha : alpha * fade);
        ctx.fill();
      }
      ctx.restore();
    }

    function show(a, on) {
      if (a.on === on) return;
      a.on = on;
      a.plate.style.visibility = on ? 'visible' : 'hidden';
      if (a.kind === '2d' || a.lattice) {
        if (on) { a.sheet = borrow(); a.plate.insertBefore(a.sheet, a.plate.firstChild); a.ctx = a.sheet.getContext('2d'); }
        else { a.sheet.remove(); spare.push(a.sheet); a.sheet = a.ctx = null; }
      }
    }
    /** Put the whole stage at time t. */
    // The opening of an iris, as a path. Not circle(): Chrome draws a circle clip as a rounded rectangle in its
    // compositor and takes the square inside it for something that hides what is underneath. Under a WebGL canvas
    // (in a headless Chrome at least) that square is cut out of the canvas upside down — a hole in the act below,
    // mirrored top to bottom, on some instants and not on others. A path has no such square.
    const disc = (x, y, r) => { const R = n4(Math.max(r, 0.01)), a = n4(x - R), b = n4(x + R), c = n4(y); return `path("M${a} ${c}A${R} ${R} 0 1 0 ${b} ${c}A${R} ${R} 0 1 0 ${a} ${c}Z")`; };

    function paint(t, hud) {
      const marks = planted();
      painting = true;
      try {
        const S = at(t);
        for (const a of acts) {
          const v = S.shown[a.i];
          show(a, !!v);
          if (!v) continue;
          // an act that is still coming in is cut to its opening: a circle around the thread, the thread's own outline, or the far side of a seam
          const o = v.o, clip = v.full ? '' : o.via === 'iris' ? disc(S.ts[0], S.ts[1], o.R)
            : o.via === 'trace' ? `path("${ribbon(S.trail, o.R)}")`
            : o.poly ? `polygon(${o.poly.map(q => `${n4(q[0])}px ${n4(q[1])}px`).join(', ')})` : `path("${o.path || (o.path = outline(o))}")`;
          if (clip !== a.clip) a.plate.style.clipPath = a.clip = clip;
          // a flip turns the act's whole plate about the hinge, in perspective: the old act as far as edge on, the new one from there
          const F = S.flip && (a === S.flip.h.from || a === S.flip.h.to) ? S.flip : null;
          const turn = F ? `${n4(F.x)}px ${n4(F.y)}px|perspective(${n4(F.P)}px) rotate3d(${n4(F.ax)}, ${n4(F.ay)}, 0, ${+(a === F.h.from ? F.angle : F.angle - Math.PI).toFixed(6)}rad)` : '';
          if (turn !== (a.turn || '')) { a.turn = turn; a.plate.style.transformOrigin = turn.split('|')[0]; a.plate.style.transform = turn.split('|')[1] || ''; }

          const u = S.t - a.t0, sc = S.cam.zoom * a.place.s, tilt = a.place.rot - S.cam.roll, ctx = a.ctx;
          const env = {
            t: S.t, u, dur: a.dur, W, H, dpr,
            enter: a.i === 0 ? 1 : span(hands[a.i - 1].t0, hands[a.i - 1].t1, S.t),   // 0 → 1 while this act arrives
            exit: a.i === last ? 0 : span(hands[a.i].t0, hands[a.i].t1, S.t),         // 0 → 1 while it leaves
            zoom: sc,                 // screen px per local unit
            px: 1 / sc,               // one screen pixel in local units, for hairlines
          };
          if (ctx) { ctx.reset(); ctx.setTransform(dpr, 0, 0, dpr, 0, 0); }   // a borrowed sheet carries nothing over from its last user

          if (a.kind === '2d') {
            ctx.fillStyle = a.bg;
            ctx.fillRect(0, 0, W, H);
            ctx.transform(v.m[0], v.m[1], v.m[2], v.m[3], v.m[4], v.m[5]);
            env.lattice = o => lattice(ctx, S, o);
            /** Canvas shadows ignore the transform; this one scales and turns with the act. */
            env.shadow = (color, blur, dx = 0, dy = 0) => {
              const k = sc * dpr, c = Math.cos(tilt), n = Math.sin(tilt);
              ctx.shadowColor = color; ctx.shadowBlur = blur * k;
              ctx.shadowOffsetX = (c * dx - n * dy) * k; ctx.shadowOffsetY = (n * dx + c * dy) * k;
            };
            env.noShadow = () => { ctx.shadowColor = 'transparent'; ctx.shadowBlur = 0; ctx.shadowOffsetX = ctx.shadowOffsetY = 0; };
            a.def.draw(ctx, a.state, u, env);
            continue;
          }
          if (ctx) lattice(ctx, S, a.lattice);
          if (a.kind === 'dom') {
            renew(a);
            a.el.style.transform = `matrix(${v.m.map(x => +x.toFixed(6)).join(',')})`;
            pose(a, u, env);
          } else {
            env.lens = lensOf(v.m, a.box, W, H); env.pixels = [PW, PH];
            if (!a.gl) revive(a);
            else if (glLive[glLive.length - 1] !== a) { glLive.splice(glLive.indexOf(a), 1); glLive.push(a); }       // last used, last to go
            a.gl.viewport(0, 0, PW, PH);
            a.def.draw(a.gl, a.state, u, env);
          }
        }

        const ctx = octx;
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.clearRect(0, 0, W, H);
        if (S.trail) {
          // a trace: the line the thread has drawn, and around it the edge of the opening it is turning into
          const o = S.open[S.w.hand.to.i], k = o.state === 1 ? o.k : o.state / 2, line = new Path2D();
          S.trail.forEach((q, i) => (i ? line.lineTo(q[0], q[1]) : line.moveTo(q[0], q[1])));
          ctx.save();
          ctx.lineCap = ctx.lineJoin = 'round';
          if (o.state === 1 && o.R > 1) {
            const lw = mix(3, 1, k);
            ctx.strokeStyle = rgba(S.th.color, 0.9 * (1 - k) ** 2); ctx.lineWidth = 2 * o.R + lw; ctx.stroke(line);
            ctx.globalCompositeOperation = 'destination-out';
            ctx.strokeStyle = '#000'; ctx.lineWidth = Math.max(2 * o.R - lw, 0.01); ctx.stroke(line);
            ctx.globalCompositeOperation = 'source-over';
          }
          ctx.strokeStyle = rgba(S.th.color, (1 - k) ** 2);
          ctx.lineWidth = clamp(0.45 * Math.min(S.th.w, S.th.h) * S.cam.zoom, TH.min, 12);
          ctx.stroke(line);
          ctx.restore();
        }
        if (S.flip) {
          // the hinge: the edge of the card, which is all there is of it when it stands edge on
          const F = S.flip, L = 2 * S.far;
          ctx.strokeStyle = rgba(S.th.color, 0.9 * Math.sin(F.angle) ** 4); ctx.lineWidth = 2;
          ctx.beginPath(); ctx.moveTo(F.x - F.ax * L, F.y - F.ay * L); ctx.lineTo(F.x + F.ax * L, F.y + F.ay * L); ctx.stroke();
        }
        for (const o of S.open) {
          if (o.state !== 1 || o.via === 'pan' || o.via === 'trace') continue;
          if (o.via === 'curtain') {
            // the bar: the thread's colour from edge to edge at first, then a band along each side of the gap that thins away
            const inner = o.h > 2 * o.band + 0.01 ? outline(Object.assign({}, o, { h: o.h - 2 * o.band, r: Math.max(o.r - o.band, 0) })) : '';
            ctx.fillStyle = rgba(S.th.color, (1 - o.k) ** 1.5);
            ctx.fill(new Path2D(`${outline(Object.assign({}, o, { w: o.w + 1.5, h: o.h + 1.5, r: o.r + 0.75 }))} ${inner}`), 'evenodd');
            continue;
          }
          if (o.via === 'iris' && o.F > o.R + 0.5) {       // a flood: the thread's colour has run ahead and the act shows through its middle
            ctx.beginPath(); ctx.arc(S.ts[0], S.ts[1], o.F, 0, TAU); ctx.arc(S.ts[0], S.ts[1], o.R, 0, TAU, true);
            ctx.fillStyle = S.th.color; ctx.fill();
            continue;
          }
          // the opening edge: a line in the thread's colour that thins out as it grows
          ctx.strokeStyle = rgba(S.th.color, 0.9 * (1 - o.k) ** 2); ctx.lineWidth = mix(3, 1, o.k);
          if (o.via === 'frame') ctx.stroke(new Path2D(o.path || (o.path = outline(o))));
          else if (o.R > 1) { ctx.beginPath(); ctx.arc(S.ts[0], S.ts[1], o.R, 0, TAU); ctx.stroke(); }
        }

        // the thread, on top of everything, never thinner than a couple of pixels
        const th = S.th, z = S.cam.zoom, w = Math.max(th.w * z, TH.min), h = Math.max(th.h * z, TH.min);
        ctx.save();
        ctx.translate(S.ts[0], S.ts[1]); ctx.rotate(th.rot - S.cam.roll);
        // (a thread swollen for a pass keeps the glow of its own size, and loses it as it fills the frame)
        ctx.shadowColor = rgba(th.color, TH.glow); ctx.shadowBlur = (10 + (th.swell ? Math.max(th.own * z, TH.min) : Math.min(w, h)) * 0.6) * dpr * (1 - (th.swell || 0));
        ctx.fillStyle = th.color;
        ctx.beginPath(); ctx.roundRect(-w / 2, -h / 2, w, h, th.round * Math.min(w, h) / 2); ctx.fill();
        ctx.restore();

        for (const p of marks) if (S.t >= p.t && S.t < p.off) {       // the control's planted marks: half light, half dark, so one half shows on any ground
          const half = (p.box[2] - p.box[0]) / 2, tall = p.box[3] - p.box[1];
          ctx.fillStyle = '#f5f5f5'; ctx.fillRect(p.box[0], p.box[1], half, tall);
          ctx.fillStyle = '#0a0a0a'; ctx.fillRect(p.box[0] + half, p.box[1], half, tall);
        }

        if (hud) {
          const lab = S.w.act ? S.w.act.name : `${S.w.hand.from.name} → ${S.w.hand.to.name} ${Math.round(S.w.k * 100)}%`;
          ctx.font = '600 30px ui-monospace, Menlo, monospace'; ctx.textBaseline = 'top';
          const text = `${S.t.toFixed(2)}s  ${lab}`, tw = ctx.measureText(text).width;
          ctx.fillStyle = 'rgba(0,0,0,.72)'; ctx.fillRect(0, 0, tw + 32, 50);
          ctx.fillStyle = '#fff'; ctx.fillText(text, 16, 11);
        }
        painted = { t: S.t, hud };
      } finally { painting = false; }
    }

    // ── what the tools ask

    /** Numbers about one instant, for the checker. Screen px. */
    function probe(t) {
      const S = at(t), z = S.cam.zoom;
      return {
        t: S.t,
        act: S.w.act ? S.w.act.i : null, hand: S.w.hand ? S.w.hand.i : null,
        thread: [S.ts[0], S.ts[1], Math.max(S.th.w * z, TH.min), Math.max(S.th.h * z, TH.min)],
        onScreen: S.ts[0] >= 0 && S.ts[0] <= W && S.ts[1] >= 0 && S.ts[1] <= H,
        cam: [S.cam.x, S.cam.y, S.cam.zoom, S.cam.roll],
        lens: Array.from(S.cm),                                   // the same camera as a matrix: the world → screen px, [a, b, c, d, e, f]
        shown: acts.filter(a => S.shown[a.i]).map(a => a.i),      // the acts in the picture, bottom to top
      };
    }

    /**
     * The farthest anything moves on screen between two instants, in px: the thread, the opening edge of an act,
     * and every visible act as the camera sees it. The renderer sizes its motion blur with this, and the checker
     * looks for instants where it does not shrink with the interval — those are cuts.
     */
    function travel(t0, t1) {
      const A = at(t0), B = at(t1);
      let d = Math.hypot(B.ts[0] - A.ts[0], B.ts[1] - A.ts[1]);
      const w = B.th.w * B.cam.zoom, h = B.th.h * B.cam.zoom;
      d = Math.max(d, Math.abs(w - A.th.w * A.cam.zoom), Math.abs(h - A.th.h * A.cam.zoom));
      // the thread turning on the spot: its far end swings (a round dot has none)
      const spin = Math.abs(mixAngle(0, (B.th.rot - B.cam.roll) - (A.th.rot - A.cam.roll), 1));
      if (spin > 0) d = Math.max(d, 2 * Math.sin(spin / 2) * mix(Math.hypot(w, h), Math.abs(w - h), B.th.round) / 2);
      for (const a of acts) {
        d = Math.max(d, edgeMoved(a, A, B));
        const p = lie(A, a), q = lie(B, a);
        if (!p || !q) continue;
        // an act's plate moves as one flat sheet, so no point of it on screen moves farther than a corner of the screen does
        // (a sheet turned for a flip is not flat on the screen; its corners are still the fair measure)
        const inv = M.inv(p.m);
        for (const x of [0, W]) for (const y of [0, H]) {
          const l = M.pt(inv, x, y), s = M.pt(q.m, l[0], l[1]), f0 = flipped(p.F, p.angle, x, y), f1 = flipped(q.F, q.angle, s[0], s[1]);
          d = Math.max(d, Math.hypot(f1[0] - f0[0], f1[1] - f0[1]));
        }
        if (a.def.motion && A.shown[a.i] && B.shown[a.i]) d = Math.max(d, a.def.motion(a.state, A.t - a.t0, B.t - a.t0) * Math.hypot(q.m[0], q.m[1]));
      }
      return d;
    }

    /**
     * The part of travel() that no camera explains: how far the acts on show say things move inside them between two
     * instants, in px on screen. A picture held steady against the camera still moves by this much.
     */
    function inner(t0, t1) {
      const A = at(t0), B = at(t1);
      let d = 0;
      for (const a of acts) {
        if (!a.def.motion || !A.shown[a.i] || !B.shown[a.i]) continue;
        const q = lie(B, a);
        if (q) d = Math.max(d, a.def.motion(a.state, A.t - a.t0, B.t - a.t0) * Math.hypot(q.m[0], q.m[1]));
      }
      return d;
    }

    /**
     * The instants at which something happens that a sound could sit on: the thread leaving an act and landing in the
     * next, and whatever the acts list themselves. x says where on screen it happens (−1 left … 1 right), for panning.
     */
    function cues() {
      const out = [];
      for (const h of hands) out.push({ t: h.t0, kind: 'leave', act: h.from.name, strength: 1 }, { t: h.t1, kind: 'land', act: h.to.name, strength: 1 });
      for (const a of acts) for (const c of (a.def.cues ? a.def.cues(a.state, a) : [])) {
        const t = a.t0 + c.u;
        if (t >= 0 && t <= duration) out.push({ t, kind: c.kind || 'hit', act: a.name, strength: c.strength ?? 1 });
      }
      return out.sort((p, q) => p.t - q.t).map(c => Object.assign(c, { t: n4(c.t), x: n4(clamp(at(c.t).ts[0] / W * 2 - 1, -1, 1)) }));
    }

    /** The parts of the screen in which the acts on show switch things at once on purpose, as [x0, y0, x1, y1] in px. */
    function steps(t) {
      const S = at(t), out = [];
      for (const v of S.shown) {
        const say = v && v.a.def.steps;
        if (!say) continue;
        if (typeof say !== 'function') { out.push([0, 0, W, H]); continue; }
        for (const b of say(v.a.state, S.t - v.a.t0, v.a) || []) {
          const c = [[b.x, b.y], [b.x + b.w, b.y], [b.x, b.y + b.h], [b.x + b.w, b.y + b.h]].map(q => M.pt(v.m, q[0], q[1]));
          out.push([Math.min(...c.map(q => q[0])), Math.min(...c.map(q => q[1])), Math.max(...c.map(q => q[0])), Math.max(...c.map(q => q[1]))]);
        }
      }
      return out;
    }

    /**
     * Only in the control: one small mark per act, switched on at once in a corner at the act's calmest moment and left
     * there until the act goes. The swaps of a slideshow put the checker's two questions about the whole picture to
     * the test; the marks do the same for its question about small things. The film's own account of itself (travel,
     * probe) says nothing of them, as it would say nothing of a real mistake.
     * → [{ t, off, act, box: [x0, y0, x1, y1] }]; an act that has given up that check (`steps: true`) gets none.
     */
    let plants = null;
    function planted() {
      if (plants) return plants;
      plants = [];
      if (!slides) return plants;
      const size = Math.max(24, Math.round(W / 40)), far = [W - 2 * size, H - 2 * size];
      const corners = [[far[0], far[1]], [size, far[1]], [far[0], size], [size, size]];
      for (const a of acts) {
        if (a.def.steps && typeof a.def.steps !== 'function') continue;
        const into = hands.find(h => h.to === a), out = hands.find(h => h.from === a);
        const lo = into ? into.t1 : 0, hi = out ? out.t0 : duration;
        let least = Infinity, frame = -1;
        for (let i = Math.ceil(lo * fps) + 1; i + 2 <= Math.floor(hi * fps); i++) { const d = travel(i / fps, (i + 1) / fps); if (d < least) { least = d; frame = i; } }
        if (frame < 0) continue;
        const t = n4((frame + 0.37) / fps), boxes = steps(t);
        const c = corners.find(c => !boxes.some(b => c[0] < b[2] && b[0] < c[0] + size && c[1] < b[3] && b[1] < c[1] + size));
        if (c) plants.push({ t, off: out ? (out.t0 + out.t1) / 2 : Infinity, act: a.name, box: [c[0], c[1], c[0] + size, c[1] + size] });
      }
      return plants;
    }

    // what the film tells the world is in shown time; inside, everything runs on film time
    const { F, O } = warp, so = v => n4(O(v));
    const zones = (spec.covered || []).map(z => ({ name: z.name || 'covered', box: [z.box[0] * W, z.box[1] * H, z.box[2] * W, z.box[3] * H] }));
    return {
      width: W, height: H, fps, duration: so(duration), slides, dpr, stage, tempo,
      planted: () => planted().map(q => Object.assign({}, q, { t: so(q.t), off: q.off === Infinity ? Infinity : so(q.off) })),
      /** Call after moving the stage to another place in the page: a move restarts CSS animations, and they must be held again. */
      moved() { for (const a of acts) if (a.kind === 'dom') hold(a); },
      acts: acts.map(a => ({ name: a.name, kind: a.kind, t0: so(a.t0), t1: so(a.t1), steps: !!a.def.steps })),
      handoffs: hands.map(h => ({ from: h.from.name, to: h.to.name, t0: so(h.t0), t1: so(h.t1), via: h.via, flood: h.via === 'iris' ? clamp(h.flood) : 0 })),
      paint: (t, hud) => { paint(F(t), hud); if (sheet) drawCaptions(t); },
      probe: t => Object.assign(probe(F(t)), { t }),
      travel: (t0, t1) => travel(F(t0), F(t1)),
      inner: (t0, t1) => inner(F(t0), F(t1)),
      cues: () => cues().map(c => Object.assign(c, { t: so(c.t) })),
      // the caption band switches at once, on purpose, whenever a line comes, goes or moves on a word
      steps: t => {
        const out = steps(F(t));
        if (sheet) for (const z of captionZones()) if (z.when.some(([a, b]) => t >= a - 0.05 && t <= b + 0.05)) out.push(z.box);
        return out;
      },
      sound: spec.sound || null,
      captions: shownCaps.length ? shownCaps.map(c => ({ t0: c.t0, t1: c.t1, text: c.text, words: c.words })) : null,
      /** What will lie over the film, in px: its captions while each is up, and what the film names. Asked when fonts are in. */
      get covered() { return [...captionZones(), ...zones]; },
      warp: warp.pairs,
    };
  }

  // ───────────────────────────────────────────────────────────── on the page

  /**
   * Put a film on the page and publish it as window.throughline — the one contract the tools rely on:
   *   ready, duration, fps, width, height, acts, handoffs, seek(t), probe(t), travel(t0, t1), inner(t0, t1), cues(), steps(t), sound,
   *   captions, covered, warp (all times are shown time: a warped film is described as it is seen),
   *   planted (only the control has any: the marks it switches on for the checker to find)
   * URL: ?play loops it in real time · ?t=3.2 shows one instant · &hud prints time and act · ?mode=slides is the control.
   */
  function mount(f, el) {
    const query = new URLSearchParams(location.search), hud = query.has('hud'), stage = f.stage;
    if (stage.parentNode !== el) { el.appendChild(stage); f.moved(); }
    stage.style.position = 'relative'; stage.style.visibility = 'visible';
    const fitWindow = () => { const s = Math.min(innerWidth / f.width, innerHeight / f.height); stage.style.transform = Math.abs(s - 1) < 1e-3 ? '' : `scale(${s})`; };
    fitWindow(); addEventListener('resize', fitWindow);

    let now = 0;
    const seek = t => { now = clamp(+t || 0, 0, f.duration); f.paint(now, hud); return Promise.resolve(now); };
    root.throughline = {
      version: VERSION, ready: (document.fonts ? document.fonts.ready : Promise.resolve()).then(() => { seek(now); return true; }),
      duration: f.duration, fps: f.fps, width: f.width, height: f.height, slides: f.slides,
      acts: f.acts, handoffs: f.handoffs, seek, probe: f.probe, travel: f.travel, inner: f.inner, cues: f.cues, steps: f.steps,
      sound: f.sound, tempo: f.tempo, captions: f.captions, warp: f.warp, get covered() { return f.covered; },
      planted: f.planted().map(p => ({ t: p.t, act: p.act, box: p.box })),
    };

    seek(parseFloat(query.get('t')) || 0);
    if (query.has('play')) {
      let playing = true, base = performance.now() - now * 1000;
      const tick = ts => { if (playing) seek(((ts - base) / 1000) % f.duration); requestAnimationFrame(tick); };
      requestAnimationFrame(tick);
      addEventListener('keydown', e => {
        if (e.key === ' ') { playing = !playing; base = performance.now() - now * 1000; }
        if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') { playing = false; seek(now + (e.key === 'ArrowRight' ? 1 : -1) / f.fps); }
      });
    }
    return root.throughline;
  }

  root.TL = { version: VERSION, act, acts: catalogue, film, mount, subs, feature, TAU, clamp, mix, span, mixLog, mixAngle, rad, ease, bezier, spring, pulse, rng, mixColor, rgba, M, M4, lensOf, program };
})(typeof window !== 'undefined' ? window : globalThis);

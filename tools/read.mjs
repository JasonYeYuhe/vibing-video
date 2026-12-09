#!/usr/bin/env node
// read — can the words in this film be read?
//
//   node tools/read.mjs films/demo/film.html
//   node tools/read.mjs films/demo/film.html --json out/demo.read.json     every line, fine print included
//   options: --strict (exit 1 when any line is flagged; otherwise 0)   --json alone prints the report instead of the table
//            --cover x0,y0,x1,y1[;…]  parts of the frame (0…1) something will lie over, besides those the film names
//
// The film is watched from outside, frame by frame. In the page, fillText and strokeText are wrapped so that every
// piece of text a 2-D act draws during a seek is noted with its font, colour and place; after each seek the text
// nodes under .tl-stage are walked for what the HTML acts show. The pieces of a frame are put together into lines
// (an act often sets a word down glyph by glyph) and each line is followed through the film: a line being typed is
// one line, whose text is its longest form; a line whose text keeps being replaced in place is a ticker.
//
// Lines are sorted by their size on screen against the height of the frame: an em of 3 % or more is a headline,
// 2 % or more is body, anything smaller is fine print (axis labels, small print — counted, never judged). The film's
// own captions (`captions` in TL.film) are a class of their own and are judged like body text.
// Headlines, body and captions are asked five things:
//   brief     can it be read for less than 0.4 s + 0.06 s a character (0.17 s for a Chinese, Japanese or Korean one)?
//             Readable: all of it written, at half its strength or more, and inside the frame. In a handoff a line
//             of the arriving act counts from the middle of the handoff on, one of the leaving act up to the middle.
//             A line that is typed out is read while it is typed: its time counts from when half of it is written.
//             A ticker is not asked: nobody is meant to read every value.
//   moving    is it held still, while it can be read, for as long as it takes to read? Still: no edge of its box moves
//             more than 0.05 px from one frame to the next. A line read while it drifts, creeps or breathes shimmers as
//             its edges cross pixels; one dragged along with the camera can be followed but not read. While a line is
//             being typed (until a quarter second after its last letter) its far end grows and a new letter may still be
//             settling, so then only its near edge and its top are compared: what is written must stay where it is
//             (a centred line that shifts with every letter does not). A ticker is not asked.
//   cut off   outside handoffs, is its box partly out of the frame (over 5 % of its width or height) for 0.3 s or more?
//   faint     is the contrast (WCAG) between its colour and the ground behind it under 3? The ground is the median
//             colour of a thin ring around the line's box, in one screenshot from the middle of its readable time.
//   covered   is a tenth or more of it under something that will lie over the film, for 0.3 s or more of the time it can
//             be read? What lies over it: the film's captions while one is shown (also when the platform is to show them:
//             `show: false`), whatever the film names in `covered`, and --cover. Captions themselves are not asked.
//
// What is approximate:
//   · Only text that is text is seen: fillText / strokeText on a canvas in the page, and text nodes. Text in a WebGL
//     act, on an offscreen canvas that is copied in, in an image, in SVG or made by CSS (::before) is not.
//   · Nothing is known about what covers a line: another layer, a canvas clip, an overflow, the opening of a handoff
//     that has not reached it yet. The middle-of-the-handoff rule stands in for the last of these.
//   · A box is the font's box (advance width, font ascent and descent), not the ink; after a rotation it is the
//     upright box around the turned one, so a turned line can count as cut off a little early.
//   · "Half its strength" is against the strongest the line ever gets, so a caption set in 40 % ink is not absent
//     all film long. What its paleness costs shows in the contrast, worked out for the line at its strongest.
//   · The size of HTML text is its computed font-size times the scale of the transforms above it (√|det|, so a turn
//     is not growth). CSS zoom and perspective are not followed.
//   · Glyphs are joined when they share font and colour and one starts where the other ends, with half an em of
//     play in the baseline (a letter still rising belongs to its word). Letters that arrive out of order or from
//     further away are lines of their own until they land, and a caret drawn as a character makes typing a ticker.
//   · Which act a line belongs to is read from the stage (lib/throughline.js gives each act one layer, in order).
//     On a page built otherwise the act is taken from the clock, and the handoff rule then withholds nothing.
//   · The ground is one ring in one frame: over a busy or moving ground, or in a tight pill, it can be read wrong.
//     A fill that is not a plain colour (a gradient, a pattern) is reported as unknown, never as faint.

import { existsSync, mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { args, open, fmt } from './shared.mjs';
import { decode } from './png.mjs';

/** The numbers every judgement rests on. Sizes are parts of the frame height, times are seconds. */
export const RULES = {
  headline: 0.03, body: 0.02,                 // em on screen / frame height
  base: 0.4, perChar: 0.06, perCJK: 0.17,     // time a line needs
  strength: 0.5,                              // readable from this part of its strongest opacity
  unseen: 0.05,                               // below this opacity a piece of text is not there at all
  edge: 0.05, cut: 0.3,                       // more than this part of a box outside the frame, for this long
  contrast: 3,
  still: 0.05,                                // px a box edge may move between frames and still be at rest
  cover: 0.1,                                 // this part of a line's box under a covered part of the frame
};

// ───────────────────────────────────────────────────────────── arithmetic (no browser)

const CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;
const bare = s => s.replace(/\s+/g, '');                 // what is compared: spaces are guessed when glyphs are joined
const tidy = s => s.replace(/\s+/g, ' ').trim();         // what is shown
const face = font => font.replace(/[\d.]+px(\/\S+)?/, '').replace(/\s+/g, ' ').trim();   // a font without its size
const median = list => { const s = [...list].sort((a, b) => a - b), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const hex = rgb => '#' + rgb.map(v => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, '0')).join('');

/** Seconds a reader needs for a line: a start, and a little for every character that is not a space. */
export function needs(text) {
  let s = RULES.base;
  for (const ch of text) if (/\S/.test(ch)) s += CJK.test(ch) ? RULES.perCJK : RULES.perChar;
  return s;
}

/** Is `after` the same line as `before` with more of it written? (typing: the old text is the start of the new) */
export const grows = (before, after) => bare(after).startsWith(bare(before));

/**
 * A colour as a canvas or a computed style gives it back → [r, g, b, alpha], or null when it is not a plain colour.
 * Both always answer in #rrggbb, rgb() or rgba(); anything else (color(), a gradient object) is left unknown.
 */
export function parseColor(s) {
  if (typeof s !== 'string') return null;
  s = s.trim().toLowerCase();
  let m = /^#([0-9a-f]+)$/.exec(s);
  if (m) {
    const h = m[1].length < 5 ? [...m[1]].map(c => c + c).join('') : m[1];
    if (h.length !== 6 && h.length !== 8) return null;
    const n = i => parseInt(h.slice(i, i + 2), 16);
    return [n(0), n(2), n(4), h.length === 8 ? n(6) / 255 : 1];
  }
  m = /^rgba?\(([^)]+)\)$/.exec(s);
  if (!m) return null;
  const p = m[1].split(/[\s,/]+/).filter(Boolean), part = (v, full) => (v.endsWith('%') ? parseFloat(v) / 100 * full : parseFloat(v));
  const out = [part(p[0] || '', 255), part(p[1] || '', 255), part(p[2] || '', 255), p[3] === undefined ? 1 : part(p[3], 1)];
  return out.every(Number.isFinite) ? out : null;
}

/** Relative luminance of an sRGB colour (0 black … 1 white), and the WCAG contrast ratio of two (1 … 21). */
export function luminance([r, g, b]) {
  const lin = v => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}
export function contrast(a, b) {
  const la = luminance(a), lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

/** How much of a box is outside the frame: the larger of the parts of its width and of its height. gone = all of it. */
export function edge(box, W, H) {
  const w = Math.min(box[2], W) - Math.max(box[0], 0), h = Math.min(box[3], H) - Math.max(box[1], 0);
  if (!(w > 0 && h > 0)) return { off: 1, gone: true };
  return { off: Math.max(1 - w / (box[2] - box[0]), 1 - h / (box[3] - box[1])), gone: false };
}

/** The ground behind a box in a picture: the median, channel by channel, of a ring `ring` px wide one pixel clear of it. */
export function ground(img, box, ring = 3) {
  const x0 = Math.floor(box[0]) - 1, y0 = Math.floor(box[1]) - 1, x1 = Math.ceil(box[2]) + 1, y1 = Math.ceil(box[3]) + 1;
  const r = [], g = [], b = [];
  for (let y = Math.max(0, y0 - ring); y < Math.min(img.height, y1 + ring); y++)
    for (let x = Math.max(0, x0 - ring); x < Math.min(img.width, x1 + ring); x++) {
      if (y >= y0 && y < y1 && x >= x0 && x < x1) { x = x1 - 1; continue; }      // step over the box itself
      const i = (y * img.width + x) * 3;
      r.push(img.data[i]); g.push(img.data[i + 1]); b.push(img.data[i + 2]);
    }
  return r.length ? [median(r), median(g), median(b)] : null;
}

/**
 * The fillText / strokeText calls of one frame → the lines they make.
 * A call: { text, font, px, color, alpha, m: [a, b, c, d, e, f] to film px, x0, x1, y0, y1 in the call's own space,
 * and act, sheet, kind to keep apart what cannot be one line }.
 * Two calls are neighbours when they share font and colour and the second starts where the first ends: within
 * −0.35 … +0.65 em along the first one's baseline and half an em across it. That is loose on purpose — tracking,
 * a word space, a letter that is still rising into place — and it is measured on screen, so letters that are each
 * placed with their own translate() are joined as well. Opacity is not compared: the newest letter is usually paler.
 */
export function mergeGlyphs(calls) {
  const bits = [];
  for (const c of calls) {
    const col = parseColor(c.color), alpha = (c.alpha ?? 1) * (col ? col[3] : 1);
    if (!c.text || !(c.x1 > c.x0) || !(alpha >= RULES.unseen)) continue;
    const [a, b, k, d, e, f] = c.m, at = (x, y) => [a * x + k * y + e, b * x + d * y + f];
    const L = at(c.x0, c.y1), R = at(c.x1, c.y1), len = Math.hypot(R[0] - L[0], R[1] - L[1]);     // the bottom edge of the font box
    if (!(len > 0)) continue;
    bits.push({
      c, L, R, len, alpha, up: null, rgb: col && col.slice(0, 3),
      dir: [(R[0] - L[0]) / len, (R[1] - L[1]) / len], em: c.px * Math.sqrt(Math.abs(a * d - b * k)),
      corners: [L, R, at(c.x0, c.y0), at(c.x1, c.y0)],
      kin: [c.act, c.sheet, c.kind, c.font, col ? col.slice(0, 3).join() : c.color].join('|'),
    });
  }
  const top = b => { while (b.up) b = b.up; return b; };
  for (const i of bits) for (const j of bits) {
    if (i === j || i.kin !== j.kin || Math.abs(i.em - j.em) > 0.1 * i.em) continue;
    const gx = j.L[0] - i.R[0], gy = j.L[1] - i.R[1], along = gx * i.dir[0] + gy * i.dir[1], across = gy * i.dir[0] - gx * i.dir[1];
    const start = (j.L[0] - i.L[0]) * i.dir[0] + (j.L[1] - i.L[1]) * i.dir[1];
    // "starts past the middle of the first" keeps a glyph drawn twice on one spot from reading as two
    if (along < -0.35 * i.em || along > 0.65 * i.em || Math.abs(across) > 0.5 * i.em || start <= 0.5 * i.len) continue;
    const p = top(i), q = top(j);
    if (p !== q) q.up = p;
  }
  const sets = new Map();
  for (const b of bits) { const t = top(b); if (!sets.has(t)) sets.set(t, []); sets.get(t).push(b); }
  const lines = [];
  for (const set of sets.values()) {
    const d = set[0].dir, pos = b => b.L[0] * d[0] + b.L[1] * d[1];
    set.sort((p, q) => pos(p) - pos(q));
    let text = '', ink = 0, alpha = 0, em = 0, pieces = 0, prev = null;
    for (const b of set) {
      if (prev && b.c.text === prev.c.text && pos(b) - pos(prev) <= 0.5 * prev.len) continue;      // a letter drawn twice came in with its neighbours
      // a gap wider than tracking would leave was a space the act did not draw (a guess; spaces are never compared or timed)
      if (prev && pos(b) - pos(prev) - prev.len > 0.18 * b.em && !/\s$/.test(text) && !/^\s/.test(b.c.text)) text += ' ';
      text += b.c.text;
      const n = bare(b.c.text).length;
      ink += n; alpha += b.alpha * n; em += b.em; pieces++;
      prev = b;
    }
    if (!ink) continue;
    const xs = set.flatMap(b => b.corners.map(p => p[0])), ys = set.flatMap(b => b.corners.map(p => p[1]));
    lines.push({
      src: '2d', act: set[0].c.act ?? null, text: tidy(text), font: set[0].c.font, face: face(set[0].c.font),
      rgb: set[0].rgb, alpha: alpha / ink, em: em / pieces, pieces,
      box: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)],
    });
  }
  return lines;
}

/** The same words on the same spot twice in one frame (a fill and its outline, a glow pass) are one line: the stronger, or the later. */
export function distinct(lines) {
  const keep = [];
  for (const l of lines) {
    const twin = keep.findIndex(k => {
      if (bare(k.text) !== bare(l.text)) return false;
      const w = Math.min(k.box[2], l.box[2]) - Math.max(k.box[0], l.box[0]), h = Math.min(k.box[3], l.box[3]) - Math.max(k.box[1], l.box[1]);
      const area = b => (b[2] - b[0]) * (b[3] - b[1]);
      return w > 0 && h > 0 && w * h >= 0.7 * Math.min(area(k.box), area(l.box));
    });
    if (twin < 0) keep.push(l); else if (l.alpha >= keep[twin].alpha) keep[twin] = l;
  }
  return keep;
}

/** How far a line is from where it was: the least of what its left end, its middle and its right end moved (text can grow from any of them). */
function apart(p, q) {
  const d = (x0, x1) => Math.hypot(x1 - x0, q[3] - p[3]);
  return Math.min(d(p[0], q[0]), d((p[0] + p[2]) / 2, (q[0] + q[2]) / 2), d(p[2], q[2]));
}

/**
 * Lines frame by frame → tracks: one line followed for as long as it is there without a break.
 * frames[f] = the lines of frame f; moved[f] = how far the picture travelled since frame f − 1, in px.
 * A line carries on from the frame before when it is in the same act and typeface and, in this order of preference,
 *   says the same thing (wherever it now is — a line may fly),
 *   says more or less of the same thing in the same place (typing, deleting),
 *   says something else in the same place (a number counting; noted in `changes`).
 * "The same place" is loose: its box still touches the box it had, grown by what the picture moved since and by half
 * an em. A label that is pushed along by the number beside it has to stay itself, and so does a line under a moving camera.
 */
export function follow(frames, moved = []) {
  const tracks = [];
  let live = [];
  frames.forEach((lines, f) => {
    const reach = moved[f] || 0, pairs = [];
    for (const tr of live) for (const l of lines) {
      if (tr.kin !== `${l.src}|${l.act}|${l.face}`) continue;
      const was = bare(tr.last.text), is = bare(l.text), p = tr.last.box, q = l.box, r = reach + 0.5 * l.em + 2;
      const there = q[0] <= p[2] + r && q[2] >= p[0] - r && q[1] <= p[3] + r && q[3] >= p[1] - r;
      const how = was === is ? 0 : !there ? 3 : is.startsWith(was) || was.startsWith(is) ? 1 : 2;
      if (how < 3) pairs.push({ tr, l, how, d: apart(p, q) });
    }
    pairs.sort((p, q) => p.how - q.how || p.d - q.d);
    const taken = new Set(), next = [];
    const note = (tr, l) => { tr.at.push({ f, text: l.text, box: l.box, alpha: l.alpha, em: l.em, rgb: l.rgb }); tr.last = l; next.push(tr); };
    for (const p of pairs) {
      if (taken.has(p.tr) || taken.has(p.l)) continue;
      taken.add(p.tr).add(p.l);
      if (p.how === 2) p.tr.changes.push(p.tr.at.length);
      note(p.tr, p.l);
    }
    for (const l of lines) if (!taken.has(l)) {
      const tr = { kin: `${l.src}|${l.act}|${l.face}`, src: l.src, act: l.act, font: l.font, at: [], changes: [], last: null };
      tracks.push(tr); note(tr, l);
    }
    live = next;
  });
  return tracks;
}

/**
 * Tracks → lines. A track whose text was replaced again and again in quick succession (three times or more, half of
 * them within a quarter second of the one before) is a ticker and stays whole. Where the text was replaced once or
 * twice, or slowly, each thing it said is a line of its own: a placeholder and the sentence typed over it, a countdown.
 */
export function settle(tracks, fps) {
  const lines = [];
  for (const tr of tracks) {
    const gaps = tr.changes.slice(1).map((c, i) => (tr.at[c].f - tr.at[tr.changes[i]].f) / fps);
    const ticker = tr.changes.length >= 3 && median(gaps) <= 0.25;
    let from = 0;
    for (const to of [...(ticker ? [] : tr.changes), tr.at.length]) {
      lines.push({ src: tr.src, act: tr.act, font: tr.font, ticker, forms: ticker ? tr.changes.length + 1 : 1, at: tr.at.slice(from, to) });
      from = to;
    }
  }
  return lines;
}

/**
 * One line, measured and judged for size, time and place (contrast needs a picture and comes later).
 * film = { fps, width, height, acts, handoffs }; handoff j is taken to lead from act j to act j + 1.
 */
export function judge(line, film) {
  const { fps, width: W, height: H } = film, at = line.at, time = s => s.f / fps, hands = film.handoffs || [];
  const hand = t => hands.findIndex(h => t >= h.t0 - 1e-9 && t <= h.t1 + 1e-9);
  // in a handoff, the arriving act counts from the middle on and the leaving act up to it
  const counts = s => {
    const j = hand(time(s));
    if (j < 0 || line.act == null) return true;
    const mid = (hands[j].t0 + hands[j].t1) / 2;
    return line.act === j + 1 ? time(s) >= mid - 1e-9 : line.act === j ? time(s) <= mid + 1e-9 : true;
  };
  const peak = Math.max(...at.map(s => s.alpha));
  const text = line.ticker ? at[at.length - 1].text : at.reduce((best, s) => (bare(s.text).length >= bare(best).length ? s.text : best), '');
  const whole = bare(text).length, calm = at.filter(s => hand(time(s)) < 0);
  // written piece by piece (four lengths or more): the reader follows the writing, so half of it is enough to start the clock
  const typed = !line.ticker && new Set(at.map(s => bare(s.text).length)).size >= 4, enough = typed ? whole / 2 : whole;
  const em = median((calm.length ? calm : at).map(s => s.em)), caption = line.act === -1;      // -1: the film's own captions
  const cls = caption ? 'caption' : em >= RULES.headline * H - 1e-6 ? 'headline' : em >= RULES.body * H - 1e-6 ? 'body' : 'fine';
  const good = at.filter(s => (line.ticker || bare(s.text).length >= enough) && s.alpha >= RULES.strength * peak - 1e-9 && edge(s.box, W, H).off <= RULES.edge && counts(s));
  const cut = calm.filter(s => { const e = edge(s.box, W, H); return e.off > RULES.edge && !e.gone; }).length / fps;
  // where to look at it for its ground: the middle of the time it can be read, outside a handoff if there is such a time
  const quiet = good.filter(s => hand(time(s)) < 0), pick = quiet.length ? quiet : good.length ? good : at, look = pick[(pick.length - 1) >> 1];
  const clock = t => { const j = hand(t); return j >= 0 ? (t < (hands[j].t0 + hands[j].t1) / 2 ? j : j + 1) : Math.max(0, (film.acts || []).findLastIndex(a => t >= a.t0)); };
  const act = line.act ?? clock(time(at[0])), readable = good.length / fps, need = needs(text), flags = [];
  // the longest run of readable frames in which what is written stays where it is
  let held = good.length ? 1 : 0, grew = -Infinity;
  for (let i = 1, run = 1; i < good.length; i++) {
    const p = good[i - 1], q = good[i];
    if (bare(q.text).length > bare(p.text).length) grew = q.f;
    const edges = (q.f - grew) / fps <= 0.25 ? [0, 1] : [0, 1, 2, 3];     // still being typed: only the near edge and the top
    const still = q.f === p.f + 1 && edges.every(k => Math.abs(q.box[k] - p.box[k]) <= RULES.still);
    run = still ? run + 1 : 1; held = Math.max(held, run);
  }
  held /= fps;
  if (cls !== 'fine') {
    if (!line.ticker && readable < need - 1e-9) flags.push('brief');
    if (!line.ticker && readable >= need - 1e-9 && held < need - 1e-9) flags.push('moving');
    if (cut >= RULES.cut - 1e-9) flags.push('cut off');
  }
  // under something that will lie over the film, while it can be read
  const share = (b, z) => {
    const w = Math.min(b[2], z[2]) - Math.max(b[0], z[0]), h = Math.min(b[3], z[3]) - Math.max(b[1], z[1]);
    return w > 0 && h > 0 ? (w * h) / Math.max(1e-9, (b[2] - b[0]) * (b[3] - b[1])) : 0;
  };
  const under = caption || cls === 'fine' ? [] : (film.covered || []).filter(z => good.filter(s => share(s.box, z.box) >= RULES.cover
    && (!z.when || z.when.some(([a, b]) => time(s) >= a && time(s) < b))).length / fps >= RULES.cut - 1e-9).map(z => z.name);
  if (under.length) flags.push('covered');
  return {
    t: time(at[0]), until: (at[at.length - 1].f + 1) / fps, act: caption ? 'captions' : film.acts?.[act]?.name ?? String(act), actIndex: act, src: line.src,
    class: cls, ticker: line.ticker, typed, forms: line.forms, text, px: em, font: line.font, color: look.rgb ? hex(look.rgb) : null, opacity: peak,
    onScreen: at.length / fps, readable, needs: need, held, cut, under, contrast: null, ground: null, flags,
    look: { t: time(look), box: look.box, rgb: look.rgb },
  };
}

// ───────────────────────────────────────────────────────────── in the page

/**
 * Runs in the film's page (it is sent there as source, so it may use nothing from this file).
 * Leaves window.__read.frame(t, before): seek to t and say what text is on screen then, in film pixels.
 */
function instrument(W, nActs) {
  if (window.__read) return true;
  const R = window.__read = { on: false, calls: [] };
  const proto = CanvasRenderingContext2D.prototype;
  for (const name of ['fillText', 'strokeText']) {
    const real = proto[name];
    proto[name] = function (text, x, y, max) {
      if (R.on) try {
        const s = String(text), paint = name === 'fillText' ? this.fillStyle : this.strokeStyle, m = this.getTransform(), tm = this.measureText(s);
        // the box: advance width placed by textAlign, font ascent and descent placed by textBaseline (the metrics are already measured from it)
        const w = max !== undefined && tm.width > max ? +max : tm.width, al = this.textAlign, rtl = this.direction === 'rtl';
        const left = al === 'center' ? x - w / 2 : al === 'right' || al === (rtl ? 'start' : 'end') ? x - w : x;
        R.calls.push({
          canvas: this.canvas, kind: name === 'fillText' ? 'fill' : 'stroke', text: s, font: this.font, px: parseFloat((/([\d.]+)px/.exec(this.font) || [])[1]) || 10,
          color: typeof paint === 'string' ? paint : null, alpha: this.globalAlpha,
          m: [m.a, m.b, m.c, m.d, m.e, m.f], x0: left, x1: left + w, y0: y - tm.fontBoundingBoxAscent, y1: y + tm.fontBoundingBoxDescent,
        });
      } catch { /* text that cannot be measured is text that is not reported; the film still draws it */ }
      return real.apply(this, arguments);
    };
  }

  R.frame = (t, before) => {
    const tl = window.throughline;
    const moved = before === null || typeof tl.travel !== 'function' ? 0 : tl.travel(before, t);     // asked first: asking can pose an HTML act elsewhere
    R.calls = []; R.on = true;
    try { tl.seek(t); } finally { R.on = false; }

    // film pixels: the stage may be scaled to fit the window
    const stage = document.querySelector('.tl-stage'), root = stage || document.body, sr = root.getBoundingClientRect();
    const k = stage && sr.width ? sr.width / W : 1, ox = stage ? sr.left : 0, oy = stage ? sr.top : 0;
    // whose text: the stage holds one layer for each act, in order, and the thread's canvas on top
    const kids = stage ? [...stage.children].filter(c => !c.classList.contains('tl-captions')) : [];
    const layers = kids.length === nActs + 1 ? kids : null;
    const actOf = node => {
      if (!layers) return null;
      let p = node;
      while (p && p.parentElement !== stage) p = p.parentElement;
      const i = p ? layers.indexOf(p) : -1;
      return i >= 0 && i < nActs ? i : null;
    };
    const opacity = new Map(), scale = new Map();
    const opacityOf = el => {
      if (!el) return 1;
      let v = opacity.get(el);
      if (v === undefined) { v = (parseFloat(getComputedStyle(el).opacity) || 0) * (el === root ? 1 : opacityOf(el.parentElement)); opacity.set(el, v); }
      return v;
    };
    // how much the transforms between a node and the stage enlarge it: √|det| of each, so a turn is not growth
    const scaleOf = el => {
      if (!el || el === root) return 1;
      let v = scale.get(el);
      if (v === undefined) {
        const cs = getComputedStyle(el);
        v = 1;
        if (cs.transform && cs.transform !== 'none') { const q = new DOMMatrixReadOnly(cs.transform); v *= Math.sqrt(Math.abs(q.a * q.d - q.b * q.c)); }
        if (cs.scale && cs.scale !== 'none') { const p = cs.scale.split(' ').map(parseFloat); v *= Math.sqrt(Math.abs(p[0] * (p[1] ?? p[0]))); }
        v *= scaleOf(el.parentElement);
        scale.set(el, v);
      }
      return v;
    };

    // canvas text: from the canvas's own pixels to film pixels, by where the canvas lies on the stage
    const sheets = new Map(), calls = [];
    for (const c of R.calls) {
      let s = sheets.get(c.canvas);
      if (s === undefined) {
        const cv = c.canvas;
        s = null;
        if (cv.isConnected && root.contains(cv) && cv.width && cv.height && getComputedStyle(cv).visibility === 'visible') {
          const r = cv.getBoundingClientRect();
          s = { id: sheets.size, act: cv.classList.contains('tl-captions') ? -1 : actOf(cv), sx: r.width / cv.width / k, sy: r.height / cv.height / k, tx: (r.left - ox) / k, ty: (r.top - oy) / k, alpha: opacityOf(cv) };
        }
        sheets.set(cv, s);
      }
      if (!s) continue;
      const m = c.m;
      calls.push({
        sheet: s.id, act: s.act, kind: c.kind, text: c.text, font: c.font, px: c.px, color: c.color, alpha: c.alpha * s.alpha,
        m: [m[0] * s.sx, m[1] * s.sy, m[2] * s.sx, m[3] * s.sy, m[4] * s.sx + s.tx, m[5] * s.sy + s.ty], x0: c.x0, x1: c.x1, y0: c.y0, y1: c.y1,
      });
    }

    // HTML text: every text node that shows, one entry for each line it is set on
    const dom = [], walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT), range = document.createRange();
    for (let n = walk.nextNode(); n; n = walk.nextNode()) {
      const el = n.parentElement;
      if (!el || !/\S/.test(n.data)) continue;
      const cs = getComputedStyle(el), alpha = opacityOf(el);
      if (cs.visibility !== 'visible' || alpha < 0.05) continue;
      // The lines a node is set on. A browser gives one box for each line a range touches, and after a transform the
      // upright box around the turned one — so two lines of a turned paragraph overlap. Lines are therefore told apart
      // by counting boxes as the range grows, which no transform changes, never by where the boxes lie.
      // (One box a line is assumed; ::first-letter and mixed-direction text break that and read as extra lines.)
      const boxes = () => { let c = 0; for (const q of range.getClientRects()) if (q.width > 0 && q.height > 0) c++; return c; };
      range.selectNodeContents(n);
      const all = boxes(), rows = [];
      if (!all) continue;
      if (all > 1) for (let i = 1, from = 0, seen = 0; i <= n.data.length; i++) {
        range.setStart(n, 0); range.setEnd(n, i);
        const c = boxes();
        if (c > seen) { if (seen) { rows.push([from, i - 1]); from = i - 1; } seen = c; }
        if (i === n.data.length) rows.push([from, i]);
      } else rows.push([0, n.data.length]);
      // a fill that is a picture clipped to the letters is not a plain colour
      const clipped = (cs.webkitBackgroundClip || cs.backgroundClip || '').includes('text');
      const px = parseFloat(cs.fontSize) || 0, change = cs.textTransform, act = actOf(el), em = px * scaleOf(el);
      for (const [from, to] of rows) {
        const said = n.data.slice(from, to), text = change === 'uppercase' ? said.toUpperCase() : change === 'lowercase' ? said.toLowerCase() : said;
        range.setStart(n, from); range.setEnd(n, to);
        const r = range.getBoundingClientRect();
        if (!/\S/.test(text) || !(r.width > 0 && r.height > 0)) continue;
        dom.push({
          act, text, font: `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`, px, em, alpha,
          color: clipped ? null : (cs.webkitTextFillColor || cs.color),
          box: [(r.left - ox) / k, (r.top - oy) / k, (r.right - ox) / k, (r.bottom - oy) / k],
        });
      }
    }
    return { moved, calls, dom };
  };
  return true;
}

// ───────────────────────────────────────────────────────────── the whole film

/**
 * Watch a film and report on its text.
 * → { film, duration, fps, width, height, rules, lines: [...], finePrint, flagged, unseen: [names of WebGL acts] }
 * The path may carry a query (film.html?mode=slides).
 */
export async function read(path, { query = {}, tmp, progress, cover = [] } = {}) {
  let file = path;
  if (!existsSync(resolve(file)) && file.includes('?')) {
    const q = file.indexOf('?');
    query = { ...Object.fromEntries(new URLSearchParams(file.slice(q + 1))), ...query };
    file = file.slice(0, q);
  }
  const { browser, page, film } = await open(file, { query, tmp });
  film.covered = [...film.covered, ...cover.map((b, i) => ({ name: `cover ${i + 1}`, box: [b[0] * film.width, b[1] * film.height, b[2] * film.width, b[3] * film.height] }))];
  try {
    await page.eval(`(${instrument})(${film.width}, ${film.acts.length})`);
    const n = Math.max(1, Math.round(film.duration * film.fps)), frames = [], moved = [];
    for (let i = 0; i < n; i++) {
      const got = await page.eval(`__read.frame(${i / film.fps}, ${i ? (i - 1) / film.fps : null})`);
      const html = got.dom.map(d => {
        const col = parseColor(d.color);
        return { src: 'dom', act: d.act, text: tidy(d.text), font: d.font, face: face(d.font), rgb: col && col.slice(0, 3), alpha: d.alpha * (col ? col[3] : 1), em: d.em, box: d.box, pieces: 1 };
      }).filter(l => l.alpha >= RULES.unseen);
      frames.push(distinct([...mergeGlyphs(got.calls), ...html]));
      moved.push(got.moved);
      if (progress) progress(i + 1, n);
    }
    const lines = settle(follow(frames, moved), film.fps).map(l => judge(l, film));
    lines.sort((a, b) => a.t - b.t || a.look.box[1] - b.look.box[1] || a.look.box[0] - b.look.box[0]);

    // contrast: one picture for each instant at which some line is to be looked at
    const looks = new Map();
    for (const l of lines) if (l.class !== 'fine' && l.look.rgb) { if (!looks.has(l.look.t)) looks.set(l.look.t, []); looks.get(l.look.t).push(l); }
    for (const [t, group] of looks) {
      await page.eval(`throughline.seek(${t})`);
      const img = decode(await page.shot()), k = img.width / film.width;
      for (const l of group) {
        const g = ground(img, l.look.box.map(v => v * k), Math.max(3, Math.round(0.12 * l.px * k)));
        if (!g) continue;
        const a = Math.min(1, l.opacity), ink = l.look.rgb.map((v, i) => v * a + g[i] * (1 - a));      // the line at its strongest, over that ground
        l.contrast = contrast(ink, g); l.ground = hex(g);
        if (l.contrast < RULES.contrast) l.flags.push('faint');
      }
    }
    for (const l of lines) { l.box = l.look.box.map(v => +v.toFixed(1)); l.lookedAt = l.look.t; delete l.look; }
    return {
      film: path, duration: film.duration, fps: film.fps, width: film.width, height: film.height, rules: RULES, covered: film.covered,
      lines, finePrint: lines.filter(l => l.class === 'fine').length, flagged: lines.filter(l => l.flags.length).length,
      unseen: film.acts.filter(a => a.kind === 'gl').map(a => a.name), errors: page.errors,
    };
  } finally { await browser.close(); }
}

/** The report as a table: one row for every headline and body line, then the count of fine print and one sentence. */
export function table(report) {
  const rows = report.lines.filter(l => l.class !== 'fine'), short = s => { const c = [...s]; return c.length > 40 ? c.slice(0, 39).join('') + '…' : s; };
  const wa = Math.max(3, ...rows.map(l => l.act.length)), wf = Math.max(5, ...rows.map(l => l.flags.join(', ').length));
  // "readable" is the time that is judged (see brief, above); how long a line is there at all is onScreen in the JSON
  const out = rows.length ? [`${'s'.padStart(7)}  ${'act'.padEnd(wa)}  ${'class'.padEnd(8)}  ${'px'.padStart(4)}  ${'readable'.padStart(8)}  ${'held'.padStart(5)}  ${'needs'.padStart(6)}  ${'contrast'.padStart(8)}  ${'flags'.padEnd(wf)}  text`] : [];
  for (const l of rows) {
    out.push(`${fmt(l.t).padStart(7)}  ${l.act.padEnd(wa)}  ${l.class.padEnd(8)}  ${String(Math.round(l.px)).padStart(4)}  ${fmt(l.readable).padStart(8)}  ${fmt(l.held).padStart(5)}  ${(l.ticker ? '–' : fmt(l.needs)).padStart(6)}  ${(l.contrast === null ? '?' : fmt(l.contrast, 1)).padStart(8)}  ${l.flags.join(', ').padEnd(wf)}  ${short(l.text)}${l.ticker ? `  (ticker, ${l.forms} values)` : ''}`);
  }
  const count = f => rows.filter(l => l.flags.includes(f)).length, bad = rows.filter(l => l.flags.length).length;
  const why = ['brief', 'moving', 'cut off', 'faint', 'covered'].filter(count).map(f => `${count(f)} ${f}`).join(', '), blind = rows.filter(l => l.contrast === null).length;
  if (rows.length) out.push('');
  out.push(`${report.finePrint} fine-print ${report.finePrint === 1 ? 'line' : 'lines'} (under ${Math.round(RULES.body * report.height)} px on screen; counted, not judged)`);
  out.push((rows.length ? `${rows.length} ${rows.length === 1 ? 'line' : 'lines'} to read in ${fmt(report.duration, 1)} s: ${bad ? `${bad} flagged (${why})` : 'all of them can be read'}` : `No headline or body text in ${fmt(report.duration, 1)} s`)
    + (blind ? ` · contrast unknown for ${blind}` : '')
    + (report.unseen.length ? ` · text inside WebGL acts (${report.unseen.join(', ')}) is not seen` : ''));
  return out.join('\n');
}

// ───────────────────────────────────────────────────────────── the command line (not when imported)

if (process.argv[1] && existsSync(process.argv[1]) && realpathSync(resolve(process.argv[1])) === fileURLToPath(import.meta.url)) {
  const a = args(), film = a._[0] || (typeof a.strict === 'string' ? a.strict : undefined);      // "--strict film.html" reads as a value
  if (!film) { console.error('usage: node tools/read.mjs <film.html> [--json report.json] [--strict] [--cover x0,y0,x1,y1] [--tmp dir]'); process.exit(2); }
  const tty = process.stdout.isTTY && a.json !== true;
  const cover = typeof a.cover === 'string' ? a.cover.split(';').map(b => b.split(',').map(Number)).filter(b => b.length === 4 && b.every(Number.isFinite)) : [];
  const report = await read(film, { tmp: a.tmp, cover, progress: (i, n) => { if (tty && i % 30 === 0) process.stdout.write(`\r  reading frames ${i}/${n}`); } });
  if (tty) process.stdout.write('\r' + ' '.repeat(40) + '\r');
  if (report.errors.length) console.error(`the page reported errors while it was read:\n  ${report.errors.join('\n  ')}`);
  if (a.json === true) console.log(JSON.stringify(report, null, 2));
  else {
    if (a.json) { const out = resolve(a.json); mkdirSync(dirname(out), { recursive: true }); writeFileSync(out, JSON.stringify(report, null, 2) + '\n'); }
    console.log(table(report) + (a.json ? `\nwritten to ${resolve(a.json)}` : ''));
  }
  process.exit(a.strict && report.flagged ? 1 : 0);
}

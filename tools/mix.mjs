#!/usr/bin/env node
// mix — the film's score, as one sound file.
//
//   node tools/mix.mjs films/sound/film.html --out out/sound.wav           the mix, and what was measured in it
//   node tools/mix.mjs films/sound/film.html --out out/sound.wav --onto out/sound.mp4 --video out/sound-with-sound.mp4
//                                                                          …and laid onto a finished render, which is not redone
//   options: --json (the report on stdout)   --rate 48000
//
// The score is part of the film (`sound` in TL.film): sounds are put on the film's own cues, not on times, so when an
// act is lengthened or a handoff moves, every sound on it moves too. A score looks like this:
//
//   sound: {
//     music: { src: 'music/bed.m4a', at: 0, from: 0, gain: -18, fade: [0.5, 2], dips: [[4.2, 6.0, -8]], map: 'music/bed.map.json' },
//     cues: [
//       { on: 'key', src: ['sounds/key-1.wav', 'sounds/key-2.wav'], gain: -20 },      // every cue of that kind
//       { on: 'land', src: 'sounds/whoosh.wav', gain: -12, lead: 0.18 },              // starts 0.18 s early, to arrive on it
//       { on: 'prompt:press', src: 'sounds/press.wav', gain: -10 },                   // one act's cue only
//       { on: '*', min: 0.9, src: 'sounds/thump.wav', gain: -14, pan: 0 },            // anything strong, in the middle
//     ],
//   }
//
//   on     a cue kind, act:kind, or * for any                 src    a file, or several taken in turn (no two hits alike)
//   gain   dB at full strength; a cue's strength scales it   lead   seconds the sound starts before its cue
//   min    leave out cues weaker than this (max: stronger)    pan    how far a sound follows the thread across (0…1, 0.6)
//   music  at: film time the track starts · from: seconds into the track, or 'bar' for the map's first bar line
//          gain · fade [in, out] · dips [[t0, t1, dB]] (quieter for a while, under something that must be heard)
//          map: a tempo map from tools/music.mjs, so the handoffs can be measured against its bar lines and beats
//   loudness  the integrated loudness to bring the whole mix to, in LUFS (−16 is a fair choice for the web); the mix is
//          turned up or down as a whole, never squeezed, so a peak may keep it from getting there (that is said)
//
// Paths are relative to the film's folder. What is measured, so that what cannot be heard on a laptop is found anyway:
//   lockstep  four or more hits of one sound in a row, less than 0.12 s apart and evenly spaced: the ear hears a buzz
//             or a tone, not hits. Give the rule several files, thin it with min, or let the act space its cues unevenly.
//   buried    a hit more than 12 dB under everything else, in the 60 ms in which it is loudest: in the mix and unheard.
//   clipped   the mix went past full scale: it is turned down as a whole to −1 dBFS, and that is said.
//   loudness  integrated loudness (ITU-R BS.1770, LUFS) and peak. Platforms play films at about −14 to −16 LUFS.
//   bars      with a music map: how far each handoff lands from the nearest bar line, and begins from the nearest beat.
// And each file is looked up in the film's sources.json (tools/sources.mjs): one that is not listed is named.

import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { args, open, fmt, split } from './shared.mjs';
import { decode, writeWav, dB } from './audio.mjs';
import { audit, scored } from './sources.mjs';

export const RULES = { lockstep: { count: 4, gap: 0.12, even: 0.1 }, buried: { below: 12, window: 0.06, within: 1.5 }, ceiling: -1 };
const amp = db => 10 ** (db / 20);

/** Which cues a rule takes, in order. */
export function matches(rule, cues) {
  const on = String(rule.on || '*'), [act, kind] = on.includes(':') ? on.split(':') : [null, on];
  return cues.filter(c => (kind === '*' || c.kind === kind) && (!act || c.act === act) && c.strength >= (rule.min ?? 0) && c.strength <= (rule.max ?? Infinity));
}

/** The placements a score makes: [{ t, src, gain (linear), pan (−1…1), rule, cue }]. */
export function place(sound, cues) {
  const out = [];
  (sound?.cues || []).forEach((rule, r) => {
    const srcs = [].concat(rule.src || []);
    if (!srcs.length) return;
    matches(rule, cues).forEach((c, i) => out.push({
      t: c.t - (rule.lead || 0), src: srcs[i % srcs.length], gain: amp(rule.gain ?? -12) * (c.strength ?? 1),
      pan: Math.max(-1, Math.min(1, (c.x || 0) * (rule.pan ?? 0.6))), rule: r, cue: { t: c.t, kind: c.kind, act: c.act },
    }));
  });
  return out.sort((p, q) => p.t - q.t);
}

/** Runs of one sound hit evenly and fast: → [{ src, from, to, n, every }]. */
export function lockstep(placements, { count, gap, even } = RULES.lockstep) {
  const out = [], by = new Map();
  for (const p of placements) { if (!by.has(p.src)) by.set(p.src, []); by.get(p.src).push(p); }
  for (const [src, list] of by) {
    let i = 0;
    while (i < list.length - 1) {
      let j = i + 1;
      const d0 = list[j].t - list[i].t;
      if (d0 >= gap || d0 <= 0) { i++; continue; }
      while (j + 1 < list.length) { const d = list[j + 1].t - list[j].t; if (d >= gap || Math.abs(d - d0) > even * d0) break; j++; }
      if (j - i + 1 >= count) out.push({ src, from: list[i].t, to: list[j].t, n: j - i + 1, every: +((list[j].t - list[i].t) / (j - i)).toFixed(4) });
      i = j;
    }
  }
  return out.sort((p, q) => p.from - q.from);
}

/** Integrated loudness (ITU-R BS.1770-4), for 48 kHz: K-weighting, 400 ms blocks, absolute and relative gates. */
export function lufs(channels, rate) {
  if (rate !== 48000) throw new Error('loudness is measured at 48 kHz');
  const stages = [[[1.53512485958697, -2.69169618940638, 1.19839281085285], [-1.69065929318241, 0.73248077421585]],
    [[1, -2, 1], [-1.99004745483398, 0.99007225036621]]];
  const weighted = channels.map(x => {
    let y = x;
    for (const [[b0, b1, b2], [a1, a2]] of stages) {
      const z = new Float64Array(y.length);
      let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
      for (let n = 0; n < y.length; n++) { const v = b0 * y[n] + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2; x2 = x1; x1 = y[n]; y2 = y1; y1 = v; z[n] = v; }
      y = z;
    }
    return y;
  });
  const block = Math.round(0.4 * rate), hop = Math.round(0.1 * rate), z = [];
  for (let s = 0; s + block <= weighted[0].length; s += hop) {
    let sum = 0;
    for (const w of weighted) { let e = 0; for (let n = s; n < s + block; n++) e += w[n] * w[n]; sum += e / block; }
    z.push(sum);
  }
  const L = e => -0.691 + 10 * Math.log10(e), mean = list => list.reduce((p, q) => p + q, 0) / list.length;
  const loud = z.filter(e => L(e) > -70);
  if (!loud.length) return -Infinity;
  const rel = L(mean(loud)) - 10, gated = loud.filter(e => L(e) > rel);
  return L(mean(gated));
}

/** Seconds from each handoff's landing to the nearest bar line of a music map, and from its start to the nearest beat. */
export function againstBars(handoffs, map, at = 0) {
  const place = list => list.map(t => t + at - (map.from || 0));
  const bars = place((map.bars || []).map(b => b.t)), beats = place(map.beats || []);
  const off = (list, t) => +(t - list.reduce((best, b) => (Math.abs(b - t) < Math.abs(best - t) ? b : best), Infinity)).toFixed(3);
  return handoffs.map(h => ({ from: h.from, to: h.to, start: off(beats.length ? beats : bars, h.t0), land: off(bars, h.t1) }));
}

/** Score → { rate, channels: [L, R], report }. `film` is what the page publishes; `dir` the film's folder. */
export async function mix(film, cues, dir, { rate = 48000 } = {}) {
  const sound = film.sound;
  if (!sound) throw new Error('this film has no score: add `sound` to TL.film (see the top of tools/mix.mjs)');
  const n = Math.ceil(film.duration * rate), L = new Float32Array(n), R = new Float32Array(n);
  const cache = new Map(), load = async src => {
    if (!cache.has(src)) {
      const file = resolve(dir, src);
      if (!existsSync(file)) throw new Error(`the score names ${src}, and there is no such file in ${dir}`);
      cache.set(src, await decode(file, { rate, channels: 2 }));
    }
    return cache.get(src);
  };
  const report = { duration: film.duration, rate, placements: 0, music: null, lockstep: [], buried: [], clipped: null, lufs: null, peak: null, loudness: null, bars: null, unlisted: [] };

  // music first, so each hit can be measured against it
  const m = sound.music;
  if (m && m.src) {
    const mapFile = m.map ? resolve(dir, m.map) : null, map = mapFile && existsSync(mapFile) ? JSON.parse(readFileSync(mapFile, 'utf8')) : null;
    if (m.from === 'bar' && !map) throw new Error(`the music is to start from its first bar line, and there is no map${m.map ? ` at ${m.map}` : ''} to say where that is (node tools/music.mjs ${m.src} --out …)`);
    const track = await load(m.src), at = m.at || 0, from = m.from === 'bar' ? map.downbeat : m.from || 0, g = amp(m.gain ?? -18);
    const [fin, fout] = [].concat(m.fade ?? [0.5, 1.5]).concat([1.5]).slice(0, 2);
    const end = Math.min(film.duration, at + track.duration - from);
    const gainAt = t => {
      let k = g * Math.min(1, fin > 0 ? (t - at) / fin : 1, fout > 0 ? (end - t) / fout : 1);
      for (const [t0, t1, d] of m.dips || []) {
        const ramp = 0.25, depth = 1 - amp(d);
        const into = Math.min(1, Math.max(0, (t - t0 + ramp) / ramp), Math.max(0, (t1 + ramp - t) / ramp));
        k *= 1 - depth * into;
      }
      return Math.max(0, k);
    };
    for (let i = Math.max(0, Math.round(at * rate)); i < Math.min(n, Math.round(end * rate)); i++) {
      const j = i - Math.round(at * rate) + Math.round(from * rate), k = gainAt(i / rate);
      L[i] += track.channels[0][j] * k; R[i] += track.channels[1][j] * k;
    }
    report.music = { src: m.src, at, from, until: +end.toFixed(3) };
    if (m.map) report.bars = map ? againstBars(film.handoffs, { ...map, from }, at) : { missing: m.map };
  }

  // hits, each kept apart for a moment so it can be measured against the rest
  const placements = place(sound, cues), own = [];
  for (const p of placements) {
    const s = await load(p.src), start = Math.round(p.t * rate), th = (p.pan + 1) * Math.PI / 4, gl = Math.cos(th) * Math.SQRT2 * p.gain, gr = Math.sin(th) * Math.SQRT2 * p.gain;
    const w = Math.min(s.channels[0].length, Math.round(RULES.buried.within * rate)), mine = [new Float32Array(w), new Float32Array(w)];
    for (let j = 0; j < s.channels[0].length; j++) {
      const i = start + j;
      if (i < 0) continue;
      if (i >= n) break;
      const l = s.channels[0][j] * gl, r = s.channels[1][j] * gr;
      L[i] += l; R[i] += r;
      if (j < w) { mine[0][j] = l; mine[1][j] = r; }
    }
    own.push({ p, start, mine });
  }
  report.placements = placements.length;
  report.lockstep = lockstep(placements);
  // a hit is heard where it is loudest (a whoosh swells; a click is over in a moment): find that window, then compare
  const win = Math.round(RULES.buried.window * rate), hop = Math.round(0.01 * rate);
  for (const { p, start, mine } of own) {
    let best = -1, at = 0;
    for (let a = 0; a + win <= Math.max(win, mine[0].length); a += hop) {
      let e = 0;
      for (let j = a; j < Math.min(a + win, mine[0].length); j++) e += mine[0][j] ** 2 + mine[1][j] ** 2;
      if (e > best) { best = e; at = a; }
    }
    let me = 0, rest = 0, k = 0;
    for (let j = at; j < Math.min(at + win, mine[0].length); j++) {
      const i = start + j;
      if (i < 0 || i >= n) continue;
      me += mine[0][j] ** 2 + mine[1][j] ** 2;
      rest += (L[i] - mine[0][j]) ** 2 + (R[i] - mine[1][j]) ** 2; k++;
    }
    if (!k || rest / k < amp(-60) ** 2) continue;
    const under = dB(Math.sqrt(rest / k)) - dB(Math.sqrt(me / k));
    if (under > RULES.buried.below) report.buried.push({ t: +p.t.toFixed(3), src: p.src, cue: p.cue.kind, under: +under.toFixed(1) });
  }

  // brought to the loudness asked for, as a whole
  if (typeof sound.loudness === 'number' && rate === 48000) {
    const before = lufs([L, R], rate);
    if (Number.isFinite(before)) {
      const k = amp(sound.loudness - before);
      for (let i = 0; i < n; i++) { L[i] *= k; R[i] *= k; }
      report.loudness = { target: sound.loudness, was: +before.toFixed(1), by: +dB(k).toFixed(2) };
    }
  }

  // the whole: never past full scale; its loudness
  let top = 0, topAt = 0;
  for (let i = 0; i < n; i++) { const v = Math.max(Math.abs(L[i]), Math.abs(R[i])); if (v > top) { top = v; topAt = i; } }
  // what is sounding at the peak: the hit that began last before it, if one is still ringing
  const hitAt = placements.filter(p => p.t * rate <= topAt).pop();
  if (dB(top) > RULES.ceiling) {
    const k = amp(RULES.ceiling) / top;
    for (let i = 0; i < n; i++) { L[i] *= k; R[i] *= k; }
    report.clipped = { peak: +dB(top).toFixed(2), turnedDown: +dB(k).toFixed(2), at: +(topAt / rate).toFixed(3), hit: hitAt && topAt / rate - hitAt.t < 1.5 ? `${hitAt.cue.kind} (${hitAt.src})` : null };
    top = amp(RULES.ceiling);
  }
  // a short fade at the very end, so the last frame does not end on a click
  for (let i = Math.max(0, n - Math.round(0.02 * rate)), m0 = i; i < n; i++) { const k = (n - i) / (n - m0); L[i] *= k; R[i] *= k; }
  report.peak = +dB(top).toFixed(2);
  report.lufs = rate === 48000 ? +lufs([L, R], rate).toFixed(1) : null;
  const seen = new Set();
  report.unlisted = audit(dir, scored(sound).filter(u => !seen.has(u.path) && seen.add(u.path))).filter(r => !r.listed || r.changed).map(r => ({ path: r.path, changed: r.changed }));
  return { rate, channels: [L, R], report };
}

function run(cmd, argv) {
  return new Promise((done, fail) => {
    const p = spawn(cmd, argv, { stdio: ['ignore', 'ignore', 'pipe'] });
    let err = '';
    p.stderr.on('data', d => { err += d; });
    p.on('error', e => fail(new Error(`${cmd}: ${e.message}`)));
    p.on('exit', code => (code === 0 ? done() : fail(new Error(`${cmd} failed:\n${err}`))));
  });
}

/** Put a sound file onto a finished video: the picture is copied, not encoded again. */
export async function lay(video, audio, out) {
  mkdirSync(dirname(resolve(out)), { recursive: true });
  await run('ffmpeg', ['-loglevel', 'error', '-y', '-i', resolve(video), '-i', resolve(audio), '-map', '0:v', '-map', '1:a', '-c:v', 'copy', '-c:a', 'aac', '-b:a', '192k', '-shortest', '-movflags', '+faststart', resolve(out)]);
}

// ───────────────────────────────────────────────────────────── the command line (not when imported)

if (process.argv[1] && existsSync(process.argv[1]) && realpathSync(resolve(process.argv[1])) === fileURLToPath(import.meta.url)) {
  const a = args();
  if (!a._[0]) { console.error('usage: node tools/mix.mjs <film.html> --out mix.wav [--onto render.mp4 --video with-sound.mp4] [--json]'); process.exit(2); }
  const out = resolve(a.out || 'out/mix.wav'), dir = dirname(resolve(split(a._[0]).file));
  const { browser, page, film } = await open(a._[0], { tmp: a.tmp });
  let sound, cues;
  try { [sound, cues] = await Promise.all([page.eval('throughline.sound'), page.eval('throughline.cues()')]); } finally { await browser.close(); }
  let result;
  try { result = await mix({ ...film, sound }, cues, dir, { rate: Number(a.rate || 48000) }); } catch (e) { console.error(e.message); process.exit(1); }
  const { report } = result;
  writeWav(out, result);
  writeFileSync(out + '.mix.json', JSON.stringify({ film: a._[0], out, ...report }, null, 2) + '\n');
  if (a.onto) await lay(a.onto, out, a.video || a.onto.replace(/(\.\w+)?$/, '-sound$1'));
  if (a.json) { console.log(JSON.stringify({ film: a._[0], out, ...report }, null, 2)); process.exit(0); }

  const line = (label, text, pass) => console.log(`  ${label.padEnd(9)} ${text.padEnd(74)} ${pass === null ? '' : pass ? 'pass' : 'NOTE'}`);
  console.log(`\nVibing Video · mix · ${a._[0]}`);
  console.log(`  ${fmt(film.duration)} s · ${report.placements} hits on cues${report.music ? ` · music ${report.music.src} from ${fmt(report.music.at)} s` : ''}\n`);
  line('lockstep', report.lockstep.length ? report.lockstep.slice(0, 2).map(r => `${r.n} × ${r.src} every ${Math.round(r.every * 1000)} ms at ${fmt(r.from)} s`).join('; ') : 'no sound repeats fast and evenly enough to turn into a buzz', !report.lockstep.length);
  line('buried', report.buried.length ? `${report.buried.length} hit(s) more than ${RULES.buried.below} dB under the rest: ${report.buried.slice(0, 3).map(b => `${b.cue} at ${fmt(b.t)} s (${fmt(b.under, 0)} dB)`).join(', ')}` : 'every hit stands out from what is under it', !report.buried.length);
  const lv = report.loudness, short = lv && report.clipped ? +(lv.target - report.lufs).toFixed(1) : 0;
  line('level', `${report.lufs} LUFS · peak ${report.peak} dBFS${lv ? ` · turned ${lv.by >= 0 ? 'up' : 'down'} ${Math.abs(lv.by)} dB for ${lv.target}` : ''}${report.clipped ? ` · the peak at ${fmt(report.clipped.at)} s${report.clipped.hit ? `, ${report.clipped.hit},` : ''} took ${-report.clipped.turnedDown} dB back` : ''}`, lv ? short <= 1 : null);
  if (Array.isArray(report.bars)) {
    const ms = v => `${v >= 0 ? '+' : ''}${Math.round(v * 1000)} ms`, worst = Math.max(0, ...report.bars.flatMap(b => [Math.abs(b.start), Math.abs(b.land)]));
    line('bars', `lands on a bar line: ${report.bars.map(b => `${b.to} ${ms(b.land)}`).join(' · ')}`, worst <= 0.05);
    line('', `leaves on a beat: ${report.bars.map(b => `${b.from} ${ms(b.start)}`).join(' · ')}`, null);
  } else if (report.bars && report.bars.missing) line('bars', `no music map at ${report.bars.missing} (make one: node tools/music.mjs <track> --out ${report.bars.missing})`, null);
  if (report.unlisted.length) line('sources', `not in sources.json: ${report.unlisted.map(u => u.path + (u.changed ? ' (changed since)' : '')).join(', ')} — node tools/sources.mjs`, false);
  console.log(`\n  → ${out}${a.onto ? `\n  → ${resolve(a.video || a.onto.replace(/(\.\w+)?$/, '-sound$1'))}` : ''}\n`);
}

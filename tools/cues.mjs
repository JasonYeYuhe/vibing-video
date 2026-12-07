#!/usr/bin/env node
// cues — the instants in a film that a sound could sit on.
//
//   node tools/cues.mjs films/demo/film.html                       a table
//   node tools/cues.mjs films/demo/film.html --json                the same as JSON on stdout
//   node tools/cues.mjs films/demo/film.html --out out/demo.cues.json
//   options: --min 0.5 (leave out cues weaker than this)
//
// The list is the film's own: the thread leaving each act and landing in the next, and whatever the acts say
// happens in them (a key, a hop, a candle closing). Nothing is found by looking at the picture, so a cue cannot
// drift from what it marks — change the film and the list changes with it. Each cue has a time, the frame it
// falls in, a kind, a strength (0…1) and where on screen the thread is then (x: −1 left … 1 right), for panning.

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { args, open, fmt } from './shared.mjs';

const a = args();
if (!a._[0]) { console.error('usage: node tools/cues.mjs <film.html> [--json | --out cues.json] [--min 0.5]'); process.exit(2); }

const { browser, page, film } = await open(a._[0], { tmp: a.tmp });
let cues;
try { cues = await page.eval('throughline.cues()'); } finally { await browser.close(); }
cues = cues.filter(c => c.strength >= Number(a.min || 0)).map(c => ({ ...c, frame: Math.round(c.t * film.fps) }));

const doc = { film: a._[0], duration: film.duration, fps: film.fps, cues };
if (a.out) { const out = resolve(a.out); mkdirSync(dirname(out), { recursive: true }); writeFileSync(out, JSON.stringify(doc, null, 2) + '\n'); }
if (a.json) { console.log(JSON.stringify(doc, null, 2)); process.exit(0); }

const wk = Math.max(4, ...cues.map(c => c.kind.length)), wa = Math.max(3, ...cues.map(c => c.act.length));
console.log(`${'s'.padStart(7)}  ${'frame'.padStart(5)}  ${'kind'.padEnd(wk)}  ${'act'.padEnd(wa)}  strength   x`);
for (const c of cues) {
  const bar = '█'.repeat(Math.round(c.strength * 6)).padEnd(6, '·');
  console.log(`${fmt(c.t, 3).padStart(7)}  ${String(c.frame).padStart(5)}  ${c.kind.padEnd(wk)}  ${c.act.padEnd(wa)}  ${bar} ${fmt(c.strength).padStart(4)}  ${(c.x >= 0 ? '+' : '') + fmt(c.x)}`);
}

// where nothing happens: a long stretch without a cue is a stretch that sound (and the eye) has nothing to hold on to
const marks = [0, ...cues.map(c => c.t), film.duration];
let quiet = [0, 0];
for (let i = 1; i < marks.length; i++) if (marks[i] - marks[i - 1] > quiet[1] - quiet[0]) quiet = [marks[i - 1], marks[i]];
console.log(`\n${cues.length} cues in ${fmt(film.duration, 1)} s · the longest stretch without one: ${fmt(quiet[1] - quiet[0], 1)} s (${fmt(quiet[0], 1)}–${fmt(quiet[1], 1)} s)${a.out ? ` · written to ${resolve(a.out)}` : ''}`);

#!/usr/bin/env node
// music — where the beats, the bar lines and the pauses of a song are, so that a film can be cut to it.
//
//   node tools/music.mjs song.mp3                         a table: tempo, first beat, bar lines and their level, gaps
//   node tools/music.mjs song.mp3 --json                  the map as JSON on stdout
//   node tools/music.mjs song.mp3 --out out/song.music.json
//   node tools/music.mjs song.mp3 --click out/click.wav   the grid as ticks over the song, to check by ear
//   node tools/music.mjs song.mp3 --features out/song.features.json --fps 30    band energies, a row per frame
//   node tools/music.mjs song.mp3 --features films/x/song.features.js            the same as a script a film can load
//   options: --meter 4 (beats to a bar)   --min 60 --max 200 (the tempos searched, in BPM)
//
// A film in one take has no cuts to put on the beat, but it has handoffs, and a handoff that lands on a bar line reads
// as meant. The map says where the bar lines are (and how loud each bar is, to find the build and the drop), and
// where the music itself pauses, which is where a film can pause too. --features is for acts that move to the music:
// an act must stay a pure function of time, so it cannot listen while it plays; it reads the row for its frame from a
// table made once, here, and the film looks the same however and wherever it is rendered. Written as .js, the table
// is put in TL_FEATURES under the song's name, because a page opened from a file may not fetch JSON; an act reads it
// with TL.feature(TL_FEATURES['song.mp3'], t) → { bands: [low … high], total, flatness }, each 0…1, at film time t.
//
// The grid is one steady tempo fitted to the whole song. Read the warnings: they say when the kick and the rest of the
// mix put the beat in different places, when the tempo drifts, when no beat stands out as the first of a bar, and when
// there is no clear beat at all. Then listen to --click before trusting the numbers. tools/audio.mjs says how it works.

import { mkdirSync, writeFileSync } from 'node:fs';
import { basename, dirname, relative, resolve, sep } from 'node:path';
import { args, fmt } from './shared.mjs';
import { analyse, features, click, writeWav } from './audio.mjs';

const a = args();
const usage = why => {
  console.error(`${why ? why + '\n' : ''}usage: node tools/music.mjs <song> [--json | --out map.json] [--click click.wav] [--features f.json --fps 30] [--meter 4] [--min 60 --max 200]`);
  process.exit(2);
};
if (!a._[0]) usage();
if (a._.length > 1) usage(`one song at a time (got ${a._.length}: ${a._.join(', ')})`);
for (const k of ['out', 'click', 'features', 'meter', 'min', 'max', 'fps']) if (a[k] === true) usage(`--${k} needs a value`);
const meter = Number(a.meter ?? 4), min = Number(a.min ?? 60), max = Number(a.max ?? 200), fps = Number(a.fps ?? 30);
if (!Number.isInteger(meter) || meter < 1) usage(`--meter is a whole number of beats (got ${a.meter})`);
if (!(min > 0 && max > min)) usage(`--min and --max are tempos in BPM, min below max (got ${a.min ?? 60} and ${a.max ?? 200})`);
if (!(fps > 0)) usage(`--fps is a positive number (got ${a.fps})`);

const write = (path, text) => { const out = resolve(path); mkdirSync(dirname(out), { recursive: true }); writeFileSync(out, text); return out; };

let map;
const notes = [];
try {
  map = await analyse(a._[0], { meter, min, max });
  // the song as seen from the map's folder: a map kept next to its song names it so, and carries no path of this machine
  if (a.out) notes.push(`map written to ${write(a.out, JSON.stringify({ ...map, file: relative(dirname(resolve(a.out)), resolve(a._[0])).split(sep).join('/') }, null, 2) + '\n')}`);
  if (a.click) {
    const out = resolve(a.click);
    writeWav(out, click(map, { track: a._[0] }));
    notes.push(`the grid as ticks over the song: ${out}`);
  }
  if (a.features) {
    // a frame to a line: small, and a person (or a diff) can still read it
    const { frames, ...head } = await features(a._[0], { fps });
    let text = `${JSON.stringify(head).slice(0, -1)},"frames":[\n${frames.map(r => JSON.stringify(r)).join(',\n')}\n]}`;
    if (/\.js$/i.test(a.features)) text = `// made by tools/music.mjs from ${basename(a._[0])}: band energies, a row per frame (TL.feature reads it)\n(window.TL_FEATURES = window.TL_FEATURES || {})[${JSON.stringify(basename(a._[0]))}] = ${text};`;
    text += '\n';
    notes.push(`${frames.length} frames of band energies (${head.columns.join(', ')}) written to ${write(a.features, text)}`);
  }
} catch (err) {
  console.error(`music: ${err.message}`);
  process.exit(1);
}
if (a.json) console.log(JSON.stringify(map, null, 2));
else {
  console.log(`${map.file} · ${fmt(map.duration)} s`);
  console.log(`tempo        ${fmt(map.bpm)} BPM · a beat every ${fmt(map.beat, 3)} s · confidence ${fmt(map.confidence)}`);
  console.log(`first beat   ${fmt(map.offset, 3)} s · first bar line ${fmt(map.downbeat, 3)} s · ${map.meter} beats to a bar · ${map.beats.length} beats, ${map.bars.length} bars`);
  const { full, bass, apart } = map.phase;
  console.log(`the beat     ${bass === null ? 'nothing below 150 Hz to check it against' : `the kick puts it at ${fmt(bass, 3)} s, the full mix at ${fmt(full, 3)} s: ${fmt(apart)} of a beat apart`}`);

  if (map.bars.length) {
    // each bar's level, the loudest bar full and 30 dB under it empty
    const top = Math.max(...map.bars.map(b => b.loud));
    console.log(`\n${'bar'.padStart(5)}  ${'s'.padStart(8)}   level`);
    for (const b of map.bars) {
      const bar = '█'.repeat(Math.max(0, Math.round((b.loud - top + 30) / 3))).padEnd(10, '·');
      console.log(`${String(b.n).padStart(5)}  ${fmt(b.t, 3).padStart(8)}  ${fmt(b.loud, 1).padStart(6)} dB  ${bar}`);
    }
  }
  console.log(map.gaps.length ? `\nquiet gaps (${map.gaps.length})` : '\nno quiet gaps');
  for (const g of map.gaps) console.log(`  ${fmt(g.from, 3).padStart(8)} – ${fmt(g.to, 3).padStart(8)} s   ${fmt(g.to - g.from)} s`);
  console.log(map.warnings.length ? `\nwarnings (${map.warnings.length})` : '\nno warnings');
  for (const w of map.warnings) console.log(`  ! ${w}`);
  if (notes.length) console.log('\n' + notes.join('\n'));
}

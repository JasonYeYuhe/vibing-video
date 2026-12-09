#!/usr/bin/env node
// The sounds and the music of films/sound, made from nothing: sine waves, noise from a seeded generator, envelopes.
// Nothing is downloaded, so every file is the film's own (sources.json says so) and can be made again:
//
//   node films/sound/make.mjs            writes sounds/*.wav and music/bed.m4a, then maps the music (tools/music.mjs)
//
// The music: 100 BPM in 4/4, eight bars (19.2 s, the length of the film) and a last chord that rings on.
// A minor to C: Am F C G | Am F G C. Pad and bass from the start, kick on 1 and 3 from bar 2 (1 the stronger, so the
// bar lines can be heard and found), snare on 2 and 4 and hats between the beats from bar 3; the last bar is the
// chord alone, ringing on.

import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { writeWav } from '../../tools/audio.mjs';

const here = dirname(fileURLToPath(import.meta.url)), RATE = 48000, TAU = Math.PI * 2;
const seeded = (seed = 1) => () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32 * 2 - 1; };
const hz = midi => 440 * 2 ** ((midi - 69) / 12);
const make = seconds => new Float32Array(Math.ceil(seconds * RATE));
const save = (name, ...ch) => { writeWav(join(here, name), { rate: RATE, channels: ch }); console.log(`  ${name}`); };
const level = (x, peak) => { let top = 0; for (const v of x) top = Math.max(top, Math.abs(v)); if (top) for (let i = 0; i < x.length; i++) x[i] *= peak / top; return x; };

/** A one-pole low-pass whose corner may move: cut(t) in Hz. */
function lowpass(x, cut) {
  const y = new Float32Array(x.length);
  let z = 0;
  for (let i = 0; i < x.length; i++) { const k = 1 - Math.exp(-TAU * cut(i / RATE) / RATE); z += k * (x[i] - z); y[i] = z; }
  return y;
}

// ───────────────────────────────────────────────────────────── hits

console.log('sounds:');
// keys: a short burst of bright noise and a little ping, three pitches so that fast typing never repeats one sound
[2300, 2700, 3100].forEach((f, n) => {
  const x = make(0.06), r = seeded(11 + n);
  for (let i = 0; i < x.length; i++) {
    const t = i / RATE;
    x[i] = 0.5 * r() * Math.exp(-t / 0.004) + 0.6 * Math.sin(TAU * f * t) * Math.exp(-t / 0.012);
  }
  save(`sounds/key-${n + 1}.wav`, level(x, 0.7));
});
// the send key: a lower click with some weight under it
{
  const x = make(0.18), r = seeded(21);
  for (let i = 0; i < x.length; i++) {
    const t = i / RATE;
    x[i] = 0.4 * r() * Math.exp(-t / 0.006) + 0.7 * Math.sin(TAU * 1100 * t) * Math.exp(-t / 0.02) + 0.9 * Math.sin(TAU * 140 * t) * Math.exp(-t / 0.05);
  }
  save('sounds/press.wav', level(x, 0.8));
}
// a whoosh as long as a handoff (1.2 s): noise through a low-pass that opens and closes, loudest in the middle
{
  const d = 1.2, r = seeded(31), noise = make(d).map(() => r());
  const x = lowpass(noise, t => 300 + 5200 * Math.sin(Math.PI * Math.min(1, t / d)) ** 2);
  for (let i = 0; i < x.length; i++) { const u = i / x.length; x[i] *= Math.sin(Math.PI * u) ** 2 * (1 - 0.3 * u); }
  save('sounds/whoosh.wav', level(x, 0.7));
}
// a landing: a soft thump and a bell an octave and a fifth over it, ringing out
{
  const x = make(1.2);
  for (let i = 0; i < x.length; i++) {
    const t = i / RATE;
    x[i] = 0.9 * Math.sin(TAU * 98 * t) * Math.exp(-t / 0.07)
      + 0.35 * Math.sin(TAU * 784 * t) * Math.exp(-t / 0.35) + 0.18 * Math.sin(TAU * 1176 * t) * Math.exp(-t / 0.25);
  }
  save('sounds/land.wav', level(x, 0.75));
}
// plucks in C major pentatonic, for the candles closing one after another: E5 G5 A5 C6
[76, 79, 81, 84].forEach((m, n) => {
  const x = make(0.7), f = hz(m);
  for (let i = 0; i < x.length; i++) {
    const t = i / RATE;
    x[i] = (Math.sin(TAU * f * t) + 0.3 * Math.sin(TAU * 2 * f * t) * Math.exp(-t / 0.05) + 0.1 * Math.sin(TAU * 3 * f * t)) * Math.exp(-t / 0.18) * Math.min(1, t / 0.002);
  }
  save(`sounds/pluck-${n + 1}.wav`, level(x, 0.7));
});
// the last word settling: C E G C, struck a little apart, ringing
{
  const x = make(2.4);
  [60, 64, 67, 72].forEach((m, n) => {
    const f = hz(m + 12), from = Math.round(n * 0.045 * RATE);
    for (let i = from; i < x.length; i++) {
      const t = (i - from) / RATE;
      x[i] += (Math.sin(TAU * f * t) + 0.25 * Math.sin(TAU * 2.76 * f * t) * Math.exp(-t / 0.2)) * Math.exp(-t / 0.7) * Math.min(1, t / 0.003);
    }
  });
  save('sounds/chime.wav', level(x, 0.75));
}

// ───────────────────────────────────────────────────────────── music

console.log('music:');
const BPM = 100, beat = 60 / BPM, bar = 4 * beat, bars = 8, length = bars * bar + 2.4;
const L = make(length), R = make(length), noise = seeded(41);
const add = (t0, gain, pan, fn, dur) => {
  const a = Math.round(t0 * RATE), gl = Math.cos((pan + 1) * Math.PI / 4) * Math.SQRT2 * gain, gr = Math.sin((pan + 1) * Math.PI / 4) * Math.SQRT2 * gain;
  for (let i = 0; i < dur * RATE && a + i < L.length; i++) { const v = fn(i / RATE); L[a + i] += v * gl; R[a + i] += v * gr; }
};
// chords as MIDI notes, one a bar
const chords = [[57, 60, 64], [53, 57, 60], [55, 60, 64], [55, 59, 62], [57, 60, 64], [53, 57, 60], [55, 59, 62], [55, 60, 64]];
const roots = [45, 41, 48, 43, 45, 41, 43, 36];
chords.forEach((c, b) => {
  const t0 = b * bar, last = b === bars - 1, hold = last ? bar + 2.4 : bar + 0.25;
  // the pad: each note two slightly detuned sines, a slow swell and a slow release, the voices spread a little
  c.forEach((m, v) => {
    const f = hz(m);
    add(t0, 0.07, (v - 1) * 0.45, t => (Math.sin(TAU * f * t) + Math.sin(TAU * f * 1.004 * t + 1)) * Math.min(1, t / 0.35) * Math.min(1, Math.max(0, hold - t) / 0.4), hold);
  });
  // the bass, on 1 and 3
  for (const k of last ? [0] : [0, 2]) {
    const f = hz(roots[b]);
    add(t0 + k * beat, k ? 0.22 : 0.34, 0, t => (Math.sin(TAU * f * t) + 0.25 * Math.sin(TAU * 2 * f * t)) * Math.exp(-t / (last ? 0.9 : 0.35)) * Math.min(1, t / 0.004), last ? 2.4 : beat * 2);
  }
  if (b >= 1 && !last) for (const k of [0, 2]) {
    // the kick: a sine that falls from 120 to 45 Hz
    add(t0 + k * beat, k ? 0.38 : 0.6, 0, t => Math.sin(TAU * (45 * t + 75 * 0.03 * (1 - Math.exp(-t / 0.03)))) * Math.exp(-t / 0.16), 0.4);
  }
  if (b >= 2 && !last) {
    for (const k of [1, 3]) add(t0 + k * beat, 0.32, 0.1, t => (noise() * 0.8 + 0.5 * Math.sin(TAU * 185 * t)) * Math.exp(-t / 0.07), 0.3);
    // hats between the beats: the difference of successive noise samples has only the top end left
    for (let k = 0; k < 4; k++) {
      let prev = 0;
      add(t0 + (k + 0.5) * beat, 0.1, k % 2 ? 0.35 : -0.35, t => { const n = noise(), v = (n - prev) * Math.exp(-t / 0.008); prev = n; return v; }, 0.03);
    }
  }
});
let top = 0;
for (let i = 0; i < L.length; i++) top = Math.max(top, Math.abs(L[i]), Math.abs(R[i]));
for (let i = 0; i < L.length; i++) { L[i] *= 0.7 / top; R[i] *= 0.7 / top; }
const tmp = mkdtempSync(join(tmpdir(), 'vibing-video-bed-')), wav = join(tmp, 'bed.wav'), m4a = join(here, 'music/bed.m4a');
writeWav(wav, { rate: RATE, channels: [L, R] });
mkdirSync(dirname(m4a), { recursive: true });
const ff = spawnSync('ffmpeg', ['-loglevel', 'error', '-y', '-i', wav, '-c:a', 'aac', '-b:a', '160k', m4a], { stdio: 'inherit' });
rmSync(tmp, { recursive: true, force: true });
if (ff.status !== 0) process.exit(1);
console.log('  music/bed.m4a');
const map = spawnSync(process.execPath, [join(here, '../../tools/music.mjs'), m4a, '--out', join(here, 'music/bed.map.json')], { stdio: 'inherit' });
process.exit(map.status ?? 1);

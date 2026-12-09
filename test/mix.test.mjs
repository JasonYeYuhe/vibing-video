// The score and its mix: sounds put on cues, what is measured in the mix, and the record of where each file came from.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { findChrome } from '../tools/cdp.mjs';
import { open } from '../tools/shared.mjs';
import { writeWav } from '../tools/audio.mjs';
import { RULES, matches, place, lockstep, lufs, againstBars, mix } from '../tools/mix.mjs';
import { terms, sha256, audit, scored, credits } from '../tools/sources.mjs';

let chrome = true;
try { findChrome(); } catch { chrome = false; }
const ffmpeg = spawnSync('ffmpeg', ['-hide_banner', '-version']).status === 0;
const needs = { skip: !chrome ? 'no Chrome on this machine' : !ffmpeg && 'no ffmpeg on this machine' };
const fixture = fileURLToPath(new URL('./fixtures/sound.html', import.meta.url));
const about = (a, b, by) => Math.abs(a - b) <= by;

const cues = [
  { t: 1, kind: 'key', act: 'prompt', strength: 0.5, x: -0.5 },
  { t: 1.1, kind: 'key', act: 'prompt', strength: 0.5, x: -0.4 },
  { t: 2, kind: 'leave', act: 'prompt', strength: 1, x: 1 },
  { t: 3, kind: 'key', act: 'chat', strength: 1, x: 0 },
];

test('place: a rule takes a kind, act:kind or *, leaves out weak cues, takes its files in turn, starts early, pans and scales', () => {
  assert.deepEqual(matches({ on: 'key' }, cues).map(c => c.t), [1, 1.1, 3]);
  assert.deepEqual(matches({ on: 'prompt:key' }, cues).map(c => c.t), [1, 1.1]);
  assert.deepEqual(matches({ on: '*', min: 0.9 }, cues).map(c => c.t), [2, 3]);
  assert.deepEqual(matches({ on: 'key', max: 0.6 }, cues).map(c => c.t), [1, 1.1]);
  const p = place({ cues: [{ on: 'key', src: ['a.wav', 'b.wav'], gain: -6 }, { on: 'leave', src: 'w.wav', lead: 0.25, pan: 1 }] }, cues);
  assert.deepEqual(p.map(q => [q.t, q.src]), [[1, 'a.wav'], [1.1, 'b.wav'], [1.75, 'w.wav'], [3, 'a.wav']]);
  assert.ok(about(p[0].gain, 10 ** (-6 / 20) * 0.5, 1e-12), 'the strength scales the gain');
  assert.equal(p[2].gain, 10 ** (-12 / 20), 'a rule without a gain is at −12 dB');
  assert.deepEqual(p.map(q => q.pan), [-0.3, -0.24, 1, 0]);      // 0.6 of where it happens, unless the rule says
  assert.deepEqual(place(null, cues), []);
});

test('lockstep: one sound four or more times, fast and evenly, is a buzz; taken in turn, or unevenly, it is not', () => {
  const hits = (src, times) => times.map(t => ({ t, src }));
  const even = hits('k.wav', [0, 0.08, 0.16, 0.24, 0.32, 1, 1.5]);
  assert.deepEqual(lockstep(even), [{ src: 'k.wav', from: 0, to: 0.32, n: 5, every: 0.08 }]);
  assert.deepEqual(lockstep(hits('k.wav', [0, 0.08, 0.16])), [], 'three are not enough');
  assert.deepEqual(lockstep(hits('k.wav', [0, 0.05, 0.16, 0.2, 0.3])), [], 'uneven');
  const turns = [0, 0.08, 0.16, 0.24, 0.32, 0.4].map((t, i) => ({ t, src: `k${i % 3}.wav` }));
  assert.deepEqual(lockstep(turns), [], 'three files in turn: each comes every 0.24 s');
  assert.equal(RULES.lockstep.gap, 0.12);
});

test('loudness: a 997 Hz tone at −20 dBFS on both sides is −20 LUFS; silence has none', () => {
  const rate = 48000, n = rate * 3, x = new Float32Array(n);
  for (let i = 0; i < n; i++) x[i] = 0.1 * Math.SQRT2 * Math.sin(2 * Math.PI * 997 * i / rate) / Math.SQRT2;
  assert.ok(about(lufs([x, x], rate), -20, 0.15), `${lufs([x, x], rate)}`);
  assert.ok(about(lufs([x, new Float32Array(n)], rate), -23, 0.15), 'one side alone is 3 dB less');
  assert.equal(lufs([new Float32Array(n), new Float32Array(n)], rate), -Infinity);
  assert.throws(() => lufs([x, x], 44100), /48 kHz/);
});

test('against the bars: a handoff lands on a bar line and leaves on a beat, wherever the music starts', () => {
  const map = { bars: [0, 2, 4, 6].map((t, i) => ({ n: i + 1, t: t + 0.25 })), beats: Array.from({ length: 16 }, (_, i) => 0.25 + i * 0.5) };
  const hands = [{ from: 'a', to: 'b', t0: 3, t1: 4 }, { from: 'b', to: 'c', t0: 4.6, t1: 6.1 }];
  // the track starts 0.25 s in, so its bar lines fall at 0, 2, 4, 6 of the film
  assert.deepEqual(againstBars(hands, { ...map, from: 0.25 }), [{ from: 'a', to: 'b', start: 0, land: 0 }, { from: 'b', to: 'c', start: 0.1, land: 0.1 }]);
  assert.deepEqual(againstBars(hands, map, 1).map(h => h.land), [0.75, 0.85]);      // started 1 s into the film: bars at 1.25, 3.25, 5.25
});

test('sources: what a licence allows, as far as its name says; a file not listed, or changed since, is named', () => {
  assert.deepEqual([terms('CC0-1.0').credit, terms('CC0-1.0').commercial], [false, true]);
  const nc = terms('CC-BY-NC-4.0');
  assert.deepEqual([nc.known, nc.credit, nc.commercial, nc.changes], [true, true, false, true]);
  assert.deepEqual([terms('CC BY-ND 4.0').changes, terms('CC-BY-SA-4.0').note], [false, 'what is made from it must carry the same licence']);
  assert.deepEqual([terms('own').known, terms('').known, terms('Some Store EULA').known], [true, false, false]);

  const dir = mkdtempSync(join(tmpdir(), 'throughline-sources-'));
  try {
    for (const f of ['a.wav', 'b.wav', 'c.wav']) writeFileSync(join(dir, f), f);
    const listed = { files: {
      'a.wav': { licence: 'CC-BY-4.0', author: 'Someone', title: 'Rain', source: 'https://example.org/rain', sha256: sha256(join(dir, 'a.wav')) },
      'b.wav': { licence: 'CC0-1.0', sha256: 'not what it is now' },
    } };
    writeFileSync(join(dir, 'sources.json'), JSON.stringify(listed));
    const used = scored({ music: { src: 'a.wav' }, cues: [{ src: ['b.wav', 'c.wav'] }, { src: 'gone.wav' }] });
    assert.deepEqual(used.map(u => u.path), ['a.wav', 'b.wav', 'c.wav', 'gone.wav']);
    const rows = audit(dir, used);
    assert.deepEqual(rows.map(r => [r.path, r.listed, r.exists, r.changed, r.licence]), [
      ['a.wav', true, true, false, 'CC-BY-4.0'], ['b.wav', true, true, true, 'CC0-1.0'], ['c.wav', false, true, false, null], ['gone.wav', false, false, false, null],
    ]);
    assert.deepEqual(credits(rows), ['“Rain” by Someone (CC-BY-4.0) https://example.org/rain']);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

/** Sounds for the fixture, made here: a tick, a tock, a long low tone, and a map of the tone's bars. */
function sounds(dir) {
  const rate = 48000, wave = (s, f, amp, decay) => { const x = new Float32Array(Math.round(s * rate)); for (let i = 0; i < x.length; i++) x[i] = amp * Math.sin(2 * Math.PI * f * i / rate) * (decay ? Math.exp(-i / rate / decay) : 1); return x; };
  writeWav(join(dir, 'tick.wav'), { rate, channels: [wave(0.08, 880, 0.12, 0.02)] });
  writeWav(join(dir, 'tock.wav'), { rate, channels: [wave(0.08, 660, 0.12, 0.02)] });
  writeWav(join(dir, 'tone.wav'), { rate, channels: [wave(12, 220, 0.3)] });
  writeFileSync(join(dir, 'tone.map.json'), JSON.stringify({ bars: [0, 2, 4, 6, 8].map((t, i) => ({ n: i + 1, t })), beats: Array.from({ length: 20 }, (_, i) => i * 0.5) }));
}

async function mixed(dir, kase) {
  const { browser, page, film } = await open(`${fixture}?case=${kase}&dir=${encodeURIComponent(dir)}`);
  try {
    const [sound, cs] = await Promise.all([page.eval('throughline.sound'), page.eval('throughline.cues()')]);
    return { film, cues: cs, ...(await mix({ ...film, sound }, cs, dir)) };
  } finally { await browser.close(); }
}

test('mix: the score on the film\'s cues, the music under them, handoffs against the bar lines, and each sound where it was put', needs, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'throughline-mix-'));
  try {
    sounds(dir);
    const { film, report } = await mixed(dir, 'score');
    assert.equal(film.duration, 9);
    assert.equal(report.placements, 6 + 6);                      // a tick on each of six strong taps, a tock on each weak one
    assert.deepEqual([report.lockstep, report.buried, report.clipped], [[], [], null]);
    // the handoff starts on a bar line (4 s) and lands on one (6 s)
    assert.deepEqual(report.bars, [{ from: 'taps', to: 'taps', start: 0, land: 0 }]);
    // the files are not in a sources.json, and the report says so
    assert.deepEqual(report.unlisted.map(u => u.path.split('/').pop()).sort(), ['tick.wav', 'tock.wav', 'tone.wav']);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('mix: a sound hit fast and evenly is a buzz; a hit under loud music is buried; too loud is turned down; a loudness is reached', needs, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'throughline-mix-'));
  try {
    sounds(dir);
    const { cues: cs, channels: [L], report: buzz } = await mixed(dir, 'lockstep');
    // with nothing under it, a hit is exactly where its cue is: silence up to the sample, sound from it on
    const at = Math.round(cs.find(c => c.kind === 'tap').t * 48000);
    const energy = (a, b) => { let e = 0; for (let i = a; i < b; i++) e += L[i] * L[i]; return e / (b - a); };
    assert.equal(energy(at - 2000, at), 0, 'nothing before the cue');
    assert.ok(energy(at, at + 500) > 1e-4, 'the hit from the cue on');
    assert.equal(buzz.lockstep.length, 2);
    assert.deepEqual([buzz.lockstep[0].n, buzz.lockstep[0].every], [6, 0.08]);
    const buried = (await mixed(dir, 'buried')).report;
    assert.equal(buried.buried.length, 6);
    assert.ok(buried.buried.every(b => b.under > RULES.buried.below), JSON.stringify(buried.buried));
    const loud = (await mixed(dir, 'loud')).report;
    assert.ok(loud.clipped && loud.clipped.peak > 0, JSON.stringify(loud.clipped));
    assert.equal(loud.peak, RULES.ceiling);
    const level = (await mixed(dir, 'level')).report;
    assert.ok(about(level.lufs, -20, 0.2), `${level.lufs} LUFS`);
    assert.equal(level.loudness.target, -20);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

// music — does the beat land where it was put? Songs are made here with ffmpeg, so every beat is known to the sample.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { analyse, features, click, decode, writeWav, fft, dB, rms, peak } from '../tools/audio.mjs';

const tool = fileURLToPath(new URL('../tools/music.mjs', import.meta.url));
const dir = mkdtempSync(join(tmpdir(), 'throughline-music-'));
after(() => rmSync(dir, { recursive: true, force: true }));
const encoders = spawnSync('ffmpeg', ['-hide_banner', '-encoders'], { encoding: 'utf8' });
const needs = { skip: encoders.status !== 0 && 'no ffmpeg on this machine' };
// an mp3 where this ffmpeg can make one: the encoder's delay at the start must not move the beat
const mp3 = String(encoders.stdout).includes('libmp3lame') ? 'mp3' : 'wav';

// Layers of aevalsrc, each high-passed if it says so, summed (amix divides by the count, volume undoes it).
function synth(name, layers, duration) {
  const file = join(dir, name);
  const inputs = layers.flatMap(l => ['-f', 'lavfi', '-i', `aevalsrc='${l.expr}':s=44100:d=${duration}`]);
  const chains = layers.map((l, i) => `[${i}:a]${l.highpass ? `highpass=f=${l.highpass}` : 'anull'}[l${i}]`);
  const graph = `${chains.join(';')};${layers.map((_, i) => `[l${i}]`).join('')}amix=inputs=${layers.length},volume=${layers.length}[out]`;
  const made = spawnSync('ffmpeg', ['-v', 'error', '-y', ...inputs, '-filter_complex', graph, '-map', '[out]', file], { encoding: 'utf8' });
  assert.equal(made.status, 0, made.stderr);
  return file;
}

// A groove: a falling kick on every beat, twice as loud on bar lines; hi-hat noise on the off-beats; a quiet pad.
// `loud` adds a loud burst of noise above 200 Hz on every off-beat; `gap` mutes a stretch. The music stops 0.3 of a
// beat before the beat after the last, so the bar line that would follow has nothing after it.
const made = new Map();
function groove(name, { bpm, offset, beats, meter = 4, loud = 0, gap = null }) {
  const P = 60 / bpm, end = offset + (beats - 0.3) * P;
  const on = `gte(t,${offset})*lt(t,${end})${gap ? `*not(between(t,${gap[0]},${gap[1]}))` : ''}`;
  const u = `(t-${offset})`, tau = `mod(${u},${P})`, off = `mod(${u}-${P / 2},${P})`, upbeat = `gte(${u},${P / 2})`;
  const layers = [
    { expr: `${on}*0.4*if(eq(mod(floor(${u}/${P}),${meter}),0),1,0.5)*sin(2*PI*(50*${tau}+2.333*(1-exp(-30*${tau}))))*exp(-20*${tau})` },
    { expr: `${on}*${upbeat}*0.06*(random(0)*2-1)*exp(-60*${off})`, highpass: 5000 },
    { expr: `${on}*0.03*sin(2*PI*220*t)` },
  ];
  if (loud) layers.push({ expr: `${on}*${upbeat}*${loud}*(random(1)*2-1)*exp(-15*${off})`, highpass: 200 });
  if (!made.has(name)) made.set(name, synth(name, layers, Math.ceil(end + 0.6)));
  return { file: made.get(name), P, beats: Array.from({ length: beats }, (_, k) => offset + k * P) };
}

const near = (t, grid, within) => grid.some(g => Math.abs(g - t) <= within);
const one = { bpm: 112, offset: 0.37, beats: 48 };                       // 12 bars of 4

// ── the arithmetic

test('dB, rms, peak and the FFT agree with what a sine is known to be', () => {
  assert.equal(dB(1), 0);
  assert.equal(dB(0), -120);
  assert.ok(Math.abs(dB(0.5) + 6.0206) < 1e-3);
  const n = 1024, sine = Float64Array.from({ length: n }, (_, i) => Math.sin(2 * Math.PI * 64 * i / n));
  assert.ok(Math.abs(rms(sine) - Math.SQRT1_2) < 1e-9);
  assert.ok(Math.abs(peak(sine) - 1) < 1e-3);
  assert.equal(rms(sine, 10, 10), 0);
  const re = Float64Array.from(sine), im = new Float64Array(n);
  fft(re, im);
  const mag = Array.from(re, (r, k) => Math.hypot(r, im[k]));
  assert.ok(Math.abs(mag[64] - n / 2) < 1e-6, 'all of it in bin 64');
  assert.ok(mag.every((m, k) => k === 64 || k === n - 64 || m < 1e-6), 'and none anywhere else');
  assert.throws(() => fft(new Float64Array(1000), new Float64Array(1000)), /power-of-two/);
});

// ── the beat

test(`112 BPM, first beat at 0.37 s (${mp3}): the tempo, the first beat, the bar lines and every beat are where they were put`, needs, async () => {
  const { file, P, beats } = groove(`one.${mp3}`, one);
  const map = await analyse(file);
  assert.ok(Math.abs(map.bpm - 112) <= 1, `bpm ${map.bpm}`);
  assert.ok(Math.abs(map.beat - P) < 0.001, `a beat every ${map.beat} s`);
  assert.ok(Math.abs(map.offset - 0.37) <= 0.025, `the first beat at ${map.offset} s`);
  assert.ok(Math.abs(map.downbeat - 0.37) <= 0.025, `the first bar line at ${map.downbeat} s`);
  assert.equal(map.meter, 4);
  assert.equal(map.beats.length, 48);
  map.beats.forEach((t, k) => assert.ok(Math.abs(t - beats[k]) <= 0.025, `beat ${k} at ${t} s, put at ${beats[k].toFixed(3)} s`));
  for (let k = 1; k < map.beats.length; k++) assert.ok(Math.abs(map.beats[k] - map.beats[k - 1] - map.beat) <= 0.0011, 'evenly spaced');
  assert.deepEqual(map.bars.map(b => b.n), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
  map.bars.forEach((b, m) => assert.ok(Math.abs(b.t - beats[4 * m]) <= 0.025, `bar ${b.n} at ${b.t} s`));
  for (const b of map.bars) assert.ok(b.loud > -40 && b.loud < -10 && Math.abs(b.loud - map.bars[0].loud) < 1, `bar ${b.n} at ${b.loud} dB`);
  assert.deepEqual(map.gaps, [], 'the silence before the first beat is not a gap inside the song');
  assert.ok(map.confidence > 0.8, `confidence ${map.confidence}`);
  assert.ok(map.phase.apart < 0.1 && Math.abs(map.phase.bass - map.offset) < 0.025, JSON.stringify(map.phase));
  assert.deepEqual(map.warnings, []);
});

test('87 and 140 BPM are found as such, not at half or double speed, with the first beat and bar line in place', needs, async () => {
  for (const [name, o] of [['87.wav', { bpm: 87, offset: 0.52, beats: 32 }], ['140.wav', { bpm: 140, offset: 0.11, beats: 56 }]]) {
    const { file, beats } = groove(name, o), map = await analyse(file);
    assert.ok(Math.abs(map.bpm - o.bpm) <= 1, `${name}: bpm ${map.bpm}`);
    assert.ok(Math.abs(map.offset - o.offset) <= 0.025, `${name}: first beat at ${map.offset} s`);
    assert.ok(Math.abs(map.downbeat - o.offset) <= 0.025, `${name}: first bar line at ${map.downbeat} s`);
    assert.equal(map.bars.length, o.beats / 4, name);
    assert.ok(map.beats.every(t => near(t, beats, 0.025)), `${name}: every beat on one that was put`);
    assert.deepEqual(map.warnings, [], name);
  }
  // in 3/4 the bar lines are every three beats
  const map = await analyse(groove('waltz.wav', { bpm: 96, offset: 0.25, beats: 36, meter: 3 }).file, { meter: 3 });
  const { bpm, downbeat, bars } = map;
  assert.ok(Math.abs(bpm - 96) <= 1 && bars.length === 12 && Math.abs(downbeat - 0.25) <= 0.025, JSON.stringify({ bpm, downbeat, bars: bars.length }));
});

test('a second of silence in the middle is a gap, there and nowhere else', needs, async () => {
  const map = await analyse(groove('gap.wav', { ...one, gap: [6, 7] }).file);
  assert.equal(map.gaps.length, 1, JSON.stringify(map.gaps));
  assert.ok(Math.abs(map.gaps[0].from - 6) <= 0.05 && Math.abs(map.gaps[0].to - 7) <= 0.05, JSON.stringify(map.gaps));
  assert.ok(Math.abs(map.bpm - 112) <= 1 && Math.abs(map.offset - 0.37) <= 0.025, 'and the beat is found across it');
});

test('a kick on the beat under a louder pattern on the off-beat: the map says the two disagree', needs, async () => {
  const map = await analyse(groove('apart.wav', { ...one, loud: 0.5 }).file);
  assert.ok(map.phase.apart > 0.4, JSON.stringify(map.phase));
  assert.ok(Math.abs(map.phase.bass - 0.37) <= 0.025, `the kick is at ${map.phase.bass} s`);
  assert.ok(near(map.phase.full, [0.37 + 60 / 112 / 2], 0.025), `the full mix at ${map.phase.full} s`);
  assert.ok(map.warnings.some(w => /kick and the full mix put the beat in different places/.test(w)), map.warnings.join('\n'));
  assert.ok(Math.abs(map.bpm - 112) <= 1);
});

test('a song that speeds up is warned about, and so is noise with no beat in it', needs, async () => {
  // 100 BPM rising by 0.2 BPM a second: the beats wander 55 ms or more from a steady grid at the start
  const ph = '(100*(t-0.3)+0.1*(t-0.3)^2)/60', tau = `mod(${ph},1)*60/(100+0.2*(t-0.3))`;
  const kick = `gte(t,0.3)*0.5*sin(2*PI*55*${tau})*exp(-20*${tau})`;
  const faster = await analyse(synth('faster.wav', [{ expr: kick }, { expr: '0.02*sin(2*PI*220*t)' }], 25));
  assert.ok(faster.warnings.some(w => /tempo drifts/.test(w)), faster.warnings.join('\n'));
  const noise = await analyse(synth('noise.wav', [{ expr: '0.2*(random(0)*2-1)' }], 20));
  assert.ok(noise.confidence < 0.35, `confidence ${noise.confidence}`);
  assert.ok(noise.warnings.some(w => /beat is uncertain/.test(w)), noise.warnings.join('\n'));
  await assert.rejects(analyse(synth('silence.wav', [{ expr: '0' }], 5)), /is silent/);
});

// ── per-frame energies

test('features: a row per frame, each value 0…1, the low band up on the kicks and down between them', needs, async () => {
  const { file, P, beats } = groove(`one.${mp3}`, one);
  const { duration } = await decode(file);
  const table = await features(file, { fps: 30 });
  assert.equal(table.fps, 30);
  assert.equal(table.frames.length, Math.ceil(duration * 30 - 1e-9));
  assert.deepEqual(table.columns, ['20-150 Hz', '150-1000 Hz', '1000-4000 Hz', '4000-11000 Hz', 'total', 'flatness']);
  for (const row of table.frames) {
    assert.equal(row.length, 6);
    for (const v of row) assert.ok(v >= 0 && v <= 1 && Math.abs(Math.round(v * 1e4) - v * 1e4) < 1e-6, `${v}: 0…1, 4 decimals`);
  }
  // the frame a sound starts in, or the next (a frame that starts just before a kick only half hears it)
  const at = (t, c) => Math.max(table.frames[Math.floor(t * 30)][c], table.frames[Math.floor(t * 30) + 1][c]);
  const only = (t, c) => table.frames[Math.floor(t * 30)][c];
  for (const t of beats) {
    assert.ok(at(t, 0) > 0.6, `the low band on the kick at ${t.toFixed(3)} s: ${at(t, 0)}`);
    assert.ok(only(t + 0.8 * P, 0) < 0.3, `and before the next: ${only(t + 0.8 * P, 0)}`);
  }
  for (const t of beats.slice(4, -4)) {
    assert.ok(at(t + P / 2, 3) > 0.6 && only(t + 0.1, 3) < 0.3, `the hats are in the top band, on the off-beat after ${t.toFixed(3)} s`);
    assert.ok(only(t + 0.2, 5) < 0.01, `a frame of the pad alone is not flat: ${only(t + 0.2, 5)}`);
  }
  // white noise is as flat as a measured spectrum gets (e^−γ ≈ 0.56 for one window; a true flat line would be 1)
  const hiss = await features(synth('hiss.wav', [{ expr: '0.2*(random(0)*2-1)' }], 2));
  assert.ok(hiss.frames.every(row => row[5] > 0.4 && row[5] < 0.75), hiss.frames.map(row => row[5]).join(' '));
  assert.equal((await features(file, { fps: 24 })).frames.length, Math.ceil(duration * 24 - 1e-9));
});

// ── the grid, by ear

test('click: ticks where the beats are, louder on bar lines, through writeWav and back through decode', needs, async () => {
  const { file } = groove(`one.${mp3}`, one);
  const map = await analyse(file), out = join(dir, 'click.wav');
  writeWav(out, click(map));
  const back = await decode(out, { rate: 44100 }), x = back.channels[0], r = back.rate;
  assert.ok(Math.abs(back.duration - map.duration) < 0.001, `${back.duration} s`);
  const lines = map.bars.map(b => b.t), strength = { bar: [], beat: [] };
  for (const t of map.beats) {
    const i = Math.round(t * r);
    assert.ok(peak(x, i - 0.1 * r, i) < 1e-3, `nothing just before the tick at ${t} s`);
    let first = Math.round(i - 0.005 * r);
    while (first < i + 0.01 * r && Math.abs(x[first]) < 0.02) first++;
    assert.ok(Math.abs(first / r - t) <= 0.002, `the tick at ${t} s starts at ${(first / r).toFixed(4)} s`);
    strength[lines.some(l => Math.abs(l - t) < 0.005) ? 'bar' : 'beat'].push(peak(x, i, i + 0.03 * r));
  }
  assert.equal(strength.bar.length, map.bars.length);
  assert.ok(Math.min(...strength.bar) > 1.5 * Math.max(...strength.beat) && Math.min(...strength.beat) > 0.2, JSON.stringify(strength));
  // over the song: as long as the song, with the song under the ticks
  const mixed = click(map, { track: file });
  assert.ok(Math.abs(mixed.channels[0].length / mixed.rate - (await decode(file)).duration) < 0.001);
  assert.ok(rms(mixed.channels[0], (map.beats[3] + 0.3) * 44100, (map.beats[3] + 0.5) * 44100) > 1e-3, 'the song is under the ticks');
  // two channels go out and come back in their places
  const silent = new Float32Array(x.length), stereo = join(dir, 'stereo.wav');
  writeWav(stereo, { rate: r, channels: [x, silent] });
  const [left, right] = (await decode(stereo, { rate: r, channels: 2 })).channels;
  assert.ok(peak(right) === 0 && Math.abs(peak(left) - peak(x)) < 1e-4 && Math.abs(rms(left) - rms(x)) < 1e-4);
});

// ── the command

test('the command: --json is what analyse() says, the files it writes are written, and a missing song is a clear error', needs, async () => {
  const { file } = groove(`one.${mp3}`, one);
  const run = (...argv) => spawnSync(process.execPath, [tool, ...argv], { encoding: 'utf8' });
  const json = run(file, '--json');
  assert.equal(json.status, 0, json.stderr);
  assert.deepEqual(JSON.parse(json.stdout), await analyse(file));
  const [out, wav, feat] = ['map.json', 'grid.wav', 'f.json'].map(f => join(dir, 'cli', f));
  const shown = run(file, '--out', out, '--click', wav, '--features', feat, '--fps', '25');
  assert.equal(shown.status, 0, shown.stderr);
  assert.match(shown.stdout, /112\.\d\d BPM/);
  assert.match(shown.stdout, /no warnings/);
  // the map on disk names its song from where the map is, so that a film's folder can be moved or published as it is
  assert.deepEqual(JSON.parse(readFileSync(out, 'utf8')), { ...JSON.parse(json.stdout), file: relative(join(dir, 'cli'), file) });
  assert.ok(existsSync(wav) && JSON.parse(readFileSync(feat, 'utf8')).fps === 25);
  // as a script a film can load, read back through TL.feature: between two frames, the mixture of both; outside, nothing
  const js = join(dir, 'cli', 'groove.features.js');
  assert.equal(run(file, '--features', js, '--fps', '25').status, 0);
  const win = { location: { search: '' } };
  new Function('window', readFileSync(fileURLToPath(new URL('../lib/throughline.js', import.meta.url)), 'utf8'))(win);
  new Function('window', readFileSync(js, 'utf8'))(win);
  const table = win.TL_FEATURES[file.split('/').pop()], at = f => win.TL.feature(table, f);
  assert.deepEqual(table.frames, JSON.parse(readFileSync(feat, 'utf8')).frames);
  const [a, b] = [table.frames[40], table.frames[41]], mid = at(41 / 25), n = table.columns.length - 2;
  assert.deepEqual(at(40.5 / 25).bands, a.slice(0, n));
  mid.bands.forEach((v, c) => assert.ok(Math.abs(v - (a[c] + b[c]) / 2) < 1e-9));
  assert.ok(Math.abs(mid.total - (a[n] + b[n]) / 2) < 1e-9);
  assert.deepEqual(at(-1), { bands: new Array(n).fill(0), total: 0, flatness: 0 });
  assert.deepEqual(at(table.frames.length / 25 + 1).bands, new Array(n).fill(0));
  const missing = run(join(dir, 'nothing-here.mp3'));
  assert.notEqual(missing.status, 0);
  assert.match(missing.stderr, /No audio at .*nothing-here\.mp3/);
  assert.equal(missing.stdout, '');
  assert.equal(run().status, 2);
  assert.equal(run(file, '--meter', 'x').status, 2);
});

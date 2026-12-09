// The renderer: what steps on purpose stays sharp in a blurred frame, and --sound lays the film's own mix in.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { findChrome } from '../tools/cdp.mjs';
import { writeWav } from '../tools/audio.mjs';

let chrome = true;
try { findChrome(); } catch { chrome = false; }
const ffmpeg = spawnSync('ffmpeg', ['-hide_banner', '-version']).status === 0;
const needs = { skip: !chrome ? 'no Chrome on this machine' : !ffmpeg && 'no ffmpeg on this machine' };
const tool = fileURLToPath(new URL('../tools/render.mjs', import.meta.url));
const fixture = name => fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url));

function render(film, out, more = []) {
  const r = spawnSync(process.execPath, [tool, film, '--out', out, '--workers', '2', ...more], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout;
}
/** Every frame of a video, as { width, height, data } (rgb24). */
function frames(video) {
  const [width, height] = spawnSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', video], { encoding: 'utf8' }).stdout.trim().split(',').map(Number);
  const raw = spawnSync('ffmpeg', ['-loglevel', 'error', '-i', video, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], { maxBuffer: 1 << 28 }).stdout;
  const size = width * height * 3, out = [];
  for (let at = 0; at + size <= raw.length; at += size) out.push({ width, height, data: raw.subarray(at, at + size) });
  return out;
}
/** The part of a box that is neither ground nor ink: a smear of two numbers is mostly that. */
function smeared(img, [x0, y0, x1, y1]) {
  let mid = 0, ink = 0;
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
    const k = (y * img.width + x) * 3, v = (img.data[k] + img.data[k + 1] + img.data[k + 2]) / 3;
    if (v > 70) ink++;
    if (v > 70 && v < 190) mid++;
  }
  return mid / Math.max(1, ink);
}

test('render: a number that steps while the picture streaks is taken from one exposure, so it reads as one number', needs, () => {
  const dir = mkdtempSync(join(tmpdir(), 'throughline-render-'));
  try {
    const said = render(fixture('steps.html'), join(dir, 'steps.mp4'), ['--from', '0.8', '--to', '1.2']);
    assert.match(said, /12 frames blurred \(12 with their steps kept sharp\)/);
    render(`${fixture('steps.html')}?case=plain`, join(dir, 'plain.mp4'), ['--from', '0.8', '--to', '1.2']);
    // the box on screen: the act (1600 × 900) fills 0.9 of the 1280 × 720 frame, so it is at 64, 36, scaled 0.72
    const box = [64 + 260 * 0.72, 36 + 120 * 0.72, 64 + 960 * 0.72, 36 + 360 * 0.72].map(Math.round);
    // every frame of the part: a sharp number has half-tones only along the edges of its letters
    const sharp = frames(join(dir, 'steps.mp4')).map(f => smeared(f, box)), smear = frames(join(dir, 'plain.mp4')).map(f => smeared(f, box));
    assert.equal(sharp.length, 12);
    const mean = v => v.reduce((a, b) => a + b, 0) / v.length;
    assert.ok(mean(smear) > 0.12, `without steps the number is a smear: ${smear.map(v => v.toFixed(2))}`);
    assert.ok(Math.max(...sharp) < 0.08 && mean(sharp) < mean(smear) / 3, `with steps it is sharp: ${sharp.map(v => v.toFixed(2))} against ${smear.map(v => v.toFixed(2))}`);
    // a box that slides about 1100 px a second on screen (18 px while the shutter is open) is moving: it streaks with the rest, it is not cut out of one exposure
    const sliding = render(`${fixture('steps.html')}?case=sliding`, join(dir, 'sliding.mp4'), ['--from', '0.8', '--to', '1.2']);
    assert.match(sliding, /12 frames blurred \(0 with their steps kept sharp\)/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('render --sound: the film\'s score is mixed and laid in, and a part of the film gets the same part of the sound', needs, () => {
  const dir = mkdtempSync(join(tmpdir(), 'throughline-render-'));
  try {
    const rate = 48000, tick = new Float32Array(0.08 * rate).map((_, i) => 0.3 * Math.sin(2 * Math.PI * 880 * i / rate) * Math.exp(-i / rate / 0.02));
    writeWav(join(dir, 'tick.wav'), { rate, channels: [tick] });
    const film = `${fixture('sound.html')}?case=lockstep&dir=${encodeURIComponent(dir)}`;
    const said = render(film, join(dir, 'part.mp4'), ['--sound', '--from', '6', '--to', '7', '--scale', '0.5']);
    assert.match(said, /sound: 12 hits/);
    const streams = spawnSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_type,duration', '-of', 'csv=p=0', join(dir, 'part.mp4')], { encoding: 'utf8' }).stdout.trim().split('\n');
    assert.deepEqual(streams.map(l => l.split(',')[0]).sort(), ['audio', 'video']);
    // the second act's six ticks are at 6.0 + 0.5 … 0.9 s of the film; from 6 s on, that is 0.5 … 0.9 s into the part:
    // the part's first half second is silent, the next is not
    const pcm = spawnSync('ffmpeg', ['-loglevel', 'error', '-i', join(dir, 'part.mp4'), '-f', 'f32le', '-ac', '1', '-ar', '48000', '-'], { maxBuffer: 1 << 26 }).stdout;
    const x = new Float32Array(pcm.buffer, pcm.byteOffset, pcm.byteLength / 4), loud = (a, b) => { let e = 0; for (let i = Math.round(a * rate); i < Math.round(b * rate); i++) e = Math.max(e, Math.abs(x[i] || 0)); return e; };
    assert.ok(loud(0.05, 0.4) < 0.01, `silent before the ticks (${loud(0.05, 0.4)})`);
    assert.ok(loud(0.5, 0.95) > 0.02, `the ticks (${loud(0.5, 0.95)})`);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

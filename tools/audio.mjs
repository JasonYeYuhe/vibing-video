// audio — reading, measuring and writing sound, and finding the beat of a song. A library: tools/music.mjs is its
// command line, and other tools import it.
//
//   import { decode, writeWav, analyse, features, click } from './audio.mjs';
//   const song = await decode('song.mp3', { rate: 44100, channels: 2 });  // { rate, channels: [Float32Array…], duration }
//   const map = await analyse('song.mp3');                    // tempo, beat grid, bar lines, quiet gaps, warnings
//   const table = await features('song.mp3', { fps: 30 });    // one row of band energies per video frame
//   writeWav('out/click.wav', click(map, { track: 'song.mp3' }));
//
// ffmpeg (on PATH) does the reading, so anything it can open works, and it takes off the silence an mp3 or AAC encoder
// adds at the start: every time here is a time in the song as it plays.
//
// How the beat is found (analyse). The song is read at 22,050 Hz, mono, and looked at through 46 ms windows every
// 256 samples (11.6 ms). In each window the power in six bands (below 150 Hz, then to 400, 1k, 2.5k, 6k and 11k Hz) is
// raised to the power 0.3, which is roughly how loudness grows with power, and the onset strength is the sum of how
// much louder each band got since the window before. (Summing that over single FFT bins instead would let a quiet
// hi-hat, spread over hundreds of bins, outvote a kick that sits in five.) The lowest band on its own is the bass.
// Tempo: the autocorrelation of the onset strength at the lag of every tempo from `min` to `max`, plus half of it at
// twice the lag (so busy off-beats do not win at double speed), weighed mildly towards 120 BPM, which settles a choice
// between tempos an octave apart. Then period and phase are fitted together: a comb of evenly spaced teeth slides over
// the whole song, and the one that lands on the most onset strength is the grid. Its teeth are moved 5 ms later,
// because a window hears a sound coming before its centre reaches it. Bar lines: of the `meter` beats a bar could
// start on, the one whose bar lines carry the most bass onset strength.
// confidence (0…1): how strong the onsets on the beats typically are (the median, so a few big hits cannot carry it)
// against a grid laid anywhere else. Under 0.35 the map says the beat is uncertain.
// gaps: stretches of 0.25 s or more, after the music starts and before it ends, at least 30 dB below its typical
// level (the 70th percentile of its 11.6 ms levels).
//
// features: one row per video frame (frame i covers i/fps … (i+1)/fps; there are ceil(duration · fps) rows):
//   [ energy in each band…, total energy, spectral flatness ]
// measured through a Hann window centred on the frame (at least 1,024 samples, 46 ms, so the lowest band is resolved).
// Energies are in decibels mapped onto 0…1 per column: 1 is that column's loud end in this track (its 99th
// percentile, so a lone click does not set the scale), 0 is 40 dB below that or quieter. A column that is silent all
// through stays 0. Flatness is not rescaled: about 0 for a pure tone (and for silence), about 0.56 for white noise.

import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

// ───────────────────────────────────────────────────────────── reading and writing

const ffmpegArgs = (file, rate, channels) =>
  ['-v', 'error', '-nostdin', '-i', file, '-vn', '-f', 'f32le', '-ac', String(channels), '-ar', String(rate), '-'];

function located(path) {
  const file = resolve(path);
  if (!existsSync(file)) throw new Error(`No audio at ${file}`);
  return file;
}

function split(bytes, rate, channels, file) {
  const n = Math.floor(bytes.length / 4 / channels);
  if (!n) throw new Error(`${file} holds no audio`);
  // copy into a buffer of our own: the bytes ffmpeg sent may start anywhere, and a Float32Array needs a multiple of 4
  const all = new Float32Array(n * channels);
  new Uint8Array(all.buffer).set(bytes.subarray(0, n * channels * 4));
  const out = Array.from({ length: channels }, () => new Float32Array(n));
  for (let i = 0, j = 0; i < n; i++) for (let c = 0; c < channels; c++) out[c][i] = all[j++];
  return { rate, channels: out, duration: n / rate };
}

const failed = (file, stderr) => new Error(`ffmpeg could not read ${file}: ${String(stderr).trim().split('\n').pop() || 'it did not say why'}`);
const missing = err => (err.code === 'ENOENT' ? new Error('ffmpeg is not on PATH, and it is what reads audio') : err);

/** Any file ffmpeg can read → { rate, channels: [Float32Array per channel], duration (s) }. */
export async function decode(path, { rate = 22050, channels = 1 } = {}) {
  const file = located(path);
  return new Promise((ok, fail) => {
    const ff = spawn('ffmpeg', ffmpegArgs(file, rate, channels), { stdio: ['ignore', 'pipe', 'pipe'] });
    const out = [], err = [];
    ff.stdout.on('data', c => out.push(c));
    ff.stderr.on('data', c => err.push(c));
    ff.on('error', e => fail(missing(e)));
    ff.on('close', code => {
      if (code !== 0) return fail(failed(file, Buffer.concat(err)));
      try { ok(split(Buffer.concat(out), rate, channels, file)); } catch (e) { fail(e); }
    });
  });
}

/** decode(), but without waiting: for click(), which hands back sound rather than a promise. */
export function decodeSync(path, { rate = 22050, channels = 1 } = {}) {
  const file = located(path);
  const ff = spawnSync('ffmpeg', ffmpegArgs(file, rate, channels), { maxBuffer: 2 ** 31 - 1 });
  if (ff.error) throw missing(ff.error);
  if (ff.status !== 0) throw failed(file, ff.stderr);
  return split(ff.stdout, rate, channels, file);
}

/** { rate, channels } → a 16-bit PCM WAV file. Samples outside −1…1 are clipped; the folder is made if need be. */
export function writeWav(path, { rate, channels }) {
  const k = channels.length, n = channels[0].length, bytes = n * k * 2;
  const buf = new ArrayBuffer(44 + bytes), head = new DataView(buf), pcm = new Int16Array(buf, 44);
  const text = (at, s) => { for (let i = 0; i < s.length; i++) head.setUint8(at + i, s.charCodeAt(i)); };
  text(0, 'RIFF'); head.setUint32(4, 36 + bytes, true); text(8, 'WAVE');
  text(12, 'fmt '); head.setUint32(16, 16, true); head.setUint16(20, 1, true); head.setUint16(22, k, true);
  head.setUint32(24, rate, true); head.setUint32(28, rate * k * 2, true); head.setUint16(32, k * 2, true);
  head.setUint16(34, 16, true); text(36, 'data'); head.setUint32(40, bytes, true);
  for (let i = 0, j = 0; i < n; i++) for (let c = 0; c < k; c++) {
    const s = Math.max(-1, Math.min(1, channels[c][i] || 0));          // `|| 0`: a NaN is written as silence
    pcm[j++] = Math.round(s < 0 ? s * 32768 : s * 32767);
  }
  mkdirSync(dirname(resolve(path)), { recursive: true });
  writeFileSync(path, new Uint8Array(buf));
}

// ───────────────────────────────────────────────────────────── measuring

/** amplitude → dBFS, never below −120 */
export const dB = x => (x > 0 ? Math.max(-120, 20 * Math.log10(x)) : -120);

const span = (s, from, to) => [Math.max(0, Math.round(from)), Math.min(s.length, Math.round(to))];

/** root mean square of samples [from, to) */
export function rms(samples, from = 0, to = samples.length) {
  const [a, b] = span(samples, from, to);
  let sum = 0;
  for (let i = a; i < b; i++) sum += samples[i] * samples[i];
  return b > a ? Math.sqrt(sum / (b - a)) : 0;
}

/** largest |sample| in [from, to) */
export function peak(samples, from = 0, to = samples.length) {
  const [a, b] = span(samples, from, to);
  let most = 0;
  for (let i = a; i < b; i++) most = Math.max(most, Math.abs(samples[i]));
  return most;
}

const twiddles = new Map();
/** In-place radix-2 FFT of (re, im); the length must be a power of two. */
export function fft(re, im) {
  const n = re.length;
  if (n < 1 || n & (n - 1) || im.length !== n) throw new Error(`fft: re and im need one power-of-two length (got ${n}, ${im.length})`);
  let w = twiddles.get(n);
  if (!w) {
    w = { cos: new Float64Array(n / 2), sin: new Float64Array(n / 2) };
    for (let i = 0; i < n / 2; i++) { w.cos[i] = Math.cos(2 * Math.PI * i / n); w.sin[i] = -Math.sin(2 * Math.PI * i / n); }
    twiddles.set(n, w);
  }
  for (let i = 1, j = 0; i < n; i++) {                                   // into bit-reversed order
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { let s = re[i]; re[i] = re[j]; re[j] = s; s = im[i]; im[i] = im[j]; im[j] = s; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const half = len >> 1, step = n / len;
    for (let i = 0; i < n; i += len) for (let k = 0; k < half; k++) {
      const a = i + k, b = a + half, wr = w.cos[k * step], wi = w.sin[k * step];
      const xr = re[b] * wr - im[b] * wi, xi = re[b] * wi + im[b] * wr;
      re[b] = re[a] - xr; im[b] = im[a] - xi; re[a] += xr; im[a] += xi;
    }
  }
}

/**
 * The power in each band, through Hann windows of `size` samples centred on `centres` (sample indices), scaled so
 * that a sine of amplitude A shows A²/2 in its band, as its mean square would. → { power: [per band], total, flatness }
 */
function bandPower(x, rate, centres, size, bands, { flatness = false } = {}) {
  const half = size / 2, hann = new Float64Array(size);
  let sq = 0;
  for (let i = 0; i < size; i++) { hann[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / size); sq += hann[i] * hann[i]; }
  const scale = 2 / (size * sq), hz = rate / size, top = half - 1, low = Math.max(1, Math.ceil(20 / hz));
  const band = new Int16Array(half).fill(-1);                           // bin → the first band that holds it
  for (let k = 1; k <= top; k++) band[k] = bands.findIndex(([lo, hi]) => k * hz >= lo && k * hz < hi);
  const power = bands.map(() => new Float64Array(centres.length)), total = new Float64Array(centres.length);
  const flat = flatness ? new Float64Array(centres.length) : null;
  const re = new Float64Array(size), im = new Float64Array(size);
  for (let f = 0; f < centres.length; f++) {
    const from = centres[f] - half;
    for (let i = 0; i < size; i++) { const j = from + i; re[i] = j >= 0 && j < x.length ? x[j] * hann[i] : 0; im[i] = 0; }
    fft(re, im);
    let all = 0, logs = 0;
    for (let k = 1; k <= top; k++) {
      const p = (re[k] * re[k] + im[k] * im[k]) * scale;
      if (band[k] >= 0) power[band[k]][f] += p;
      if (k >= low) { all += p; if (flat) logs += Math.log(p + 1e-30); }  // total and flatness: from 20 Hz up
    }
    total[f] = all;
    if (flat) flat[f] = all > 1e-10 ? Math.min(1, Math.exp(logs / (top - low + 1)) / (all / (top - low + 1))) : 0;
  }
  return { power, total, flatness: flat };
}

const toMono = chans => {
  if (chans.length === 1) return chans[0];
  const out = new Float32Array(chans[0].length);
  for (const c of chans) for (let i = 0; i < out.length; i++) out[i] += c[i] / chans.length;
  return out;
};

// For sound handed in already decoded at another rate: ffmpeg resamples it too, so it comes out as a path would.
function resample(x, from, to) {
  if (from === to) return x;
  const args = ['-v', 'error', '-f', 'f32le', '-ar', String(from), '-ac', '1', '-i', '-', '-f', 'f32le', '-ar', String(to), '-'];
  const ff = spawnSync('ffmpeg', args, { input: Buffer.from(x.buffer, x.byteOffset, x.byteLength), maxBuffer: 2 ** 31 - 1 });
  if (ff.error) throw missing(ff.error);
  if (ff.status !== 0) throw failed('the sound handed in', ff.stderr);
  return split(ff.stdout, to, 1, 'the sound handed in').channels[0];
}

// a path, or { rate, channels } already decoded → { x (mono), rate, duration, file }
async function mono(src, rate) {
  if (typeof src === 'string') { const d = await decode(src, { rate }); return { x: d.channels[0], rate, duration: d.duration, file: src }; }
  if (!src?.channels?.length || !(src.rate > 0)) throw new Error('give a path, or decoded sound: { rate, channels: [Float32Array…] }');
  const x = resample(toMono(src.channels), src.rate, rate);
  return { x, rate, duration: x.length / rate, file: null };
}

const round = (n, d) => Math.round(n * 10 ** d) / 10 ** d;
const mean = e => { let s = 0; for (const v of e) s += v; return e.length ? s / e.length : 0; };
const percentile = (xs, q) => {
  const s = Float64Array.from(xs).sort();
  return s.length ? s[Math.min(s.length - 1, Math.floor(q * s.length))] : 0;
};

// ───────────────────────────────────────────────────────────── the beat

const RATE = 22050, SIZE = 1024, HOP = 256, STEP = HOP / RATE;            // 11.6 ms between onset frames
const ONSET_BANDS = [[20, 150], [150, 400], [400, 1000], [1000, 2500], [2500, 6000], [6000, 11025]];
// A window's onset strength rises before the sound it hears starts, as the window reaches the sound before its centre
// does. Measured with these settings on kicks, snares, clicks and plucks: 3 to 8 ms early. The grid is moved 5 ms.
const LEAD = 0.005;
const QUIET = 30;                                                        // dB under the typical level that is a pause
const SURE = 0.35;                                                       // confidence under which the beat is a guess

// linear interpolation into an envelope at a fractional frame; outside it, 0
const at = (e, i) => {
  const j = Math.floor(i);
  return j < 0 || j + 1 >= e.length ? 0 : e[j] + (e[j + 1] - e[j]) * (i - j);
};

// the values of `e` under the teeth of a comb (phase and period in frames) that fall between frames a and b
function teeth(e, phase, period, a, b) {
  const v = [];
  for (let i = phase + Math.ceil((a - phase) / period) * period; i <= b; i += period) v.push(at(e, i));
  return v;
}
// their mean (the searches call this a great many times, so it does not build the list)
function comb(e, phase, period, a, b) {
  let sum = 0, n = 0;
  for (let i = phase + Math.ceil((a - phase) / period) * period; i <= b; i += period, n++) sum += at(e, i);
  return n ? sum / n : 0;
}

// the phase (frames, 0…period) at which a comb of this period lands on the most of `e`, to a fraction of a frame
function bestPhase(e, period, a, b) {
  const step = 0.5, scores = [];
  for (let ph = 0; ph < period; ph += step) scores.push(comb(e, ph, period, a, b));
  let k = 0;
  for (let i = 1; i < scores.length; i++) if (scores[i] > scores[k]) k = i;
  // a parabola through the best score and its neighbours (round the circle) puts the peak between steps
  const l = scores[(k - 1 + scores.length) % scores.length], m = scores[k], r = scores[(k + 1) % scores.length];
  const d = l - 2 * m + r < 0 ? Math.max(-0.5, Math.min(0.5, (l - r) / (2 * (l - 2 * m + r)))) : 0;
  return { phase: (((k + d) * step) % period + period) % period, score: m };
}

function smooth(e) {
  const out = new Float64Array(e.length);
  for (let i = 0; i < e.length; i++) out[i] = 0.25 * (e[i - 1] ?? e[i]) + 0.5 * e[i] + 0.25 * (e[i + 1] ?? e[i]);
  return out;
}

/**
 * Where the beats, bar lines and pauses of a song are. `src` is a path, or sound already decoded ({ rate, channels }).
 * → { file, duration, bpm, beat, offset, meter, downbeat, confidence, beats, bars: [{ n, t, loud }],
 *     gaps: [{ from, to }], phase: { full, bass, apart }, warnings }
 * All times in seconds. `beat` is the time from one beat to the next, `offset` the first beat once the music has
 * started, `downbeat` the first bar line; `beats` runs from `offset` to the end of the music, and `bars` from
 * `downbeat` to the last bar line with music after it (n counts from 1; `loud` is the bar's RMS level in dBFS).
 * `phase.full` and `phase.bass` are the first beat as the full band and the bass alone would put it, and `apart` how
 * far apart those are in beats (0…0.5); `bass` and `apart` are null when there is nothing below 150 Hz.
 */
export async function analyse(src, { meter = 4, min = 60, max = 200 } = {}) {
  meter = Number(meter); min = Number(min); max = Number(max);
  if (!Number.isInteger(meter) || meter < 1) throw new Error(`meter must be a whole number of beats, 1 or more (got ${meter})`);
  if (!(min > 0 && max > min)) throw new Error(`the tempo range must run from a positive min up to a larger max (got ${min}…${max})`);
  const { x, rate, duration, file } = await mono(src, RATE);
  const name = file || 'the sound', warnings = [];

  // ── how loud, hop by hop: for the pauses, for where the music starts and ends, and for the level of each bar
  const hops = Math.floor(x.length / HOP), level = new Float64Array(hops);
  for (let n = 0; n < hops; n++) level[n] = dB(rms(x, n * HOP, (n + 1) * HOP));
  const heard = level.filter(v => v > -90);           // typical of the sound, not of the silence between sparse hits
  if (!heard.length) throw new Error(`${name} is silent: there is no beat to find`);
  const quiet = percentile(heard, 0.7) - QUIET;
  let first = 0, last = hops - 1;
  while (first < hops && level[first] < quiet) first++;
  while (last >= 0 && level[last] < quiet) last--;
  const start = first * STEP, end = (last + 1) * STEP;
  if (end - start < 2) throw new Error(`${name} has under 2 s of sound: too little to find a beat in`);

  const gaps = [];
  for (let n = first; n <= last; n++) {
    if (level[n] >= quiet) continue;
    let m = n;
    while (m + 1 <= last && level[m + 1] < quiet) m++;
    if ((m + 1 - n) * STEP >= 0.25) gaps.push({ from: round(n * STEP, 3), to: round((m + 1) * STEP, 3) });
    n = m;
  }

  // ── onset strength: how much louder each band got since the window before, summed over the bands
  const frames = Math.floor(x.length / HOP) + 1;
  const { power } = bandPower(x, rate, Array.from({ length: frames }, (_, n) => n * HOP), SIZE, ONSET_BANDS);
  const full = new Float64Array(frames), bass = new Float64Array(frames);
  for (let b = 0; b < power.length; b++) {
    let before = Math.pow(power[b][0], 0.3);
    for (let n = 1; n < frames; n++) {
      const now = Math.pow(power[b][n], 0.3), rise = Math.max(0, now - before);
      full[n] += rise;
      if (b === 0) bass[n] = rise;
      before = now;
    }
  }
  const fullMean = mean(full), bassMean = mean(bass), hasBass = bassMean > 0.02 * fullMean;
  // the two scaled to a mean of 1 each and added: the bass gets a say of its own besides its part in the full band
  const both = new Float64Array(frames);
  for (let n = 0; n < frames; n++) both[n] = full[n] / (fullMean || 1) + (hasBass ? bass[n] / bassMean : 0);
  const E = smooth(both), F = smooth(full), B = smooth(bass), level0 = mean(E);

  // ── tempo: the autocorrelation at each candidate's lag, and half of it at twice the lag, leaning gently to 120 BPM
  const longest = Math.ceil(2 * 60 / min / STEP) + 2, avg = mean(both), dev = both.map(v => v - avg);
  const acf = new Float64Array(longest + 1);
  for (let l = 0; l <= longest && l < frames; l++) {
    let s = 0;
    for (let n = 0; n + l < frames; n++) s += dev[n] * dev[n + l];
    acf[l] = s / (frames - l);
  }
  const r = lag => at(acf, lag) / (acf[0] || 1);
  let guess = min, best = -Infinity;
  for (let bpm = min; bpm <= max + 1e-9; bpm += 0.2) {
    const lag = 60 / bpm / STEP, s = Math.max(0, r(lag) + 0.5 * r(2 * lag)) * Math.exp(-0.5 * Math.log2(bpm / 120) ** 2);
    if (s > best) { best = s; guess = bpm; }
  }

  // ── period and phase together: within 3 % of that tempo, the comb that lands on the most onset strength
  const a = Math.floor(start / STEP), z = Math.ceil(end / STEP), p0 = 60 / guess / STEP;
  let fit = { period: p0, phase: 0, score: -Infinity };
  for (let p = p0 * 0.97; p <= p0 * 1.03; p += p0 * 0.0004) {
    const { phase, score } = bestPhase(E, p, a, z);
    if (score > fit.score) fit = { period: p, phase, score };
  }
  const period = fit.period, beat = period * STEP, bpm = 60 / beat;

  const typicalOn = phase => percentile(teeth(E, phase, period, a, z), 0.5);
  const elsewhere = [];
  for (let ph = 0; ph < period; ph++) elsewhere.push(typicalOn(ph));
  const on = typicalOn(fit.phase), floor = 0.1 * level0;                // the floor keeps a song without onsets near 0
  const confidence = Math.max(0, Math.min(1, (on - percentile(elsewhere, 0.5)) / (on + floor)));
  const sure = confidence >= SURE;
  if (!sure) warnings.push(`The beat is uncertain (confidence ${round(confidence, 2)}): the music may have no steady pulse, and the grid may be wrong. Listen to it with --click.`);

  // the first beat, in seconds, of a grid whose phase is φ frames: the first once the music has started
  const firstBeat = phase => {
    let t = phase * STEP + LEAD;
    t -= Math.floor((t - (start - 0.25 * beat)) / beat) * beat;
    while (t < 0) t += beat;
    return t;
  };
  const apartOf = (s, t) => { const d = (((s - t) / beat) % 1 + 1) % 1; return Math.min(d, 1 - d); };
  const offset = firstBeat(fit.phase), beats = [];
  for (let t = offset; t <= end; t += beat) beats.push(round(t, 3));

  // ── the bass against the full band: do they put the beat in the same place?
  const fullPhase = firstBeat(bestPhase(F, period, a, z).phase);
  const bassPhase = hasBass ? firstBeat(bestPhase(B, period, a, z).phase) : null;
  const apart = hasBass ? apartOf(fullPhase, bassPhase) : null;
  if (sure && apart > 0.25) {
    const follows = apartOf(offset, bassPhase) <= apartOf(offset, fullPhase) ? 'the kick' : 'the full mix';
    warnings.push(`The kick and the full mix put the beat in different places, ${round(apart, 2)} of a beat apart (kick ${round(bassPhase, 3)} s, full mix ${round(fullPhase, 3)} s); the grid follows ${follows}. Listen to it with --click before cutting to it.`);
  }

  // ── bar lines: the beat of the bar whose lines carry the most bass onset strength
  const low = hasBass ? B : F, weight = [];
  for (let j = 0; j < meter; j++) weight.push(comb(low, (offset - LEAD) / STEP + j * period, meter * period, a, z));
  const j = weight.indexOf(Math.max(...weight)), downbeat = offset + j * beat;
  const runnerUp = Math.max(0, ...weight.filter((_, k) => k !== j));
  if (sure && meter > 1 && runnerUp > 0.75 * weight[j]) warnings.push(`No beat stands out as the first of a bar (the bass is about as strong on ${weight.filter(w => w > 0.75 * weight[j]).length} of the ${meter}), so the bar lines are a guess: check them by ear with --click.`);
  const bars = [];
  for (let t = downbeat, n = 1; t < end - 0.25 * beat; t += meter * beat, n++) {
    bars.push({ n, t: round(t, 3), loud: round(dB(rms(x, t * rate, Math.min(t + meter * beat, duration) * rate)), 1) });
  }

  // ── does the tempo hold? Fit the phase again in every two bars on their own and, where it lands clearly, see how
  // far that is from the grid. One tempo fitted to a song that drifts is right in the middle and wrong at the ends.
  const width = Math.max(8, 2 * meter) * period, shifts = [];
  let windows = 0;
  for (let from = a; from + width <= z; from += width / 2, windows++) {
    const s = [];
    for (let d = -0.5 * period; d < 0.5 * period; d += 0.5) s.push(comb(E, fit.phase + d, period, from, from + width));
    const k = s.indexOf(Math.max(...s));
    if ((s[k] - percentile(s, 0.5)) / (s[k] + floor) >= 0.5) shifts.push({ at: from, by: (k * 0.5 - 0.5 * period) * STEP });
  }
  if (shifts.length >= 4 && shifts.length >= windows / 2) {
    // each window with its neighbours (the median of three, the mean of two at the ends), so that one window caught
    // by a syncopation is not taken for a drift
    const steady = shifts.map((s, i) => {
      const near = shifts.slice(Math.max(0, i - 1), i + 2).map(q => q.by);
      return { at: s.at, by: near.length === 3 ? percentile(near, 0.5) : (near[0] + near[near.length - 1]) / 2 };
    });
    const worst = steady.reduce((w, s) => (Math.abs(s.by) > Math.abs(w.by) ? s : w));
    if (Math.abs(worst.by) > Math.max(0.08 * beat, 0.04)) {
      const along = (worst.at - a) / (z - a), where = along < 1 / 3 ? 'early in the track' : along > 0.5 ? 'late in the track' : 'in the middle of the track';
      warnings.push(`The tempo drifts: ${where} the beats land about ${Math.round(Math.abs(worst.by) * 1000)} ms ${worst.by > 0 ? 'after' : 'before'} the grid, which is one steady tempo fitted to the whole song. Check it with --click; cut the song into parts and map each if the drift matters.`);
    }
  }

  if (bpm < min * 1.03 || bpm > max * 0.97) warnings.push(`The tempo found, ${round(bpm, 1)} BPM, is at the edge of the range searched (${min}…${max}); the real one may lie outside it, or be half or double this.`);

  return {
    file, duration: round(duration, 3), bpm: round(bpm, 2), beat: round(beat, 6), offset: round(offset, 3), meter,
    downbeat: round(downbeat, 3), confidence: round(confidence, 2), beats, bars, gaps,
    phase: { full: round(fullPhase, 3), bass: hasBass ? round(bassPhase, 3) : null, apart: hasBass ? round(apart, 2) : null },
    warnings,
  };
}

// ───────────────────────────────────────────────────────────── per-frame energies

/** One row per video frame: [energy in each band…, total, flatness]; the header says how they are scaled. */
export async function features(src, { fps = 30, bands = [[20, 150], [150, 1000], [1000, 4000], [4000, 11000]] } = {}) {
  fps = Number(fps);
  if (!(fps > 0)) throw new Error(`fps must be positive (got ${fps})`);
  const rate = Math.max(...bands.map(b => b[1])) > RATE / 2 ? 44100 : RATE;  // a band above 11 kHz needs a higher rate
  const { x, duration } = await mono(src, rate);
  const count = Math.ceil(duration * fps - 1e-9);
  const size = Math.max(1024, 2 ** Math.ceil(Math.log2(rate / fps)));
  const centres = Array.from({ length: count }, (_, i) => Math.round((i + 0.5) / fps * rate));
  const { power, total, flatness } = bandPower(x, rate, centres, size, bands, { flatness: true });
  const scaled = [...power, total].map(col => {
    const db = col.map(p => 10 * Math.log10(p + 1e-12)), top = percentile(db, 0.99);
    return top < -90 ? db.map(() => 0) : db.map(v => Math.max(0, Math.min(1, 1 + (v - top) / 40)));
  });
  const frames = Array.from({ length: count }, (_, i) => [...scaled.map(col => round(col[i], 4)), round(flatness[i], 4)]);
  const columns = [...bands.map(([lo, hi]) => `${lo}-${hi} Hz`), 'total', 'flatness'];
  return { fps, duration: round(duration, 3), bands, columns, frames };
}

// ───────────────────────────────────────────────────────────── the grid, to listen to

function tick(out, rate, t, hz, amp) {
  const from = Math.round(t * rate);
  for (let i = Math.max(0, -from); i < 0.04 * rate && from + i < out.length; i++) {
    const s = i / rate;
    out[from + i] += amp * Math.exp(-s / 0.012) * (Math.sin(2 * Math.PI * hz * s) + 0.3 * Math.sin(4 * Math.PI * hz * s));
  }
}

/**
 * A tick on every beat of `map` and a louder, higher one on every bar line, over the song (`track`: a path, or sound
 * already decoded) at a lower level if one is given. → { rate, channels: [Float32Array] }, ready for writeWav().
 */
export function click(map, { rate = 44100, track, duration } = {}) {
  let bed = null;
  if (track) bed = typeof track === 'string' ? decodeSync(track, { rate }).channels[0] : resample(toMono(track.channels), track.rate, rate);
  const length = duration ?? Math.max(map.duration || 0, bed ? bed.length / rate : 0);
  const out = new Float32Array(Math.ceil(length * rate));
  if (bed) for (let i = 0; i < Math.min(bed.length, out.length); i++) out[i] = 0.4 * bed[i];
  const lines = (map.bars || []).map(b => b.t);
  for (const t of map.beats) if (!lines.some(l => Math.abs(l - t) < 0.005)) tick(out, rate, t, 1100, 0.4);
  for (const t of lines) tick(out, rate, t, 1760, 0.75);
  // a loud song under loud ticks could clip: bring the whole mix down rather than flatten the peaks
  const top = peak(out);
  if (top > 0.98) for (let i = 0; i < out.length; i++) out[i] *= 0.98 / top;
  return { rate, channels: [out] };
}

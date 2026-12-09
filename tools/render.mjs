#!/usr/bin/env node
// render — film.html → mp4, frame by frame, with real motion blur.
//
//   node tools/render.mjs films/demo/film.html --out out/demo.mp4          draft: the film's own size and frame rate
//   node tools/render.mjs films/demo/film.html --out out/demo-4k.mp4 --final   twice the size, 60 fps
//
//   --shutter 180     shutter angle in degrees; 0 turns motion blur off
//   --gap 3           most px a moving thing may travel between two exposures of one frame
//   --samples 64      most exposures per frame          --min 1   fewest exposures per frame
//                     (it was 24 until 0.4.1: a thin line crossing more than 72 px while the shutter was open then showed as
//                     separate strands. In the sample films 3 to 24 frames each were held back by it, and lifting it costs
//                     2 to 6 % more exposures.)
//   --fps / --scale   override frame rate / pixel scale  --from 2 --to 5   render part of the film (seconds)
//   --workers N       browsers rendering in parallel (default: cores − 2, at most 8)
//   --audio file      mux a finished sound mix          --crf 16  quality of the final encode
//   --sound           mix the film's own score (tools/mix.mjs) and put it in
//
// Motion blur: a camera gathers light for as long as its shutter is open, so a moving thing leaves a streak.
// A screenshot is an instant, so fast moves strobe. For every frame the renderer asks the film how far things
// travel while the shutter is open, takes enough exposures across that time to keep them `gap` px apart, and
// averages them in linear light. Frames in which nothing travels get one exposure and cost nothing extra.
//
// What an act switches in steps on purpose (`steps`: a counter, a price, the captions) is not a movement, and averaged
// it is a smear of two numbers. In a blurred frame those boxes are taken from the one exposure nearest the frame's own
// instant, with a soft edge of a few pixels, so the number reads as one number while the picture around it streaks.
// Only boxes that move no more than 2 × `gap` px on screen while the shutter is open: one the camera carries across
// the frame is moving, and blurs with the rest. (Measured in films/sound: a price drifting 4 px with a slow camera
// smeared into two numbers when it was left blurred; one carried 7.7 px by a handoff stood sharp beside its own
// streaking label when it was not.) Boxes that cover more than a quarter of the frame are left blurred too.

import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { availableParallelism, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { args, open, fmt, split } from './shared.mjs';
import { decode } from './png.mjs';
import { writeWav } from './audio.mjs';
import { mix } from './mix.mjs';

const a = args();

if (a.worker) await worker(JSON.parse(a.worker));
else await main();

// ───────────────────────────────────────────────────────────── the parent: plan, fan out, join

async function main() {
  if (!a._[0]) { console.error('usage: node tools/render.mjs <film.html> --out film.mp4 [--final] [--shutter 180] [--workers N]'); process.exit(2); }
  const started = Date.now(), out = resolve(a.out || 'out/film.mp4');
  const scale = Number(a.scale || (a.final ? 2 : 1)), shutter = Number(a.shutter ?? 180);
  const gap = Number(a.gap || 3), most = Number(a.samples || 64), least = Number(a.min || 1);
  mkdirSync(dirname(out), { recursive: true });
  const tmp = mkdtempSync(join(a.tmp || tmpdir(), 'throughline-render-'));

  try {
    // plan: how many exposures does each frame need?
    const { browser, page, film } = await open(a._[0], { tmp });
    const fps = Number(a.fps || (a.final ? 60 : film.fps)), open_ = shutter / 360 / fps;
    const first = Math.round(Number(a.from || 0) * fps), end = Math.min(Math.round(Number(a.to || film.duration) * fps), Math.round(film.duration * fps));
    const plan = await page.eval(`(() => {
      const out = [], crisp = [], W = throughline.width, H = throughline.height;
      for (let i = ${first}; i < ${end}; i++) {
        const t = i / ${fps}, far = ${open_} > 0 ? throughline.travel(t - ${open_ / 2}, t + ${open_ / 2}) : 0;
        const n = Math.max(${least}, Math.min(${most}, Math.ceil(far / ${gap})));
        out.push(n);
        // a box is kept sharp only if it stays nearly where it is while the shutter is open: one the camera carries
        // along is moving, and streaks with everything else
        let keep = [];
        if (n > 1 && throughline.steps) {
          const a = throughline.steps(t - ${open_ / 2}), z = throughline.steps(t + ${open_ / 2});
          const still = (b, list) => list.some(c => Math.max(...c.map((v, k) => Math.abs(v - b[k]))) <= ${2 * gap});
          keep = throughline.steps(t).filter(b => (b[2] - b[0]) * (b[3] - b[1]) <= W * H / 4 && still(b, a) && still(b, z)).map(b => b.map(v => Math.round(v)));
        }
        crisp.push(keep);
      }
      return { out, crisp };
    })()`);
    const samples = plan.out, crisp = plan.crisp;
    let audio = a.audio ? resolve(a.audio) : null, mixed = null;
    if (a.sound) {
      const [sound, cues] = await Promise.all([page.eval('throughline.sound'), page.eval('throughline.cues()')]);
      mixed = await mix({ ...film, sound }, cues, dirname(resolve(split(a._[0]).file)));
      audio = join(tmp, 'mix.wav');
      writeWav(audio, mixed);
    }
    await browser.close();

    const frames = samples.length, captures = samples.reduce((x, y) => x + y, 0);
    const want = Math.max(1, Math.min(Number(a.workers) || 8, Number(a.workers) || availableParallelism() - 2, frames));
    // contiguous shares of the film with about the same number of exposures in each
    const jobs = [];
    for (let w = 0, at = 0, done = 0; w < want && at < frames; w++) {
      const target = (captures - done) / (want - w);
      let to = at, sum = 0;
      while (to < frames && (sum < target || w === want - 1)) sum += samples[to++];
      jobs.push({ film: a._[0], from: first + at, to: first + to, samples: samples.slice(at, to), crisp: crisp.slice(at, to), fps, scale, open: open_, width: film.width, height: film.height, tmp, out: join(tmp, `part-${String(w).padStart(2, '0')}.mkv`) });
      at = to; done += sum;
    }
    console.log(`\nVibing Video · render · ${a._[0]}`);
    console.log(`  ${frames} frames · ${film.width * scale}×${film.height * scale} · ${fps} fps · shutter ${shutter}° · ${captures} exposures (up to ${Math.max(...samples)} a frame) · ${jobs.length} workers`);

    // fan out
    const progress = jobs.map(() => 0);
    const show = () => { if (process.stdout.isTTY) process.stdout.write(`\r  ${Math.round(100 * progress.reduce((x, y) => x + y, 0) / captures)} %  `); };
    await Promise.all(jobs.map((job, w) => new Promise((done, fail) => {
      const child = spawn(process.execPath, [fileURLToPath(import.meta.url), '--worker', JSON.stringify(job)], { stdio: ['ignore', 'pipe', 'pipe'] });
      let err = '';
      child.stderr.on('data', d => { err += d; });
      child.stdout.on('data', d => { const n = String(d).trim().split('\n').pop(); if (n) { progress[w] = Number(n); show(); } });
      child.on('exit', code => (code === 0 ? done() : fail(new Error(`worker ${w} failed (frames ${job.from}–${job.to}):\n${err}`))));
    })));
    if (process.stdout.isTTY) process.stdout.write('\r' + ' '.repeat(20) + '\r');

    // join: one encode from the lossless parts, colours tagged BT.709
    const list = join(tmp, 'parts.txt');
    writeFileSync(list, jobs.map(j => `file '${j.out.replace(/'/g, "'\\''")}'`).join('\n'));
    const ff = ['-loglevel', 'error', '-y', '-f', 'concat', '-safe', '0', '-i', list];
    if (audio) ff.push(...(first ? ['-ss', String(first / fps)] : []), '-i', audio);     // a part of the film takes the same part of the sound
    ff.push('-vf', 'scale=out_color_matrix=bt709:out_range=tv,format=yuv420p',
      '-c:v', 'libx264', '-preset', 'slow', '-crf', String(a.crf || 16),
      '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-movflags', '+faststart');
    if (audio) ff.push('-c:a', 'aac', '-b:a', '192k', '-shortest');
    ff.push(out);
    await run('ffmpeg', ff);

    const seconds = (Date.now() - started) / 1000, hist = {};
    for (const n of samples) hist[n] = (hist[n] || 0) + 1;
    writeFileSync(out + '.render.json', JSON.stringify({
      film: a._[0], out, width: film.width * scale, height: film.height * scale, fps, frames, shutter, gap,
      exposures: captures, exposuresPerFrame: hist, blurredFrames: samples.filter(n => n > 1).length, crispFrames: crisp.filter(b => b.length).length,
      workers: jobs.length, seconds: Math.round(seconds * 10) / 10,
      sound: mixed ? mixed.report : a.audio ? { file: audio } : null,
    }, null, 2));
    if (mixed) console.log(`  sound: ${mixed.report.placements} hits${mixed.report.music ? ' and music' : ''} · ${mixed.report.lufs} LUFS · peak ${mixed.report.peak} dBFS${mixed.report.lockstep.length + mixed.report.buried.length ? ` · ${mixed.report.lockstep.length} lockstep, ${mixed.report.buried.length} buried (node tools/mix.mjs says where)` : ''}`);
    console.log(`  ${fmt(frames / fps)} s of film in ${fmt(seconds, 1)} s · ${samples.filter(n => n > 1).length} frames blurred (${crisp.filter(b => b.length).length} with their steps kept sharp) · ${fmt(statSync(out).size / 1e6, 1)} MB`);
    console.log(`  → ${out}\n`);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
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

// ───────────────────────────────────────────────────────────── a worker: one browser, one stretch of frames

async function worker(job) {
  const { browser, page } = await open(job.film, { scale: job.scale, tmp: job.tmp });
  const W = job.width * job.scale, H = job.height * job.scale;
  const ff = spawn('ffmpeg', ['-loglevel', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', `${W}x${H}`, '-r', String(job.fps), '-i', '-',
    '-c:v', 'libx264rgb', '-preset', 'ultrafast', '-qp', '0', job.out], { stdio: ['pipe', 'ignore', 'inherit'] });
  const closed = once(ff, 'exit');

  // sRGB ↔ linear light, as tables
  const toLinear = new Float32Array(256).map((_, i) => { const c = i / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
  const toByte = new Uint8Array(4096).map((_, i) => { const v = i / 4095; return Math.round(255 * (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055)); });
  const light = new Float32Array(W * H * 3), mixed = new Uint8Array(W * H * 3);

  const expose = async t => {
    await page.eval(`throughline.seek(${t})`);
    const img = decode(await page.shot());
    if (img.width !== W || img.height !== H) throw new Error(`expected ${W}×${H}, the page gave ${img.width}×${img.height}`);
    return img.data;
  };

  let done = 0, told = 0;
  try {
    for (let i = job.from; i < job.to; i++) {
      const t = i / job.fps, n = job.samples[i - job.from];
      let frame;
      if (n === 1) frame = await expose(t);
      else {
        light.fill(0);
        const boxes = job.crisp[i - job.from] || [], mid = n >> 1;
        let still = null;
        for (let j = 0; j < n; j++) {
          const d = await expose(t + ((j + 0.5) / n - 0.5) * job.open);     // spread across the open shutter, centred on the frame
          for (let k = 0; k < d.length; k++) light[k] += toLinear[d[k]];
          if (j === mid && boxes.length) still = d;                          // the exposure nearest the frame's own instant
        }
        const s = 4095 / n;
        for (let k = 0; k < light.length; k++) mixed[k] = toByte[(light[k] * s + 0.5) | 0];
        // what steps on purpose, from that one exposure, faded in over a few pixels at the edge of its box
        const soft = Math.max(2, Math.round(4 * job.scale));
        for (const b of boxes) {
          const x0 = Math.max(0, Math.floor(b[0] * job.scale) - soft), y0 = Math.max(0, Math.floor(b[1] * job.scale) - soft);
          const x1 = Math.min(W, Math.ceil(b[2] * job.scale) + soft), y1 = Math.min(H, Math.ceil(b[3] * job.scale) + soft);
          for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
            const w = Math.min(1, (x - x0 + 0.5) / soft, (x1 - x - 0.5) / soft, (y - y0 + 0.5) / soft, (y1 - y - 0.5) / soft), k = (y * W + x) * 3;
            for (let c = 0; c < 3; c++) mixed[k + c] = Math.round(mixed[k + c] + (still[k + c] - mixed[k + c]) * w);
          }
        }
        frame = mixed;
      }
      // wait until the encoder has taken the frame: `mixed` is reused for the next one
      await new Promise((ok, no) => ff.stdin.write(Buffer.from(frame.buffer, frame.byteOffset, frame.byteLength), e => (e ? no(e) : ok())));
      done += n;
      if (Date.now() - told > 300) { told = Date.now(); process.stdout.write(done + '\n'); }
    }
    process.stdout.write(done + '\n');
    ff.stdin.end();
    const [code] = await closed;
    if (code !== 0) throw new Error(`ffmpeg exited with ${code}`);
  } finally {
    await browser.close();
  }
}

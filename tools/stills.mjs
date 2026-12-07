#!/usr/bin/env node
// stills — look at a film before rendering it.
//
//   node tools/stills.mjs films/demo/film.html                        one frame every 0.5 s, as a sheet
//   node tools/stills.mjs films/demo/film.html --times 2.9,3.2,3.5    chosen instants
//   node tools/stills.mjs films/demo/film.html --handoffs             seven frames across every handoff
//   options: --every 0.5  --cols 5  --shrink 0.25  --out out/stills.png  --no-hud  --mode slides

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { args, open, fmt } from './shared.mjs';
import { decode, encode } from './png.mjs';

const a = args();
if (!a._[0]) { console.error('usage: node tools/stills.mjs <film.html> [--times a,b,c | --every s | --handoffs] [--out sheet.png]'); process.exit(2); }

const { browser, page, film } = await open(a._[0], { query: { hud: !a['no-hud'], mode: a.mode }, tmp: a.tmp });
try {
  let times;
  if (a.times) times = String(a.times).split(',').map(Number);
  else if (a.handoffs) times = film.handoffs.flatMap(h => [-0.15, 0, 0.2, 0.4, 0.6, 0.8, 1, 1.15].map(k => h.t0 + (h.t1 - h.t0) * k));
  else { const step = Number(a.every || 0.5); times = []; for (let t = 0; t <= film.duration + 1e-6; t += step) times.push(t); }

  const shrink = Number(a.shrink || 0.25), cols = Number(a.cols || (a.handoffs ? 8 : 5)), gap = 6;
  const tiles = [];
  for (const t of times) {
    await page.eval(`throughline.seek(${t})`);
    tiles.push(decode(await page.shot({ shrink })));
  }
  const tw = tiles[0].width, th = tiles[0].height, rows = Math.ceil(tiles.length / cols);
  const W = cols * tw + (cols + 1) * gap, H = rows * th + (rows + 1) * gap, sheet = new Uint8Array(W * H * 3).fill(24);
  tiles.forEach((tile, i) => {
    const ox = gap + (i % cols) * (tw + gap), oy = gap + Math.floor(i / cols) * (th + gap);
    for (let y = 0; y < th; y++) sheet.set(tile.data.subarray(y * tw * 3, (y + 1) * tw * 3), ((oy + y) * W + ox) * 3);
  });
  const out = resolve(a.out || 'out/stills.png');
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, encode(W, H, sheet));
  console.log(`${tiles.length} frames (${fmt(times[0])}–${fmt(times.at(-1))} s of ${fmt(film.duration)} s) → ${out}`);
} finally {
  await browser.close();
}

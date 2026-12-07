// What the checker measures, apart from how it reports it — so that tests can ask the same questions.

import { decode } from './png.mjs';
import { findJump, look, shrinkBy } from './continuity.mjs';

/**
 * The film's own account of itself, between every pair of frames:
 * → { probes: [[x, y, w, h, onScreen]] per frame, moved: px per frame interval, jumps: [{ t, px }] }
 */
export function model(page, film) {
  const frames = Math.round(film.duration * film.fps), dt = 1 / film.fps;
  return page.eval(`(() => {
    const findJump = ${findJump.toString()};
    const f = throughline, n = ${frames}, dt = ${dt}, probes = [], moved = [], jumps = [];
    for (let i = 0; i <= n; i++) {
      const t = Math.min(i * dt, f.duration), p = f.probe(t);
      probes.push([p.thread[0], p.thread[1], p.thread[2], p.thread[3], p.onScreen ? 1 : 0]);
      if (i === n) break;
      const b = Math.min(t + dt, f.duration);
      moved.push(f.travel(t, b));
      const j = findJump(f.travel, t, b);
      if (j) jumps.push(j);
    }
    return { probes, moved, jumps };
  })()`);
}

/**
 * The pictures: every frame small, the interval halved wherever much of the frame changes (cuts), and every patch
 * that changes while the film is calm followed to see whether it moved or was switched (pops, flickers).
 * Where the film is not calm, the pictures are held steady against the camera first (`steady: false` leaves those
 * intervals to the cut test alone, as before 0.5).
 * `moved` is model().moved. → what look() returns, plus taken: { small, full, seconds }.
 */
export async function pictures(page, film, { moved = [], shrink = 0.25, calm = 1440, steady = true, progress } = {}) {
  const frames = Math.round(film.duration * film.fps), dt = 1 / film.fps, taken = { small: 0, full: 0 }, clock = Date.now();
  let width = 0;
  const grab = async t => { taken.small++; await page.eval(`throughline.seek(${t})`); const img = decode(await page.shot({ shrink })); width = img.width; return img.data; };
  await grab(0);
  // the same picture made from the full-size frame, for a second opinion on anything that looks like a pop
  const by = Math.round(1 / shrink), exact = Math.abs(by * shrink - 1) < 1e-9 && by > 1;
  const sharp = async t => { taken.full++; await page.eval(`throughline.seek(${t})`); const img = decode(await page.shot()); return shrinkBy(img.data, img.width, by); };
  const seen = await look(grab, {
    frames, dt, duration: film.duration, width, moved, calm: calm / film.fps, progress,
    sharp: exact ? sharp : undefined,
    // the camera, for holding fast intervals steady. A flip turns the acts out of the plane: there is no one camera then
    lens: steady ? async t => ((film.handoffs || []).some(h => h.via === 'flip' && t >= h.t0 && t <= h.t1) ? null : page.eval(`throughline.probe(${t}).lens || null`)) : undefined,
    inner: async (a, b) => page.eval(`throughline.inner ? throughline.inner(${a}, ${b}) : 0`),
    scale: film.width / width,
    allowed: async t => (await page.eval(`throughline.steps ? throughline.steps(${t}) : []`)).map(b => b.map(v => v * shrink)),
  });
  taken.seconds = Math.round((Date.now() - clock) / 100) / 10;
  return Object.assign(seen, { taken });
}

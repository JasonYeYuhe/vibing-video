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

/**
 * Two screenshots of what should be the same picture, compared. → { px, most, box, shade }: how many pixels differ,
 * the most any channel differs by (of 255), the box they lie in, and whether that is only a shade — at most 2 of 255
 * in at most 0.1 % of the picture. A shade is the browser rounding the edge of a letter another way, as an installed
 * Chrome drawing on the graphics card was seen to do on a busy machine; a film that is not a function of time moves
 * or changes something, and that is more.
 */
export function compare(pngA, pngB) {
  const a = decode(pngA), b = decode(pngB), all = a.width * a.height;
  if (a.width !== b.width || a.height !== b.height) return { px: all, most: 255, box: [0, 0, a.width, a.height], shade: false };
  let px = 0, most = 0, x0 = a.width, y0 = a.height, x1 = 0, y1 = 0;
  for (let p = 0, q = 0; p < a.data.length; p += 3, q++) {
    const d = Math.max(Math.abs(a.data[p] - b.data[p]), Math.abs(a.data[p + 1] - b.data[p + 1]), Math.abs(a.data[p + 2] - b.data[p + 2]));
    if (!d) continue;
    const x = q % a.width, y = (q - x) / a.width;
    px++; most = Math.max(most, d); x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x + 1); y1 = Math.max(y1, y + 1);
  }
  return { px, most, box: px ? [x0, y0, x1, y1] : null, shade: most <= 2 && px <= all * 0.001 };
}

/**
 * The same instants shot twice, the second time in the opposite order. A film is a function of time, so the two
 * have to be the same picture; an act that remembers what it drew before gives itself away here.
 * → { of, same, shade: [...], unlike: [...] }: `same` instants came out identical; `shade` and `unlike` list the
 * others as { t, px, most, box } (see compare()). Only `unlike` ones fail the check; a shade is said, not judged.
 */
export async function repeat(page, film, { count = 12 } = {}) {
  const times = Array.from({ length: count }, (_, i) => film.duration * (i + 0.37) / count), order = times.map((_, i) => i);
  const shoot = async order => { const out = []; for (const i of order) { await page.eval(`throughline.seek(${times[i]})`); out[i] = await page.shot(); } return out; };
  const first = await shoot(order), second = await shoot(order.slice().reverse()), shade = [], unlike = [];
  times.forEach((t, i) => {
    if (first[i].equals(second[i])) return;
    const { px, most, box, shade: faint } = compare(first[i], second[i]);
    if (px) (faint ? shade : unlike).push({ t, px, most, box });
  });
  return { of: count, same: count - shade.length - unlike.length, shade, unlike };
}

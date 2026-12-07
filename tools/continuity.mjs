// The test at the heart of the checker: does anything jump?
//
// Real motion shrinks when you look at a shorter interval; a cut does not. So to tell a fast move from a cut,
// halve the interval and look again. If the change is still there when the interval has become a sliver,
// nothing moved there — something was swapped.
//
// The same test is asked at three sizes: of the film's own account of itself (findJump), of the whole picture
// (findCut), and of one small patch of the picture (findPops).

/**
 * `travel(a, b)` → how far things move on screen between two instants, in px.
 * Returns null when [a, b] is continuous, or { t, px } for the first instant of a jump.
 * It is a jump when `min` px or more are still crossed in about a millionth of a second, and that distance has
 * stopped shrinking: over an interval sixteen times as wide it is less than twice as much. So there is no speed
 * limit. A dive that crosses the screen in a frame is a move, and so is an easing that starts infinitely fast;
 * a jump stays the same size however closely you look. (Until 0.4.0 the floor was 1/4096 s with no second
 * question, which made anything faster than about 46,000 px/s a jump. A steep dive came within 3 % of it.)
 * Every half that still moves `min` px is looked into, not only the busier one: a small jump can sit in the
 * quiet half of an interval whose other half holds a fast move.
 * Written without closures so the same source can be sent to the page.
 */
export function findJump(travel, a, b, floor = 1 / 1048576, min = 6) {
  const todo = [[a, b, travel(a, b)]];
  while (todo.length) {
    const s = todo.pop();
    if (s[2] < min) continue;
    const m = (s[0] + s[1]) / 2;
    if (s[1] - s[0] <= floor) {
      const w = 8 * (s[1] - s[0]);
      if (s[2] >= 0.5 * travel(Math.max(a, m - w), Math.min(b, m + w))) return { t: m, px: s[2] };
      continue;
    }
    todo.push([m, s[1], travel(m, s[1])], [s[0], m, travel(s[0], m)]);     // the earlier half is looked at first
  }
  return null;
}

const differs = (a, b, i, tol) => Math.abs(a[i] - b[i]) > tol || Math.abs(a[i + 1] - b[i + 1]) > tol || Math.abs(a[i + 2] - b[i + 2]) > tol;

/** Share of pixels that differ between two RGB images of the same size (a channel must move by more than `tol`). */
export function changed(a, b, tol = 24) {
  let n = 0;
  for (let i = 0; i < a.length; i += 3) if (differs(a, b, i, tol)) n++;
  return n / (a.length / 3);
}

/**
 * The same halving, on pictures. `grab(t)` → RGB image at instant t.
 * Returns null when the picture changes gradually between a and b, or { t, share } when at least `min`
 * of the frame is replaced within 1/2^depth of the interval.
 * Both halves are followed while both still change that much, for as long as `budget` pictures last
 * (a picture that changes everywhere says little about which half hides a cut); after that, the busier half.
 */
export async function findCut(grab, a, b, imgA, imgB, { depth = 6, min = 0.1, budget = 12, tol = 24 } = {}) {
  const todo = [[a, b, imgA, imgB, changed(imgA, imgB, tol), 0]];
  while (todo.length) {
    const [a, b, imgA, imgB, d, level] = todo.pop();
    if (d < min) continue;
    if (level === depth) return { t: (a + b) / 2, share: d };
    const m = (a + b) / 2, imgM = await grab(m), l = changed(imgA, imgM, tol), r = changed(imgM, imgB, tol);
    const left = [a, m, imgA, imgM, l, level + 1], right = [m, b, imgM, imgB, r, level + 1];
    const both = --budget > 0;
    if (l >= r) { if (both) todo.push(right); todo.push(left); } else { if (both) todo.push(left); todo.push(right); }
  }
  return null;
}

/**
 * A picture with every pixel replaced by the mean of the 3 × 3 around it.
 * Text that settles by a fraction of a pixel shifts every edge a little at once; so does anything a browser snaps
 * to whole pixels as it moves. Edge by edge that looks like a hundred tiny pops. Averaged over a neighbourhood it
 * is nearly nothing — the ink has only moved — while something that appears or vanishes still changes the mean.
 */
export function soften(img, width) {
  const n = img.length / 3, height = n / width, row = new Uint16Array(img.length), out = new Uint8Array(img.length);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const l = (y * width + Math.max(x - 1, 0)) * 3, c = (y * width + x) * 3, r = (y * width + Math.min(x + 1, width - 1)) * 3;
    row[c] = img[l] + img[c] + img[r]; row[c + 1] = img[l + 1] + img[c + 1] + img[r + 1]; row[c + 2] = img[l + 2] + img[c + 2] + img[r + 2];
  }
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const u = (Math.max(y - 1, 0) * width + x) * 3, c = (y * width + x) * 3, d = (Math.min(y + 1, height - 1) * width + x) * 3;
    out[c] = (row[u] + row[c] + row[d] + 4) / 9; out[c + 1] = (row[u + 1] + row[c + 1] + row[d + 1] + 4) / 9; out[c + 2] = (row[u + 2] + row[c + 2] + row[d + 2] + 4) / 9;
  }
  return out;
}

/**
 * The patches of a picture that changed: groups of touching pixels (corners count) that differ between two RGB
 * images, each at least `min` pixels. → [{ area, box: [x0, y0, x1, y1], px: indices of its pixels }], biggest first.
 */
export function regions(a, b, width, { tol = 40, min = 12 } = {}) {
  const n = a.length / 3, height = n / width, mark = new Uint8Array(n), out = [], stack = [];
  for (let p = 0; p < n; p++) if (differs(a, b, p * 3, tol)) mark[p] = 1;
  for (let s = 0; s < n; s++) {
    if (mark[s] !== 1) continue;
    const px = [];
    let x0 = width, y0 = height, x1 = 0, y1 = 0;
    mark[s] = 2; stack.push(s);
    while (stack.length) {
      const p = stack.pop(), x = p % width, y = (p - x) / width;
      px.push(p);
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const u = x + dx, v = y + dy;
        if (u < 0 || v < 0 || u >= width || v >= height) continue;
        const q = v * width + u;
        if (mark[q] === 1) { mark[q] = 2; stack.push(q); }
      }
    }
    if (px.length >= min) out.push({ area: px.length, box: [x0, y0, x1 + 1, y1 + 1], px: Uint32Array.from(px) });
  }
  return out.sort((p, q) => q.area - p.area);
}

/** Which of the listed pixels differ between two images. */
function differing(a, b, px, tol) {
  const out = [];
  for (let i = 0; i < px.length; i++) if (differs(a, b, px[i] * 3, tol)) out.push(px[i]);
  return out;
}
const differ = (a, b, px, tol) => differing(a, b, px, tol).length;

/**
 * Is the change inside one patch sudden? Halve the interval and see which of the patch's pixels change in each half.
 * Something that moves, grows or fades through the patch changes it in both halves (or, once each half's share of
 * a fade is under the tolerance, in neither). Something that is switched on or off changes all of it in one half
 * and none of it in the other, however thin the slice.
 * Two things switched a moment apart look like neither: both halves change, but different pixels. Then each half
 * is followed with its own pixels. A moving edge also splits like that, into ever thinner strips, until a strip is
 * too small to count or its two halves overlap; so only what is one-sided all the way down is called a pop.
 * → [{ t, area, px, from, to }], empty when nothing in the patch was switched.
 * A small thing that crosses many times its own size in one frame looks one-sided at first; it shows as movement
 * once the slice is short enough, so with depth 6 anything slower than 64 of its own sizes a frame is told apart.
 * `splits` limits how often one patch may be divided like that. Every division costs pictures, and under a fast
 * camera there are edges everywhere that divide all the way down; one division is enough for two things switched
 * a moment apart.
 */
export async function findPops(grab, a, b, imgA, imgB, region, { depth = 6, tol = 40, min = 12, splits = Infinity } = {}) {
  const out = [], todo = [[a, b, imgA, imgB, region.px, 0, 0]];
  while (todo.length) {
    let [a, b, imgA, imgB, px, level, split] = todo.pop();
    for (; px && level < depth; level++) {
      const m = (a + b) / 2, imgM = await grab(m), L = differing(imgA, imgM, px, tol), R = differing(imgM, imgB, px, tol);
      const busy = Math.max(L.length, R.length), quiet = Math.min(L.length, R.length);
      if (busy < 0.5 * px.length) px = null;
      else if (quiet > 0.25 * busy) {
        const inL = new Set(L);
        let both = 0;
        for (let i = 0; i < R.length; i++) if (inL.has(R[i])) both++;
        if (both > 0.25 * quiet || quiet < min || split >= splits) px = null;
        else { split++; todo.push([m, b, imgM, imgB, R, level + 1, split]); b = m; imgB = imgM; px = L; }
      }
      else if (L.length >= R.length) { b = m; imgB = imgM; } else { a = m; imgA = imgM; }
    }
    if (px) out.push({ t: (a + b) / 2, area: px.length, px: Uint32Array.from(px), from: a, to: b });
  }
  return out.sort((p, q) => p.t - q.t);
}

/** The box around a list of pixels of a picture `width` wide: [x0, y0, x1, y1]. */
function boxOf(px, width) {
  let x0 = Infinity, y0 = Infinity, x1 = 0, y1 = 0;
  for (let i = 0; i < px.length; i++) { const x = px[i] % width, y = (px[i] - x) / width; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  return [x0, y0, x1 + 1, y1 + 1];
}

// ── holding the picture steady against the camera
//
// Under a fast camera every edge in the picture changes from frame to frame, and a small thing switched on is lost
// among them. But the film knows its camera exactly. So the earlier picture is redrawn as the later camera would
// have seen it; what still differs after that did not come from the camera.

const mul = (m, n) => [m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1], m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3], m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]];
const inverse = m => { const d = m[0] * m[3] - m[1] * m[2]; return [m[3] / d, -m[1] / d, -m[2] / d, m[0] / d, (m[2] * m[5] - m[3] * m[4]) / d, (m[1] * m[4] - m[0] * m[5]) / d]; };

/**
 * Two cameras (the world → screen px, as [a, b, c, d, e, f]) → the matrix that takes a pixel of the later picture to
 * the place in the earlier one where the same point of the world is. `scale`: screen px to one pixel of the pictures.
 */
export function between(earlier, later, scale = 1) {
  const m = mul(earlier, inverse(later));
  return [m[0], m[1], m[2], m[3], m[4] / scale, m[5] / scale];
}

/** The pixels of a picture whose place under `m` is outside the picture (or within `margin` px of its edge): 1 where so. */
export function unseen(width, height, m, margin = 1.5) {
  const hole = new Uint8Array(width * height);
  let n = 0;
  for (let y = 0, p = 0; y < height; y++) for (let x = 0; x < width; x++, p++) {
    const u = m[0] * (x + 0.5) + m[2] * (y + 0.5) + m[4], v = m[1] * (x + 0.5) + m[3] * (y + 0.5) + m[5];
    if (u < margin || v < margin || u > width - margin || v > height - margin) { hole[p] = 1; n++; }
  }
  hole.count = n;
  return hole;
}

/**
 * A picture redrawn as another camera would have taken it: every pixel of the result is looked up in `img` at its
 * place under `m`, between the four nearest pixels. Where `hole` is set the pixel of `fill` is used instead, so
 * that what one camera did not see is the same in every picture and is never counted as a change.
 */
export function warp(img, width, m, fill, hole) {
  const height = img.length / 3 / width, out = new Uint8Array(img.length), xm = width - 1, ym = height - 1;
  for (let y = 0, p = 0; y < height; y++) for (let x = 0; x < width; x++, p++) {
    const o = p * 3;
    if (hole && hole[p]) { out[o] = fill[o]; out[o + 1] = fill[o + 1]; out[o + 2] = fill[o + 2]; continue; }
    let u = m[0] * (x + 0.5) + m[2] * (y + 0.5) + m[4] - 0.5, v = m[1] * (x + 0.5) + m[3] * (y + 0.5) + m[5] - 0.5;
    u = u < 0 ? 0 : u > xm ? xm : u; v = v < 0 ? 0 : v > ym ? ym : v;
    const x0 = Math.floor(u), y0 = Math.floor(v), fx = u - x0, fy = v - y0, x1 = x0 < xm ? x0 + 1 : x0, y1 = y0 < ym ? y0 + 1 : y0;
    const a = (y0 * width + x0) * 3, b = (y0 * width + x1) * 3, c = (y1 * width + x0) * 3, d = (y1 * width + x1) * 3;
    for (let k = 0; k < 3; k++) out[o + k] = (img[a + k] * (1 - fx) + img[b + k] * fx) * (1 - fy) + (img[c + k] * (1 - fx) + img[d + k] * fx) * fy + 0.5;
  }
  return out;
}

/** A picture made k times smaller by averaging every k × k block (what a camera sensor does; no resampling tricks). */
export function shrinkBy(img, width, k) {
  const height = img.length / 3 / width, w = Math.floor(width / k), h = Math.floor(height / k), out = new Uint8Array(w * h * 3), kk = k * k;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let r = 0, g = 0, b = 0;
    for (let j = 0; j < k; j++) for (let i = 0, p = ((y * k + j) * width + x * k) * 3; i < k; i++, p += 3) { r += img[p]; g += img[p + 1]; b += img[p + 2]; }
    const o = (y * w + x) * 3;
    out[o] = (r + kk / 2) / kk; out[o + 1] = (g + kk / 2) / kk; out[o + 2] = (b + kk / 2) / kk;
  }
  return out;
}

const overlap = (p, q, pad = 2) => p[0] - pad < q[2] && q[0] - pad < p[2] && p[1] - pad < q[3] && q[1] - pad < p[3];

/**
 * Look at a film frame by frame, small. `grab(t)` → RGB picture `width` px wide.
 *
 *   frames, dt     how many frame intervals, and how long one is
 *   moved          per interval, how far the film says things travel in it (px of the full picture); optional
 *   calm           intervals in which the film travels farther than this are left to the cut test alone:
 *                  under a fast camera the eye cannot see a small pop, and every edge would have to be followed
 *   within         a pop that is undone again within this many seconds is a flicker
 *   strong         how far a channel must move (of 255) for a pixel to count here, after soften()
 *   allowed        optional: allowed(t) → boxes [x0, y0, x1, y1] of the small picture in which things are switched
 *                  at once on purpose. A patch that lies inside one is counted as a step and not looked into.
 *   sharp          optional: sharp(t) → the same picture, the same size, but made from the full-size frame by
 *                  averaging (shrinkBy). A browser asked for a small screenshot draws the page again small, and
 *                  then HTML text moves in whole small pixels: every step looks like a pop. A pop found in the
 *                  small pictures is therefore only kept if it is also there in the sharp ones.
 *
 *   patches        how many changed patches of one interval are looked into, biggest first. One more picture
 *                  settles all the ones that move, so this can be generous: with a low limit a small thing switched
 *                  on behind a few big moving ones was never looked at.
 *   lens           optional: lens(t) → the film's camera at t as a matrix (the world → px of the full picture), or
 *                  null where the picture is not one flat world under one camera (a flip). With it, an interval
 *                  that is too fast to be calm is not given up: its pictures are redrawn as the camera at its end
 *                  would have seen them, and looked through like a calm one. Not when the camera changes its zoom
 *                  by more than a fifth in the interval (a redrawn picture is then too soft or too coarse to compare),
 *                  nor when it sees less than half of what the other saw. A pop found this way is marked
 *                  `steadied`, and its box is given where the thing is in the picture at the pop's own instant.
 *   inner          optional: inner(a, b) → how far things move inside the acts between two instants, in the unit of
 *                  `moved`. No camera explains that part, so an interval in
 *                  which it is more than `calm` is left to the cut test, as it was before there was a lens.
 *   scale          px of the full picture to one pixel of these pictures (for lens)
 *
 * → { cuts, pops, steps, stepShare, biggest, suspects, examined, steadied, skipped }
 *   examined, steadied, skipped   intervals looked through as they are, looked through held steady, and left to the cut test
 *   cuts   [{ t, share, faint }]                  at least a tenth of the picture replaced at once; faint: or at
 *                                                 least half of it shifted a little at once (a step in brightness
 *                                                 too small for the first test, which the eye still catches)
 *   pops   [{ t, area, share, box, flicker }]     a patch switched on or off at once; flicker: and back again
 *   stepShare                                     the most of the picture that declared step boxes covered at once
 */
export async function look(grab, { frames, dt, duration = frames * dt, width, moved = [], calm = 48, within = 0.12, strong = 40, patches = 24, faint = 8, allowed, sharp, lens, inner, scale = 1, progress } = {}) {
  const cuts = [], pops = [], pending = [], inside = (r, b) => r[0] >= b[0] - 2 && r[1] >= b[1] - 2 && r[2] <= b[2] + 2 && r[3] <= b[3] + 2;
  let biggest = 0, suspects = 0, examined = 0, steadied = 0, skipped = 0, steps = 0, stepShare = 0;
  let prev = await grab(0), soft = soften(prev, width);
  const total = prev.length / 3;

  /** A fast interval [a, b], held steady: how to see any instant of it as the camera at b does. null: it cannot be. */
  const steady = async (a, b, imgA, imgB) => {
    // what moves inside the acts is not the camera's doing: held steady, it would still be going by too fast to follow
    if (inner && await inner(a, b) > calm) return null;
    const at = await lens(a), to = await lens(b);
    if (!at || !to) return null;
    const m = between(at, to, scale), zoom = Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2]));
    if (!(zoom > 0.8 && zoom < 1.25)) return null;
    const hole = unseen(width, total / width, m);
    if (hole.count > 0.5 * total) return null;
    const hold = async (img, s) => (s === b ? img : warp(img, width, s === a ? m : between(await lens(s), to, scale), imgB, hole));
    return {
      before: soften(await hold(imgA, a), width), plain: false,
      at: async s => soften(await hold(await grab(s), s), width),
      sharp: sharp && (async s => soften(await hold(await sharp(s), s), width)),
      // a box found in the steadied picture (the camera at b) → where that is in the picture at s
      where: async (box, s) => {
        const k = between(await lens(s), to, scale), xs = [], ys = [];
        for (const x of [box[0], box[2]]) for (const y of [box[1], box[3]]) { xs.push(k[0] * x + k[2] * y + k[4]); ys.push(k[1] * x + k[3] * y + k[5]); }
        return [Math.round(Math.min(...xs)), Math.round(Math.min(...ys)), Math.round(Math.max(...xs)), Math.round(Math.max(...ys))];
      },
    };
  };
  for (let i = 1; i <= frames; i++) {
    const t = Math.min(i * dt, duration), cur = await grab(t), share = changed(prev, cur);
    biggest = Math.max(biggest, share);
    let cut = null;
    if (share >= 0.1) { suspects++; cut = await findCut(grab, t - dt, t, prev, cur); if (cut) cuts.push(cut); }
    else if (faint && changed(prev, cur, faint) >= 0.5) {
      suspects++;
      cut = await findCut(grab, t - dt, t, prev, cur, { min: 0.5, tol: faint });
      if (cut) { cut.faint = true; cuts.push(cut); }
    }

    // a pop that has been undone: the patch looks again as it did before
    const now = soften(cur, width), healed = [];
    for (let k = pending.length - 1; k >= 0; k--) {
      const p = pending[k];
      let back = 0;
      for (let j = 0; j < p.px.length; j++) if (differs(p.before, now, p.px[j] * 3, strong)) back++;
      if (back < 0.3 * p.px.length) { p.pop.flicker = true; healed.push(p.pop.box); pending.splice(k, 1); }
      else if (t - p.pop.t > within) pending.splice(k, 1);
    }

    // how this interval is looked through: as it is when the film is calm, held steady against the camera when it is not
    let view = null;
    if (!cut) {
      if ((moved[i - 1] ?? 0) <= calm) view = { before: soft, plain: true, at: async s => soften(await grab(s), width), sharp: sharp && (async s => soften(await sharp(s), width)) };
      else if (lens) view = await steady(t - dt, t, prev, cur);
    }
    if (!view) skipped++;
    else {
      if (view.plain) examined++; else steadied++;
      let found = regions(view.before, now, width, { tol: strong }).filter(r => !healed.some(box => overlap(box, r.box)));
      if (found.length && allowed) {
        const boxes = await allowed(t), n = found.length, height = total / width;
        found = found.filter(r => !boxes.some(b => inside(r.box, b)));
        steps += n - found.length;
        stepShare = Math.max(stepShare, boxes.reduce((sum, b) => sum + Math.max(0, Math.min(b[2], width) - Math.max(b[0], 0)) * Math.max(0, Math.min(b[3], height) - Math.max(b[1], 0)), 0) / total);
      }
      found = found.slice(0, patches);
      if (found.length) {
        const seen = new Map(), once = async at => { if (!seen.has(at)) seen.set(at, await view.at(at)); return seen.get(at); };
        for (const region of found) for (const pop of await findPops(once, t - dt, t, view.before, now, region, { tol: strong, splits: view.plain ? Infinity : 1 })) {
          const px = pop.px;
          delete pop.px;
          if (view.sharp && differ(await view.sharp(pop.from), await view.sharp(pop.to), px, strong) < 0.5 * px.length) continue;
          pop.box = boxOf(px, width); pop.share = pop.area / total; pop.flicker = false;
          pops.push(pop);
          // whether it is undone again is only asked while the picture stands still: the patch is a place on screen
          if (view.plain) pending.push({ pop, px, before: soft }); else { pop.steadied = true; pop.box = await view.where(pop.box, pop.to); }
        }
      }
    }
    prev = cur; soft = now;
    if (progress) progress(i, frames);
  }
  return { cuts, pops, steps, stepShare, biggest, suspects, examined, steadied, skipped };
}

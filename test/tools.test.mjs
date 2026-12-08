import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findJump, findCut, changed, regions, soften, shrinkBy, look, warp, between, unseen } from '../tools/continuity.mjs';
import { decode, encode } from '../tools/png.mjs';

// travel() for a point whose position is pos(t)
const travelOf = pos => (a, b) => Math.abs(pos(b) - pos(a));

test('a fast but continuous move is not a jump', () => {
  // 600 px in one frame at 30 fps: 18,000 px/s
  assert.equal(findJump(travelOf(t => 18000 * t), 0, 1 / 30), null);
  // an ease that covers 1,500 px in a third of a second
  const ease = k => (k < 0.5 ? 4 * k ** 3 : 1 - 4 * (1 - k) ** 3);
  for (let i = 0; i < 10; i++) assert.equal(findJump(travelOf(t => 1500 * ease(t * 3)), i / 30, (i + 1) / 30), null);
});

test('there is no speed limit: a move is a move however fast, even one that starts infinitely fast', () => {
  // 300,000 px/s — ten thousand px in one frame. Until 0.4.0 anything over about 46,000 px/s was called a jump.
  assert.equal(findJump(travelOf(t => 300000 * t), 0, 1 / 30), null);
  // a square-root ease: the speed at t = 0 has no bound, but the distance still shrinks as the look gets closer
  assert.equal(findJump(travelOf(t => 2000 * Math.sqrt(t * 30)), 0, 1 / 30), null);
  // and a jump inside such a move is still a jump
  const jump = findJump(travelOf(t => 300000 * t + (t < 0.0123 ? 0 : 40)), 0, 1 / 30);
  assert.ok(jump && Math.abs(jump.t - 0.0123) < 1e-5);
});

test('a swap is a jump, and it is found at the right instant', () => {
  const at = 0.0123, jump = findJump(travelOf(t => (t < at ? 0 : 400)), 0, 1 / 30);
  assert.ok(jump);
  assert.ok(Math.abs(jump.t - at) < 1 / 4096);
  assert.equal(jump.px, 400);
});

test('a small step under the threshold is let through', () => {
  assert.equal(findJump(travelOf(t => (t < 0.01 ? 0 : 4)), 0, 1 / 30), null);
});

test('a jump hidden inside a fast move is still found', () => {
  const jump = findJump(travelOf(t => 3000 * t + (t < 0.02 ? 0 : 120)), 0, 1 / 30);
  assert.ok(jump && Math.abs(jump.t - 0.02) < 1 / 4096);
});

test('a small jump in the quiet half of an interval is found, though the other half holds a fast move', () => {
  // 96 px of honest movement in the first half of the frame, then a 10 px step near its end
  const pos = t => Math.min(6000 * t, 96) + (t < 0.03 ? 0 : 10);
  const jump = findJump(travelOf(pos), 0, 1 / 30);
  assert.ok(jump && Math.abs(jump.t - 0.03) < 1 / 4096 && Math.abs(jump.px - 10) < 1e-9);
});

// a 40 × 10 picture whose left part is white; `edge(t)` says how many columns
const picture = cols => { const p = new Uint8Array(40 * 10 * 3); for (let y = 0; y < 10; y++) for (let x = 0; x < Math.round(cols); x++) p.fill(255, (y * 40 + x) * 3, (y * 40 + x) * 3 + 3); return p; };

test('changed() is the share of pixels that differ', () => {
  assert.equal(changed(picture(0), picture(0)), 0);
  assert.equal(changed(picture(0), picture(10)), 0.25);
});

test('a wipe is not a cut; a swap is', async () => {
  const wipe = t => picture(40 * t), swap = t => picture(t < 0.4 ? 0 : 40);
  assert.equal(await findCut(async t => wipe(t), 0, 1, wipe(0), wipe(1)), null);
  const cut = await findCut(async t => swap(t), 0, 1, swap(0), swap(1));
  assert.ok(cut && cut.share === 1 && Math.abs(cut.t - 0.4) < 1 / 32);
});

test('a cut in the quiet half of an interval is found too', async () => {
  // a wipe crosses 60 % of the picture in the first half; in the second half a fifth of it is swapped at once
  const film = t => { const p = picture(24 * Math.min(t * 2, 1)); if (t >= 0.8) for (let y = 0; y < 10; y++) p.fill(128, (y * 40 + 30) * 3, (y * 40 + 38) * 3); return p; };
  const cut = await findCut(async t => film(t), 0, 1, film(0), film(1));
  assert.ok(cut && Math.abs(cut.t - 0.8) < 1 / 32 && Math.abs(cut.share - 0.2) < 1e-9);
});

// ── small things: a 160 × 60 grey ground, and one light rectangle painted with honest coverage at its edges
const SW = 160, SH = 60;
function scene(rects) {
  const p = new Uint8Array(SW * SH * 3).fill(20);
  for (const [x0, y0, w, h, a = 1] of rects) for (let y = Math.max(0, Math.floor(y0)); y < Math.min(SH, Math.ceil(y0 + h)); y++) for (let x = Math.max(0, Math.floor(x0)); x < Math.min(SW, Math.ceil(x0 + w)); x++) {
    const cover = a * Math.max(0, Math.min(x + 1, x0 + w) - Math.max(x, x0)) * Math.max(0, Math.min(y + 1, y0 + h) - Math.max(y, y0));
    for (let c = 0; c < 3; c++) { const i = (y * SW + x) * 3 + c; p[i] = Math.round(p[i] + (235 - p[i]) * cover); }
  }
  return p;
}
const watch = (at, extra = {}) => look(async t => scene(at(t)), { frames: 30, dt: 1 / 30, width: SW, ...extra });

test('regions() finds the patches that changed, and leaves out the ones too small to matter', () => {
  const found = regions(scene([]), scene([[40, 20, 8, 6], [100, 30, 2, 2]]), SW);
  assert.equal(found.length, 1);
  assert.equal(found[0].area, 48);
  assert.deepEqual(found[0].box, [40, 20, 48, 26]);
});

test('shrinkBy() averages blocks', () => {
  const small = shrinkBy(scene([[0, 0, 2, 4]]), SW, 4);
  assert.equal(small.length, (SW / 4) * (SH / 4) * 3);
  assert.equal(small[0], Math.round(20 + (235 - 20) / 2));   // half of the first 4 × 4 block is light
  assert.equal(small[3], 20);
});

test('a thing switched on is a pop, found at the instant it happens', async () => {
  const seen = await watch(t => (t >= 0.4123 ? [[70, 20, 9, 9]] : []));
  assert.equal(seen.pops.length, 1);
  assert.ok(Math.abs(seen.pops[0].t - 0.4123) < 1 / 30 / 64);
  assert.equal(seen.pops[0].flicker, false);
  assert.equal(seen.cuts.length, 0);
});

test('a thing that is gone for one frame is a flicker, counted once', async () => {
  const seen = await watch(t => (t >= 0.51 && t < 0.55 ? [] : [[70, 20, 9, 9]]));
  assert.equal(seen.pops.length, 1);
  assert.equal(seen.pops[0].flicker, true);
  assert.ok(Math.abs(seen.pops[0].t - 0.51) < 1 / 30 / 64);
});

test('things that move or fade are not pops: a slow drift, a small thing crossing six of its own sizes a frame, a three-frame fade', async () => {
  assert.deepEqual((await watch(t => [[20 + 40 * t, 20, 9, 9]])).pops, []);
  assert.deepEqual((await watch(t => [[140 * Math.abs((t * 12.9) % 2 - 1), 20, 10, 10]])).pops, []);      // back and forth, 60 px a frame
  assert.deepEqual((await watch(t => [[70, 20, 9, 9, Math.min(Math.max((t - 0.4) / 0.1, 0), 1)]])).pops, []);
});

test('a pop where the act said it steps is counted, not reported', async () => {
  const seen = await watch(t => (t >= 0.4123 ? [[70, 20, 9, 9]] : []), { allowed: async () => [[60, 10, 90, 40]] });
  assert.deepEqual(seen.pops, []);
  assert.equal(seen.steps, 1);
});

test('fine detail that settles by a fraction of a pixel is not a pop, though every edge of it changes at once', async () => {
  // a comb of thin bars, like the stems of a line of text, that sits a third of a pixel to the right from t = 0.4
  const comb = t => Array.from({ length: 14 }, (_, i) => [40 + i * 4 + (t >= 0.4 ? 0.3 : 0), 20, 1.4, 9.4]);
  assert.ok(changed(scene(comb(0)), scene(comb(1))) > 0, 'the raw pictures do differ');
  assert.ok(regions(scene(comb(0)), scene(comb(1)), SW, { tol: 24 }).length > 0, 'and edge by edge the change is large enough to notice');
  assert.equal(regions(soften(scene(comb(0)), SW), soften(scene(comb(1)), SW), SW).length, 0);
  assert.deepEqual((await watch(comb)).pops, []);
});

test('under a fast camera, with nothing known about the camera, only the cut test is asked', async () => {
  const seen = await watch(t => (t >= 0.4123 ? [[70, 20, 9, 9]] : []), { moved: new Array(30).fill(200) });
  assert.deepEqual(seen.pops, []);
  assert.equal(seen.examined, 0);
  assert.equal(seen.skipped, 30);
});

// ── holding the picture steady: a camera that slides right at 45 px a frame over a ground with furniture on it
const SLIDE = 1350, furniture = [[10, 8, 14, 20], [60, 30, 30, 8], [130, 12, 6, 40], [200, 40, 40, 10], [250, 5, 12, 12], [330, 22, 25, 25]];
const seenBy = (t, extra = []) => [...furniture, ...extra].map(([x, y, w, h, a]) => [x - SLIDE * t, y, w, h, a]);
const cam = t => [1, 0, 0, 1, -SLIDE * t, 0], lens = async t => cam(t);

test('between() two cameras says where a pixel was, and unseen() which pixels the earlier camera did not have', () => {
  assert.deepEqual(between([1, 0, 0, 1, -30, 0], [1, 0, 0, 1, -75, 0]), [1, 0, 0, 1, 45, 0]);         // 45 px further right in the earlier picture
  assert.deepEqual(between([2, 0, 0, 2, 0, 0], [1, 0, 0, 1, 0, 0], 4), [2, 0, 0, 2, 0, 0]);           // a zoom is a zoom at any size of picture
  assert.deepEqual(between([1, 0, 0, 1, -40, 8], [1, 0, 0, 1, 0, 0], 4), [1, 0, 0, 1, -10, 2]);       // a slide is in the picture's own pixels
  const hole = unseen(SW, SH, [1, 0, 0, 1, 45, 0], 0);
  assert.equal(hole.count, 45 * SH);
  assert.ok(hole[SW - 45] === 1 && hole[SW - 46] === 0, 'the strip that came into frame, and nothing else');
});

test('warp() redraws a picture as the other camera saw it: exactly for whole pixels, in between for a part of one', () => {
  const a = scene(seenBy(0)), b = scene(seenBy(1 / 30)), m = between(cam(0), cam(1 / 30)), hole = unseen(SW, SH, m);
  const held = warp(a, SW, m, b, hole);
  assert.equal(changed(held, b, 0), 0, 'a slide by whole pixels leaves nothing over');
  assert.ok(changed(a, b) > 0.05, 'though the pictures themselves differ a good deal');
  const half = warp(scene([[40, 20, 10, 10]]), SW, [1, 0, 0, 1, 0.5, 0]);
  assert.equal(half[(25 * SW + 39) * 3], Math.round(20 + (235 - 20) / 2));          // the left edge, half a pixel over
  assert.equal(half[(25 * SW + 44) * 3], 235);
});

test('held steady, a thing switched on under a fast camera is a pop; the furniture going by is not, nor a thing that moves on it', async () => {
  const moved = new Array(30).fill(45 * 4), fast = { moved, lens };
  const seen = await watch(t => seenBy(t, t >= 0.2123 ? [[330, 4, 9, 9]] : []), fast);
  assert.equal(seen.steadied, 30);
  assert.equal(seen.pops.length, 1);
  assert.ok(seen.pops[0].steadied && Math.abs(seen.pops[0].t - 0.2123) < 1 / 30 / 64, `found at ${seen.pops[0].t}`);
  // its box is where the square is in the picture at that instant, not where the camera at the end of the frame has it (28 px on)
  const box = seen.pops[0].box, x = 330 - SLIDE * seen.pops[0].to + 4.5;
  assert.ok(Math.abs((box[0] + box[2]) / 2 - x) < 2 && Math.abs((box[1] + box[3]) / 2 - 8.5) < 2, `at ${box} (the square is at ${x.toFixed(1)}, 8.5)`);
  assert.deepEqual((await watch(t => seenBy(t), fast)).pops, []);
  assert.deepEqual((await watch(t => seenBy(t, [[300 + 120 * t, 4, 9, 9]]), fast)).pops, []);
  // a camera that says nothing for an interval (a flip) leaves it to the cut test
  const mute = await watch(t => seenBy(t), { moved, lens: async t => (t > 0.5 ? null : lens(t)) });
  assert.ok(mute.skipped >= 14 && mute.steadied >= 14 && mute.skipped + mute.steadied === 30);
  // and so does an interval in which the acts say things move fast inside them: no camera explains that
  const busy = await watch(t => seenBy(t, t >= 0.2123 ? [[330, 4, 9, 9]] : []), { moved, lens, inner: async (a, b) => (a < 0.5 ? 100 : 10) });
  assert.ok(busy.skipped === 15 && busy.steadied === 15, `${busy.skipped} left, ${busy.steadied} held steady`);
  assert.deepEqual(busy.pops, []);
  // and so does one that zooms by more than a fifth in a frame
  assert.equal((await watch(t => seenBy(0), { moved, lens: async t => [2 ** (t * 30), 0, 0, 2 ** (t * 30), 0, 0] })).skipped, 30);
});

test('compare(): a shade in a few pixels is the browser; more pixels, or more than a shade, is the film', async () => {
  const { compare } = await import('../tools/measure.mjs');
  const W = 200, H = 100, ground = () => { const p = new Uint8Array(W * H * 3); p.fill(40); return p; };
  const png = p => encode(W, H, p), base = png(ground());
  const nudge = (n, by) => { const p = ground(); for (let i = 0; i < n; i++) p[(30 * W + 50 + i) * 3 + 1] += by; return png(p); };
  assert.deepEqual(compare(base, base), { px: 0, most: 0, box: null, shade: true });
  assert.deepEqual(compare(base, nudge(20, 1)), { px: 20, most: 1, box: [50, 30, 70, 31], shade: true });   // 0.1 % of 20,000 px is 20
  assert.equal(compare(base, nudge(20, 2)).shade, true);
  assert.equal(compare(base, nudge(20, 3)).shade, false, 'three shades is more than rounding');
  assert.equal(compare(base, nudge(21, 1)).shade, false, 'and so is a shade in more than 0.1 % of the picture');
  assert.equal(compare(base, png(new Uint8Array(W * H * 3))).shade, false);
});

test('PNG round trip', () => {
  const w = 37, h = 11, rgb = new Uint8Array(w * h * 3).map((_, i) => (i * 73 + (i >> 3) * 5) & 255);
  const back = decode(encode(w, h, rgb));
  assert.equal(back.width, w);
  assert.equal(back.height, h);
  assert.deepEqual(back.data, rgb);
});

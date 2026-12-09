// The stage, in a real browser: an act of every kind has to land exactly where the film says its thread is.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { request } from 'node:http';
import { fileURLToPath } from 'node:url';
import { findChrome } from '../tools/cdp.mjs';
import { open } from '../tools/shared.mjs';
import { decode } from '../tools/png.mjs';
import { serve } from '../tools/serve.mjs';

let chrome = true;
try { findChrome(); } catch { chrome = false; }
const fixture = fileURLToPath(new URL('./fixtures/kinds.html', import.meta.url));
const root = fileURLToPath(new URL('..', import.meta.url));
const three = existsSync(fileURLToPath(new URL('../vendor/three/three.module.js', import.meta.url)));
const noThree = !chrome ? 'no Chrome on this machine' : !three && 'vendor/three is not here';

/** Centre of the green in a picture, and how much of it there is. */
function green(img) {
  let n = 0, sx = 0, sy = 0;
  for (let y = 0, i = 0; y < img.height; y++) for (let x = 0; x < img.width; x++, i += 3)
    if (img.data[i + 1] > 200 && img.data[i] < 90 && img.data[i + 2] < 90) { n++; sx += x + 0.5; sy += y + 0.5; }
  return { n, x: sx / n, y: sy / n };
}

test('2-D, HTML and WebGL acts are all placed where the thread is — in the act, and through zooming, rolling handoffs', { skip: !chrome && 'no Chrome on this machine' }, async () => {
  const { browser, page, film } = await open(fixture);
  try {
    assert.deepEqual(film.acts.map(a => a.kind), ['2d', 'dom', 'gl', '2d']);
    // inside every act, and at a quarter, half and three quarters of every handoff
    const times = [...film.acts.flatMap(a => [a.t0 + 0.3, (a.t0 + a.t1) / 2, a.t1 - 0.3]), ...film.handoffs.flatMap(h => [0.25, 0.5, 0.75].map(k => h.t0 + (h.t1 - h.t0) * k))];
    for (const t of times) {
      await page.eval(`throughline.seek(${t})`);
      const says = await page.eval(`throughline.probe(${t}).thread`), sees = green(decode(await page.shot()));
      assert.ok(sees.n > 400, `at ${t.toFixed(2)} s there should be a green square on screen (found ${sees.n} px)`);
      const off = Math.hypot(sees.x - says[0], sees.y - says[1]);
      assert.ok(off < 1, `at ${t.toFixed(2)} s the picture is ${off.toFixed(2)} px away from the thread (${sees.x.toFixed(1)}, ${sees.y.toFixed(1)} against ${says[0].toFixed(1)}, ${says[1].toFixed(1)})`);
    }
    assert.deepEqual(page.errors, []);
  } finally { await browser.close(); }
});

test('asking where an HTML thread is leaves the page at the instant it was showing', { skip: !chrome && 'no Chrome on this machine' }, async () => {
  const { browser, page } = await open(fixture);
  try {
    const hash = async () => { const d = decode(await page.shot()).data; let h = 0; for (let i = 0; i < d.length; i += 7) h = (h * 31 + d[i]) | 0; return h; };
    await page.eval('throughline.seek(4)');                               // inside the HTML act
    const before = await hash();
    await page.eval('for (let i = 0; i < 50; i++) throughline.travel(3 + i * 0.02, 3.5 + i * 0.02); 0');
    assert.equal(await hash(), before);
  } finally { await browser.close(); }
});

/** Where the picture has its green square, against where the film says the thread is, at instants inside acts and handoffs. */
async function aligned(page, film) {
  const times = [...film.acts.flatMap(a => [a.t0 + 0.3, (a.t0 + a.t1) / 2, a.t1 - 0.3]), ...film.handoffs.flatMap(h => [0.25, 0.5, 0.75].map(k => h.t0 + (h.t1 - h.t0) * k))];
  for (const t of times) {
    await page.eval(`throughline.seek(${t})`);
    const says = await page.eval(`throughline.probe(${t}).thread`), sees = green(decode(await page.shot()));
    assert.ok(sees.n > 400, `at ${t.toFixed(2)} s there should be a green square on screen (found ${sees.n} px)`);
    const off = Math.hypot(sees.x - says[0], sees.y - says[1]);
    assert.ok(off < 1, `at ${t.toFixed(2)} s the picture is ${off.toFixed(2)} px away from the thread (${sees.x.toFixed(1)}, ${sees.y.toFixed(1)} against ${says[0].toFixed(1)}, ${says[1].toFixed(1)})`);
  }
}

test('an act drawn by Three.js is placed where the thread is — under its own moving camera, and through zooming, rolling handoffs', { skip: noThree }, async () => {
  const { browser, page, film } = await open(fileURLToPath(new URL('./fixtures/three.html', import.meta.url)));
  try {
    assert.deepEqual(film.acts.map(a => a.kind), ['2d', 'gl', '2d']);
    await aligned(page, film);
    assert.deepEqual(page.errors, []);
  } finally { await browser.close(); }
});

test('a film that loads modules opens over http from tools/serve.mjs, which serves nothing outside the project', { skip: noThree }, async () => {
  const { server, url } = await serve({ root, port: 0 });
  const { launch } = await import('../tools/cdp.mjs');
  const browser = await launch({ width: 1280, height: 720 });
  try {
    const page = await browser.page(`${url}/test/fixtures/three.html`, { width: 1280, height: 720 });
    assert.equal(await page.eval('(async () => { await throughline.ready; return throughline.acts.length; })()'), 3);
    assert.deepEqual(page.errors, []);
    const get = path => new Promise((done, fail) => request(`${url}${path}`, res => { res.resume(); done({ code: res.statusCode, type: res.headers['content-type'] }); }).on('error', fail).end());
    assert.match((await get('/lib/throughline-three.js')).type, /^text\/javascript/);          // a browser refuses a module of any other type
    assert.equal((await get('/%2e%2e/%2e%2e/etc/hosts')).code, 404);          // the dots are resolved first: this asks for <project>/etc/hosts
    assert.equal((await get('/..%2f..%2fetc%2fhosts')).code, 403);            // and this one really points outside
    assert.equal((await get('/nothing-here.js')).code, 404);
  } finally { await browser.close(); server.close(); }
});

// ── every way into an act: 'frame', 'pan' (twice, one of them turning and pulling out) and an iris with a flood

const styles = fileURLToPath(new URL('./fixtures/styles.html', import.meta.url));
const noChrome = !chrome && 'no Chrome on this machine';
/** Share of a picture that is the given colour, within a tolerance. */
const shareOf = (img, [r, g, b], tol = 40) => { let n = 0; for (let i = 0; i < img.data.length; i += 3) if (Math.abs(img.data[i] - r) < tol && Math.abs(img.data[i + 1] - g) < tol && Math.abs(img.data[i + 2] - b) < tol) n++; return n / (img.data.length / 3); };

test('a frame opens around the thread, a pan shows two acts side by side only while the seam is in frame, a flood fills the frame with the thread', { skip: noChrome }, async () => {
  const { browser, page, film } = await open(styles);
  try {
    assert.deepEqual(film.handoffs.map(h => h.via), ['frame', 'pan', 'pan', 'iris']);
    const shown = t => page.eval(`throughline.probe(${t}).shown`), shot = async t => { await page.eval(`throughline.seek(${t})`); return decode(await page.shot()); };
    const [frame, right, far, flood] = film.handoffs, mid = h => (h.t0 + h.t1) / 2;

    // frame: the picture of the new act is where the thread is all the way through, as with an iris
    for (const k of [0.25, 0.5, 0.75]) {
      const t = frame.t0 + (frame.t1 - frame.t0) * k, says = await page.eval(`throughline.probe(${t}).thread`), sees = green(await shot(t));
      assert.ok(sees.n > 400 && Math.hypot(sees.x - says[0], sees.y - says[1]) < 1, `frame handoff at ${t.toFixed(2)} s: the picture is off the thread`);
    }
    assert.deepEqual(await shown(mid(frame)), [0, 1]);

    // pans: one act before, two while the seam crosses, one after — and the seam is out of frame at both ends
    for (const [h, from] of [[right, 1], [far, 2]]) {
      assert.deepEqual(await shown(h.t0 - 0.01), [from]);
      assert.deepEqual(await shown(h.t0 + 1e-6), [from], 'the seam must still be out of frame as the pan starts');
      assert.deepEqual(await shown(mid(h)), [from, from + 1]);
      assert.deepEqual(await shown(h.t1 - 1e-6), [from + 1], 'and out of frame again as it ends');
      assert.deepEqual(await shown(h.t1 + 0.3), [from + 1]);
    }
    // half-way through the first pan both grounds are in the picture, each on its own side of a straight seam
    const half = await shot(mid(right)), a = shareOf(half, [0x1b, 0x2a, 0x4a], 12), b = shareOf(half, [0x3a, 0x1f, 0x2d], 12);
    assert.ok(a > 0.15 && b > 0.15 && a + b > 0.9, `both grounds should show (${a.toFixed(2)} and ${b.toFixed(2)})`);

    // flood: for a moment the whole frame is the thread's colour, and the new act opens through it afterwards
    assert.ok(shareOf(await shot(mid(flood)), [255, 0, 0]) > 0.97, 'the flood should cover the frame at its height');
    const late = await shot(flood.t0 + (flood.t1 - flood.t0) * 0.75);
    assert.ok(shareOf(late, [255, 0, 0]) > 0.2 && shareOf(late, [0x2a, 0x2a, 0x2a], 12) > 0.1, 'then the next act shows through the middle of it');
    assert.deepEqual(page.errors, []);
  } finally { await browser.close(); }
});

/** A film of handoffs has no jump, cut or pop in it — and as a slideshow every swap is caught, and every mark planted in it. */
async function carried(file) {
  const measure = await import('../tools/measure.mjs');
  let { browser, page, film } = await open(file);
  try {
    const model = await measure.model(page, film), seen = await measure.pictures(page, film, { moved: model.moved });
    assert.deepEqual(model.jumps, []);
    assert.deepEqual(seen.cuts, []);
    assert.deepEqual(seen.pops, []);
    assert.ok(model.probes.every(p => p[4]), 'the thread stays on screen');
    assert.deepEqual(film.planted, [], 'nothing is planted in the film itself');
  } finally { await browser.close(); }
  ({ browser, page, film } = await open(file, { query: { mode: 'slides' } }));
  try {
    const { jumps, moved } = await measure.model(page, film);
    for (const h of film.handoffs) assert.ok(jumps.some(j => Math.abs(j.t - (h.t0 + h.t1) / 2) < 0.02), `the swap into ${h.to} at ${((h.t0 + h.t1) / 2).toFixed(2)} s should be found`);
    // the control also switches one small mark on in every act; the film's own account says nothing of them, the pictures must
    assert.deepEqual(film.planted.map(m => m.act), film.acts.map(x => x.name));
    const seen = await measure.pictures(page, film, { moved });
    for (const h of film.handoffs) assert.ok(seen.cuts.some(c => Math.abs(c.t - (h.t0 + h.t1) / 2) < 0.02), `the swap into ${h.to} should be seen in the picture`);
    for (const m of film.planted) assert.ok(seen.pops.some(p => Math.abs(p.t - m.t) < 1 / film.fps && p.box[0] >= m.box[0] / 4 - 2 && p.box[2] <= m.box[2] / 4 + 2), `the mark planted in ${m.act} at ${m.t} s should be found as a pop`);
  } finally { await browser.close(); }
}
test('none of the handoff styles jumps, cuts or pops — and as a slideshow every swap is caught, and every mark planted in it', { skip: noChrome }, () => carried(styles));

// ── the four ways that came with 0.5: a curtain, a trace, a pass, a flip

const more = fileURLToPath(new URL('./fixtures/more.html', import.meta.url));
const GROUND = [[0x10, 0x10, 0x10], [0x1b, 0x2a, 0x4a], [0x3a, 0x1f, 0x2d], [0x17, 0x36, 0x2a], [0x2a, 0x2a, 0x2a], [0x33, 0x30, 0x1a]], RED = [255, 0, 0];
const at = (img, x, y) => { const i = (Math.round(y) * img.width + Math.round(x)) * 3; return [img.data[i], img.data[i + 1], img.data[i + 2]]; };
const is = (c, [r, g, b], tol = 12) => Math.abs(c[0] - r) < tol && Math.abs(c[1] - g) < tol && Math.abs(c[2] - b) < tol;

test('a curtain is a bar before it is a gap, a trace opens along the line the thread drew, a pass fills the frame with the thread, a flip stands both acts edge on', { skip: noChrome }, async () => {
  const { browser, page, film } = await open(more);
  try {
    assert.deepEqual(film.handoffs.map(h => h.via), ['curtain', 'trace', 'pass', 'flip', 'curtain']);
    const probe = t => page.eval(`throughline.probe(${t})`), shot = async t => { await page.eval(`throughline.seek(${t})`); return decode(await page.shot()); };
    const [curtain, trace, pass, flip, level] = film.handoffs, part = (h, k) => h.t0 + (h.t1 - h.t0) * k, mid = h => part(h, 0.5);
    const W = film.width, H = film.height;

    // curtain: the thread is upright, so the bar is. It reaches from the top of the frame to the bottom before anything
    // of the new act shows; then it parts, and the new act is between its halves with the old one on both sides.
    let p = await probe(part(curtain, 0.37)), img = await shot(part(curtain, 0.37));
    assert.deepEqual(p.shown, [0], 'while the bar stretches the new act is not in the picture');
    assert.ok(is(at(img, p.thread[0], 6), RED, 40) && is(at(img, p.thread[0], H - 6), RED, 40), 'the bar should reach both edges of the frame');
    assert.ok(shareOf(img, GROUND[1], 12) < 0.001 && shareOf(img, RED) < 0.02, 'and be only a bar');
    p = await probe(part(curtain, 0.7)); img = await shot(part(curtain, 0.7));
    assert.deepEqual(p.shown, [0, 1]);
    const gap = shareOf(img, GROUND[1], 12);
    assert.ok(gap > 0.1 && gap < 0.7 && shareOf(img, GROUND[0], 12) > 0.2, `the gap should show the new act between two halves of the old (${gap.toFixed(2)})`);
    assert.ok(is(at(img, p.thread[0] + 20, 8), GROUND[1]) && is(at(img, 4, 8), GROUND[0]) && is(at(img, W - 4, 8), GROUND[0]), 'new in the middle, old at both sides');
    let sees = green(img);
    assert.ok(sees.n > 400, 'the new act is drawn where the thread is');
    // the aimed one parts up and down instead
    p = await probe(part(level, 0.7)); img = await shot(part(level, 0.7));
    assert.ok(is(at(img, W / 2, 4), GROUND[4]) && is(at(img, W / 2, H - 4), GROUND[4]) && is(at(img, 4, p.thread[1] + 16), GROUND[5]) && is(at(img, W - 4, p.thread[1] + 16), GROUND[5]), 'a curtain aimed down parts up and down');

    // trace: before it opens there is a line from where the thread left to where it is, and only the old act.
    // Later the new act shows around that line — also back where the flight began, far from the thread.
    const world = (q, s) => { const c = Math.cos(q.cam[3]), n = Math.sin(q.cam[3]), x = (s[0] - W / 2) / q.cam[2], y = (s[1] - H / 2) / q.cam[2]; return [q.cam[0] + c * x - n * y, q.cam[1] + n * x + c * y]; };
    const screen = (q, w) => { const c = Math.cos(q.cam[3]), n = Math.sin(q.cam[3]), x = w[0] - q.cam[0], y = w[1] - q.cam[1]; return [W / 2 + (c * x + n * y) * q.cam[2], H / 2 + (-n * x + c * y) * q.cam[2]]; };
    const left = await probe(trace.t0), from = world(left, left.thread);
    p = await probe(part(trace, 0.33)); img = await shot(part(trace, 0.33));
    let start = screen(p, from);
    const flown = Math.hypot(p.thread[0] - start[0], p.thread[1] - start[1]);
    assert.deepEqual(p.shown, [1], 'a trace has not opened yet a third of the way in');
    assert.ok(flown > 40, `the thread should have flown some way by then (${flown.toFixed(0)} px)`);
    assert.ok(is(at(img, start[0], start[1]), RED, 40), 'the line starts where the thread left');
    assert.ok(shareOf(img, RED) * W * H > p.thread[2] * p.thread[3] + 2 * flown, 'and runs all the way to the thread');
    p = await probe(part(trace, 0.72)); img = await shot(part(trace, 0.72));
    start = screen(p, from);
    assert.deepEqual(p.shown, [1, 2]);
    assert.ok(Math.hypot(p.thread[0] - start[0], p.thread[1] - start[1]) > 150, 'by now the thread is far from where it left');
    assert.ok(start[0] > 30 && start[0] < W - 30 && start[1] > 30 && start[1] < H - 60, 'and that place is still in frame');
    assert.ok(is(at(img, start[0], start[1] + 24), GROUND[2]), 'the new act shows around the start of the line, not only around the thread');
    const through = shareOf(img, GROUND[2], 12);
    assert.ok(through > 0.02 && through < 0.6 && shareOf(img, GROUND[1], 12) > 0.3, `most of the picture is still the old act (${through.toFixed(2)})`);

    // pass: the thread is the whole picture while the acts change places, and the film says so of the thread itself
    assert.deepEqual((await probe(mid(pass) - 1e-4)).shown, [2]);
    p = await probe(mid(pass) + 1e-4);
    assert.deepEqual(p.shown, [3]);
    assert.ok(p.thread[2] > Math.hypot(W, H) && p.thread[3] > Math.hypot(W, H), 'the thread is as big as the frame, by its own account');
    assert.ok(shareOf(await shot(mid(pass)), RED) > 0.999, 'and nothing else is in the picture');
    assert.ok(await page.eval(`throughline.travel(${mid(pass) - 1e-4}, ${mid(pass) + 1e-4})`) < 1, 'nothing moves across the change');
    img = await shot(part(pass, 0.2));
    assert.ok(shareOf(img, RED) > 0.02 && shareOf(img, GROUND[2], 12) > 0.5, 'on the way there it is a thread growing over the old act');

    // flip: the old act turns away about the thread and shows the stage behind it; half-way both acts are edge on
    img = await shot(part(flip, 0.35));
    assert.ok(shareOf(img, [0, 0, 0], 6) > 0.15 && shareOf(img, GROUND[3], 12) > 0.3, 'a turning act uncovers the stage');
    assert.deepEqual((await probe(mid(flip) - 1e-4)).shown, [3]);
    assert.deepEqual((await probe(mid(flip) + 1e-4)).shown, [4]);
    img = await shot(mid(flip));
    assert.ok(shareOf(img, [0, 0, 0], 6) > 0.98, 'edge on, there is only the hinge and the thread');
    p = await probe(mid(flip));
    assert.ok(is(at(img, p.thread[0], 8), RED, 60) && is(at(img, p.thread[0], H - 8), RED, 60), 'the hinge runs through the thread from edge to edge');
    assert.ok(await page.eval(`throughline.travel(${mid(flip) - 1e-4}, ${mid(flip) + 1e-4})`) < 2, 'and nothing moves far across the change');
    img = await shot(part(flip, 0.8));
    assert.ok(shareOf(img, GROUND[4], 12) > 0.4 && shareOf(img, GROUND[3], 12) < 0.001, 'then the other side is the new act');
    assert.deepEqual(page.errors, []);
  } finally { await browser.close(); }
});

test('none of the four later handoff styles jumps, cuts or pops either — and as a slideshow they are caught the same', { skip: noChrome }, () => carried(more));

test('a pan that is too short is refused with the distance it needs, and a prop that does not exist is refused by name', { skip: noChrome }, async () => {
  const { browser, page } = await open(styles, { query: { short: true } });
  try {
    assert.match(await page.eval('window.refused'), /pan into "mark" is too short.*fly at least \d+/s);
    assert.match(await page.eval('window.typo'), /act "mark" has no prop "tnit" \(it takes: tint\)/);
  } finally { await browser.close(); }
});

// ── small things: the checker has to tell what is switched from what moves, in real pictures

const local = fileURLToPath(new URL('./fixtures/local.html', import.meta.url));
async function watchCase(name) {
  const measure = await import('../tools/measure.mjs');
  const { browser, page, film } = await open(local, { query: { case: name } });
  try { const model = await measure.model(page, film); return await measure.pictures(page, film, { moved: model.moved }); }
  finally { await browser.close(); }
}

test('in a real film: a thing switched on is a pop, a thing gone for a frame is a flicker, a declared step is only counted', { skip: noChrome }, async () => {
  const pop = await watchCase('pop');
  assert.equal(pop.pops.length, 1);
  assert.ok(Math.abs(pop.pops[0].t - 1.0123) < 0.001 && !pop.pops[0].flicker);
  const flicker = await watchCase('flicker');
  assert.equal(flicker.pops.length, 1);
  assert.ok(flicker.pops[0].flicker && Math.abs(flicker.pops[0].t - 1.01) < 0.001);
  const steps = await watchCase('steps');
  assert.deepEqual(steps.pops, []);
  assert.equal(steps.steps, 1);
});

test('in a real film: things that drift, cross fast or fade are not pops, and neither is HTML text that a browser moves in whole pixels', { skip: noChrome }, async () => {
  for (const name of ['still', 'slow', 'fast', 'fade', 'text']) assert.deepEqual((await watchCase(name)).pops, [], `case "${name}"`);
});

// ── cases from a review of the checker: three it used to miss, three it must not start calling mistakes

const holes = fileURLToPath(new URL('./fixtures/holes.html', import.meta.url));
async function watchHole(name, options = {}) {
  const measure = await import('../tools/measure.mjs');
  const { browser, page, film } = await open(holes, { query: { case: name } });
  try { const model = await measure.model(page, film); return Object.assign(await measure.pictures(page, film, { moved: model.moved, ...options }), { jumps: model.jumps, fastest: Math.max(...model.moved) }); }
  finally { await browser.close(); }
}

test('found: the whole picture stepping a little brighter at once, a small thing switched on behind five big moving ones, a square switched on in two halves', { skip: noChrome }, async () => {
  const dim = await watchHole('dim');
  assert.equal(dim.cuts.length, 1);
  assert.ok(dim.cuts[0].faint && Math.abs(dim.cuts[0].t - 1.0123) < 0.001 && dim.cuts[0].share > 0.9);
  const crowd = await watchHole('crowd');
  assert.equal(crowd.pops.length, 1);
  assert.ok(Math.abs(crowd.pops[0].t - 1.0123) < 0.001 && crowd.pops[0].box[0] > 200, 'the square, not a bar');
  const split = await watchHole('split');
  assert.equal(split.pops.length, 2);
  assert.ok(Math.abs(split.pops[0].t - (1 + 0.49 / 30)) < 0.001 && Math.abs(split.pops[1].t - (1 + 0.51 / 30)) < 0.001);
  assert.ok(split.pops[0].box[2] <= split.pops[1].box[0] + 3, 'the left half first, then the right');
});

test('repeat: an act that goes by the clock is the same picture twice; one that remembers how often it was drawn is not, and the check says where and by how much', { skip: noChrome }, async () => {
  const measure = await import('../tools/measure.mjs');
  const again = async name => { const { browser, page, film } = await open(holes, { query: { case: name } }); try { return await measure.repeat(page, film); } finally { await browser.close(); } };
  assert.deepEqual(await again('sweep'), { of: 12, same: 12, shade: [], unlike: [] });
  const memory = await again('memory');
  assert.equal(memory.same, 0, 'not one instant came out the same');
  assert.deepEqual(memory.shade, [], 'and none of them only by a shade');
  assert.deepEqual(memory.unlike.map(d => Math.round(d.t * 1000)), Array.from({ length: 12 }, (_, i) => Math.round(2000 * (i + 0.37) / 12)));
  for (const d of memory.unlike) {
    assert.ok(d.most > 150, `a light square on a dark ground, not a shade (${d.most} of 255)`);
    assert.ok(d.px >= 60 && d.px <= 2 * 34 * 34, `two squares at most (${d.px} px)`);
    // the square is 30 units high from y = 300, in a 1000 × 600 box shown at 1.08 px a unit, 36 px down the picture
    assert.ok(Math.abs(d.box[1] - (36 + 300 * 1.08)) <= 2 && Math.abs(d.box[3] - (36 + 330 * 1.08)) <= 2, `in the square's rows (${d.box.join(' ')})`);
  }
});

test('pure: a random number drawn while setting up, the clock read while drawing, a timer, an animation outside the acts — each named with its line; a seeded film is clean', { skip: noChrome }, async () => {
  const { HOOK, pure } = await import('../tools/pure.mjs');
  const impure = fileURLToPath(new URL('./fixtures/impure.html', import.meta.url));
  const watch = async name => { const { browser, page, film } = await open(impure, { query: { case: name }, before: HOOK }); try { return await pure(page, film); } finally { await browser.close(); } };
  assert.deepEqual(await watch('clean'), { reads: [], running: [], pure: true });
  const setup = await watch('setup');
  assert.equal(setup.pure, false);
  assert.deepEqual(setup.reads.map(r => [r.what, r.phase, r.where]), [['Math.random()', 'load', 'impure.html:22']]);
  const clock = await watch('clock');
  assert.ok(clock.reads.some(r => r.what === 'Date.now()' && r.phase === 'seek' && r.where === 'impure.html:27' && r.n >= 6), JSON.stringify(clock.reads));
  const later = await watch('later');
  assert.deepEqual(later.reads.map(r => [r.what, r.phase, r.where]), [['setTimeout()', 'seek', 'impure.html:29']]);
  const overlay = await watch('overlay');
  assert.deepEqual(overlay, { reads: [], running: [{ what: 'animation spin', on: 'div.badge' }], pure: false });
  // Three.js gives every object a random id while it is set up: an id is never drawn, so it is not counted
  if (three) {
    const { browser, page, film } = await open(fileURLToPath(new URL('./fixtures/three.html', import.meta.url)), { before: HOOK });
    try { assert.deepEqual(await pure(page, film), { reads: [], running: [], pure: true }); } finally { await browser.close(); }
  }
});

test('not mistakes: a dive five hundred times deeper in nine frames, a page of small text under a slow zoom, a thin bar crossing fast', { skip: noChrome }, async () => {
  const dive = await watchHole('dive');
  assert.ok(dive.fastest > 3000, `the dive is as steep as meant (${Math.round(dive.fastest)} px in a frame)`);
  for (const [name, seen] of [['dive', dive], ['dense', await watchHole('dense')], ['sweep', await watchHole('sweep')]]) {
    assert.deepEqual(seen.jumps, [], `jumps in "${name}"`);
    assert.deepEqual(seen.cuts, [], `cuts in "${name}"`);
    assert.deepEqual(seen.pops, [], `pops in "${name}"`);
  }
});

test('under a fast camera: a square switched on in mid-pan is found once the picture is held steady against the camera, and the same pan with nothing switched in it passes', { skip: noChrome }, async () => {
  const rush = await watchHole('rush');
  assert.ok(rush.fastest > 100, `the camera is fast (${Math.round(rush.fastest)} px in a frame; calm is 48)`);
  assert.ok(rush.steadied >= 17 && rush.skipped === 0, `every fast interval was looked through (${rush.steadied} held steady, ${rush.skipped} given up)`);
  assert.deepEqual(rush.cuts, []);
  assert.equal(rush.pops.length, 1);
  const pop = rush.pops[0];
  assert.ok(pop.steadied && Math.abs(pop.t - 0.6123) < 0.001, `found at ${pop.t} s`);
  // where the square is on screen at that instant (not a frame later, where the steadied picture has it), in the small
  // picture: of the act's 3000 × 600 box a 1000 × 600 window is in view, fitted to 90 % of 1280 × 720
  const k = Math.min(1280 / 1000, 720 / 600) * 0.9 / 4, x = 320 / 2 + (1700 + 15 - (2000 * (pop.to - 0.3) / 0.6 + 500)) * k, y = 180 / 2 + (4 + 15 - 300) * k;
  assert.ok(Math.abs((pop.box[0] + pop.box[2]) / 2 - x) < 3 && Math.abs((pop.box[1] + pop.box[3]) / 2 - y) < 3, `at ${pop.box} (the square is at ${x.toFixed(0)}, ${y.toFixed(0)})`);
  const clean = await watchHole('rushclean');
  assert.ok(clean.steadied >= 17);
  assert.deepEqual(clean.pops, []);
  assert.deepEqual(clean.cuts, []);
  // and it is the steadying that finds it: left to the cut test, as before 0.5, those intervals say nothing
  const blind = await watchHole('rush', { steady: false });
  assert.ok(blind.skipped >= 17 && blind.steadied === 0);
  assert.deepEqual(blind.pops, []);
});

test('a film with more WebGL acts than a browser keeps contexts for still draws every one of them, and the same as before', { skip: noChrome }, async () => {
  const { browser, page, film } = await open(holes, { query: { case: 'manygl' } });
  try {
    assert.equal(film.acts.length, 20);
    const mid = i => (film.acts[i].t0 + film.acts[i].t1) / 2 + (i ? 0.2 : 0), shoot = async t => { await page.eval(`throughline.seek(${t})`); return decode(await page.shot()); };
    const centre = img => { const p = (Math.round(img.height * 0.45) * img.width + Math.round(img.width / 2)) * 3; return [img.data[p], img.data[p + 1], img.data[p + 2]]; };
    const first = await shoot(mid(0));
    assert.deepEqual(centre(first).map(v => Math.round(v / 26)), [0, 10, 3], 'the first act draws its triangle');
    for (let i = 1; i < 20; i++) { const c = centre(await shoot(mid(i))); assert.ok(Math.abs(c[0] - 255 * i / 19) < 6 && Math.abs(c[1] - 255 * (1 - i / 19)) < 6, `act ${i} draws its own tone (${c})`); }
    const again = await shoot(mid(0));       // by now its context has been given up and made again
    assert.ok(first.data.equals ? first.data.equals(again.data) : Buffer.from(first.data).equals(Buffer.from(again.data)), 'the first act comes back pixel for pixel');
  } finally { await browser.close(); }
});

test('an HTML thread that is turned is measured as itself, not as the upright box around it', { skip: noChrome }, async () => {
  const { browser, page, film } = await open(holes, { query: { case: 'tilted' } });
  try {
    const p = await page.eval('throughline.probe(0.5)'), k = Math.min(film.width / 1000, film.height / 600) * 0.9;       // the act's box is fitted to 90 % of the frame
    assert.ok(Math.abs(p.thread[2] / p.thread[3] - 5) < 0.1, `200 × 40 keeps its shape (${p.thread[2].toFixed(1)} × ${p.thread[3].toFixed(1)})`);
    assert.ok(Math.abs(p.thread[2] - 200 * k) < 3, 'and its size');
    const img = decode(await page.shot()), at = (dx, dy) => { const q = (Math.round(p.thread[1] + dy) * img.width + Math.round(p.thread[0] + dx)) * 3; return img.data[q] > 200 && img.data[q + 2] < 90; };
    const c = Math.cos(Math.PI / 6), s = Math.sin(Math.PI / 6), far = 90 * k;
    assert.ok(at(0, 0) && at(far * c, far * s) && at(-far * c, -far * s), 'the thread lies along the node, 30° down to the right');
    assert.ok(!at(far * c, -far * s) && !at(far, 0), 'and not along the other diagonal or flat');
  } finally { await browser.close(); }
});

// ── what a film and its acts say about themselves

test('a flip out of an act whose thread is an HTML node: the thread is where the film says, whatever was painted before', { skip: noChrome }, async () => {
  const { browser, page } = await open(holes, { query: { case: 'turnover' } });
  try {
    const orange = img => { let n = 0, sx = 0, sy = 0; for (let y = 0, i = 0; y < img.height; y++) for (let x = 0; x < img.width; x++, i += 3) if (img.data[i] > 230 && Math.abs(img.data[i + 1] - 0x5b) < 40 && Math.abs(img.data[i + 2] - 0x2e) < 40) { n++; sx += x + 0.5; sy += y + 0.5; } return { n, x: sx / n, y: sy / n }; };
    const shot = async t => { await page.eval(`throughline.seek(${t})`); return page.shot(); };
    // in film order, so that every instant is asked about with the plate still turned from the one before
    // (not the instants nearest edge on: there the hinge is as bright as the thread, and it is not the thread)
    for (const t of [0.9, 1.15, 1.3, 1.38, 1.42]) {
      const sees = orange(decode(await shot(t))), says = await page.eval(`throughline.probe(${t}).thread`);
      assert.ok(sees.n > 500 && Math.hypot(sees.x - says[0], sees.y - says[1]) < 2.5, `at ${t} s the thread is drawn at ${sees.x.toFixed(0)}, ${sees.y.toFixed(0)} and the film says ${says[0].toFixed(0)}, ${says[1].toFixed(0)}`);
    }
    const after = await shot(1.36);
    await shot(0.2);
    assert.ok(after.equals(await shot(1.36)), 'the same instant gives the same picture whether the plate was turned before it or lay flat');
    assert.deepEqual(page.errors, []);
  } finally { await browser.close(); }
});

test('a film lists its cues in order, an act gets the defaults of the props it was not handed, and the catalogue says what it takes', { skip: noChrome }, async () => {
  const { browser, page, film } = await open(styles);
  try {
    const cues = await page.eval('throughline.cues()');
    assert.deepEqual(cues.map(c => c.kind), ['leave', 'land', 'leave', 'land', 'leave', 'land', 'leave', 'land']);
    assert.deepEqual(cues.map(c => c.t), film.handoffs.flatMap(h => [h.t0, h.t1]).map(t => +t.toFixed(4)));
    assert.ok(cues.every(c => c.x >= -1 && c.x <= 1 && c.strength === 1 && c.act === 'mark'));
    assert.deepEqual(film.handoffs.map(h => h.flood), [0, 0, 0, 1]);
    // the first act was handed no props: it stands on the ground its definition gives as the default
    await page.eval('throughline.seek(0.3)');
    assert.ok(shareOf(decode(await page.shot()), [0x10, 0x10, 0x10], 10) > 0.9);
    assert.deepEqual((await page.eval('TL.acts()')).map(d => [d.name, d.kind, d.props.tint.default, d.steps, d.cues]), [['mark', '2d', '#101010', false, false]]);
  } finally { await browser.close(); }
});

test('the tools that read them: cues gives every cue the frame it falls in, acts gives every act a page of its own', { skip: noChrome }, async () => {
  const { execFileSync } = await import('node:child_process');
  const { mkdtempSync, rmSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const run = (...argv) => JSON.parse(execFileSync(process.execPath, argv, { cwd: root, encoding: 'utf8' }));

  const sound = run('tools/cues.mjs', 'test/fixtures/styles.html', '--json');
  assert.equal(sound.cues.length, 8);
  assert.ok(sound.cues.every(c => c.frame === Math.round(c.t * sound.fps)));

  const dir = mkdtempSync(join(tmpdir(), 'vibing-video-test-'));
  try {
    const [word] = run('tools/acts.mjs', 'acts/wordmark.js', '--json', '--out', join(dir, 'acts.png'));
    assert.equal(word.name, 'wordmark');
    assert.deepEqual(word.cues.map(c => c.kind), ['gather', 'hop', 'settle']);
    assert.deepEqual(Object.keys(word.props), ['word', 'size', 'tag']);
    // the page it wrote is a film like any other
    const { browser, film } = await open(join(dir, 'acts', 'wordmark.html'));
    await browser.close();
    assert.deepEqual([film.acts.length, film.duration], [1, word.dur]);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

// ── a hole that Chrome once cut

test('a WebGL act under an opening iris is whole: no square of bare ground where the browser thought it was hidden', { skip: noChrome }, async () => {
  // With the iris clipped by circle(), Chrome took the square inside the circle for an occluder and cut it out of the
  // WebGL canvas underneath, mirrored top to bottom — at these three instants of this film, and not a millisecond
  // either side. `check` found it as a flicker. (If the film is re-timed these instants mean nothing in particular,
  // and the test only says that the plain is where it should be.)
  const { browser, page } = await open(fileURLToPath(new URL('../films/mixed/film.html', import.meta.url)));
  try {
    for (const t of [293 / 30, 292 / 30 + 5 / 240, 292 / 30 + 3 / 120]) {
      await page.eval(`throughline.seek(${t})`);
      const img = decode(await page.shot());
      let bare = 0, n = 0;
      for (let y = 664; y < 795; y++) for (let x = 1131; x < 1262; x++, n++) { const o = (y * img.width + x) * 3; if (Math.abs(img.data[o] - 10) < 4 && Math.abs(img.data[o + 1] - 14) < 4 && Math.abs(img.data[o + 2] - 25) < 4) bare++; }
      assert.ok(bare < 0.05 * n, `at ${t.toFixed(4)} s ${Math.round(100 * bare / n)} % of the patch is bare ground`);
    }
  } finally { await browser.close(); }
});

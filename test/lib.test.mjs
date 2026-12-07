// The arithmetic of the library that does not need a browser.
import { test } from 'node:test';
import assert from 'node:assert/strict';

await import('../lib/throughline.js');
const { M, M4, lensOf, rad } = globalThis.TL;
const near = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `${a} ≠ ${b}`);

test('the lens carries a picture of the box to where the box is on screen', () => {
  const W = 1920, H = 1080, box = [1600, 900];
  for (const m of [M.of(160, 90, 1, 0), M.of(700, -200, 2.3, rad(25)), M.of(-3000, 4100, 0.31, rad(-140))]) {
    const lens = lensOf(m, box, W, H);
    for (const [x, y] of [[0, 0], [1600, 0], [0, 900], [800, 450], [333, 777], [-500, 2000]]) {
      // the act's projection puts (x, y) of its box at these clip coordinates …
      const c = M4.pt(lens, x / box[0] * 2 - 1, 1 - y / box[1] * 2, 0.3, 1);
      // … and the screen has to show it where the 2-D transform says the point is
      const want = M.pt(m, x, y);
      near((c[0] / c[3] + 1) / 2 * W, want[0], 1e-6);
      near((1 - c[1] / c[3]) / 2 * H, want[1], 1e-6);
      near(c[2], 0.3); near(c[3], 1);   // depth is left alone
    }
  }
});

test('the lens survives perspective: it is applied after the divide-by-w is set up', () => {
  const box = [1600, 900], m = M.of(300, 120, 1.7, rad(-12));
  const clip = M4.mul(M4.persp(rad(40), 16 / 9, 0.1, 100), M4.look([3, 4, 9], [0, 1, 0]));
  const p = [1.2, 0.4, -2], inBox = M4.toBox(clip, p, box), want = M.pt(m, inBox.x, inBox.y);
  const c = M4.pt(M4.mul(lensOf(m, box, 1920, 1080), clip), ...p);
  near((c[0] / c[3] + 1) / 2 * 1920, want[0], 1e-6);
  near((1 - c[1] / c[3]) / 2 * 1080, want[1], 1e-6);
});

test('a camera looks where it is pointed', () => {
  const box = [1600, 900], eye = [4, 7, 11], at = [1, 2, -3];
  const clip = M4.mul(M4.persp(rad(36), box[0] / box[1], 0.5, 200), M4.look(eye, at));
  const p = M4.toBox(clip, at, box);
  near(p.x, 800, 1e-6); near(p.y, 450, 1e-6);
  near(p.depth, Math.hypot(eye[0] - at[0], eye[1] - at[1], eye[2] - at[2]), 1e-9);   // depth is distance along the view
  assert.ok(M4.toBox(clip, [eye[0] * 2 - at[0], eye[1] * 2 - at[1], eye[2] * 2 - at[2]], box).depth < 0);   // behind the camera
  assert.ok(M4.toBox(clip, [at[0], at[1] + 1, at[2]], box).y < 450);   // up in the scene is up in the box
});

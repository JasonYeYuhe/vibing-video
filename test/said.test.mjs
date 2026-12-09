// What is said: captions read from SRT and WebVTT, a film cut to them, set along the bottom, a dub that moves the film
// to another voice, a warp by hand, and the legibility check's two new questions (captions, and what lies under them).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { findChrome } from '../tools/cdp.mjs';
import { open } from '../tools/shared.mjs';
import { read } from '../tools/read.mjs';

let chrome = true;
try { findChrome(); } catch { chrome = false; }
const noChrome = !chrome && 'no Chrome on this machine';
const fixture = fileURLToPath(new URL('./fixtures/said.html', import.meta.url));
const about = (a, b, by = 1e-3) => Math.abs(a - b) <= by;

// the library outside a page: enough of a window for TL.subs
const win = { location: { search: '' } };
new Function('window', readFileSync(fileURLToPath(new URL('../lib/throughline.js', import.meta.url)), 'utf8'))(win);
const { subs } = win.TL;

test('subs: SRT and WebVTT, lines run together, word timing from WebVTT timestamps, lists from a speech-to-text tool', () => {
  const srt = subs('1\r\n00:00:00,500 --> 00:00:02,000\r\nHello there,\r\ngeneral.\r\n\r\n2\r\n00:01:02,250 --> 00:01:03,000 \r\n<i>Bye.</i>\r\n');
  assert.deepEqual(srt, [{ t0: 0.5, t1: 2, text: 'Hello there, general.', words: null }, { t0: 62.25, t1: 63, text: 'Bye.', words: null }]);
  const vtt = subs('WEBVTT\n\nNOTE made by hand\n\n00:02.500 --> 00:04.000 align:center\n<00:02.500>One <00:03.000>two <c.x><00:03.400>three</c>');
  assert.deepEqual(vtt, [{ t0: 2.5, t1: 4, text: 'One two three', words: [{ w: 'One', t0: 2.5, t1: 3 }, { w: 'two', t0: 3, t1: 3.4 }, { w: 'three', t0: 3.4, t1: 4 }] }]);
  // Chinese is set character by character, punctuation held to the one before, a Latin run kept whole
  const zh = subs('00:01.000 --> 00:02.000\n<00:01.000>你好，<00:01.500>用AI');
  assert.deepEqual(zh[0].words.map(w => w.w), ['你', '好，', '用AI']);
  assert.deepEqual(zh[0].words.map(w => w.t0), [1, 1, 1.5]);
  const list = subs([{ start: 1.4, end: 2, text: ' later ' }, { start: 0.2, end: 1.2, words: [{ word: ' Hi', start: 0.2, end: 0.5 }, { word: ' you', start: 0.6, end: 1.1 }] }]);
  assert.deepEqual(list, [{ t0: 0.2, t1: 1.2, text: 'Hi you', words: [{ w: 'Hi', t0: 0.2, t1: 0.5 }, { w: 'you', t0: 0.6, t1: 1.1 }] }, { t0: 1.4, t1: 2, text: 'later', words: null }]);
  assert.deepEqual(subs(''), []);
});

test('a film cut to its captions: acts end as their lines do, the captions are set and published, the band is kept clear', { skip: noChrome }, async () => {
  const { browser, page, film } = await open(`${fixture}?case=plain`);
  try {
    assert.deepEqual(film.acts.map(a => [a.t0, a.t1]), [[0, 2.9], [3.9, 5.9]]);       // through 1, a handoff of 1 s, through 3
    assert.equal(film.duration, 6.4);
    assert.equal(film.captions.length, 3);
    // each line covers its own bars while it is up: one short line covers less than one long one
    const zones = film.covered.filter(z => z.name === 'captions');
    assert.deepEqual(zones.map(z => z.when), [[[0.3, 2.9]], [[3.4, 5.2]], [[5.4, 5.9]]]);
    for (const z of zones) assert.ok(z.box[1] > 0.75 * film.height && z.box[3] < film.height, `along the bottom: ${z.box}`);
    assert.ok(zones[1].box[2] - zones[1].box[0] < zones[0].box[2] - zones[0].box[0], 'the short line covers less');
    assert.ok(zones[2].box[2] - zones[2].box[0] > zones[0].box[2] - zones[0].box[0], 'and a longer one more');
    assert.equal(await page.eval(`!!document.querySelector('.tl-captions')`), true);
    // a line too wide for the band is broken into two rows, and covers two rows' height
    const [wide, narrow] = await page.eval(`(() => {
      const line = '00:00.0 --> 00:02.0\\nA line that a narrow band has to break in two';
      const zone = width => TL.film({ width: throughline.width, height: throughline.height, captions: { track: line, width }, acts: [{ use: 'card', dur: 3 }] })
        .covered.find(z => z.name === 'captions').box;
      return [zone(0.8), zone(0.4)];
    })()`);
    assert.ok(narrow[3] - narrow[1] > 1.6 * (wide[3] - wide[1]), `two rows: ${narrow} against ${wide}`);
    assert.ok(narrow[2] - narrow[0] < wide[2] - wide[0]);
    // the band switches on purpose while a line is up, and only then
    assert.equal((await page.eval('throughline.steps(1)')).length, 1);
    assert.equal((await page.eval('throughline.steps(3.2)')).length, 0);
    // the act that ends through a caption that ends before it starts is refused, and so is a dub of another length
    const refused = await page.eval(`[
      (() => { try { TL.film({ captions: '00:00.0 --> 00:01.0\\nOne', acts: [{ use: 'card', dur: 2 }, { use: 'card', through: 1 }] }); } catch (e) { return e.message; } })(),
      (() => { try { TL.film({ captions: '00:00.0 --> 00:01.0\\nOne', dub: [], acts: [{ use: 'card' }] }); } catch (e) { return e.message; } })(),
    ]`);
    assert.match(refused[0], /starts at 3\.00 s, after caption 1 has ended/);
    assert.match(refused[1], /the dub has 0 lines and the film's captions 1/);
    assert.deepEqual(page.errors, []);
  } finally { await browser.close(); }
});

test('a dub: the dub\'s lines are shown, and the film is warped so that each of its lines falls where the dub says it', { skip: noChrome }, async () => {
  const plain = await open(`${fixture}?case=plain`), dub = await open(`${fixture}?case=dub`);
  try {
    assert.equal(dub.film.duration, 9.3);                          // the dub's last line ends at 8.8; then the film's own 0.5 s
    assert.deepEqual(dub.film.acts.map(a => a.t1), [3.5, 8.8]);   // each act still ends with its line, now the dub's
    assert.equal(dub.film.captions[1].text, '没有剪切。');
    // the same picture: the dub at the moments its lines start and end, the film at the moments its own do
    const pairs = [[0.5, 0.3], [3.5, 2.9], [4, 3.4], [5.25, 4.3], [6.5, 5.2], [8.8, 5.9], [9.3, 6.4]];
    for (const [d, f] of pairs) {
      const [a, b] = await Promise.all([dub.page.eval(`throughline.probe(${d})`), plain.page.eval(`throughline.probe(${f})`)]);
      assert.equal(a.t, d);
      a.thread.forEach((v, i) => assert.ok(about(v, b.thread[i]), `at ${d} s of the dub the thread is at ${a.thread} and at ${f} s of the film at ${b.thread}`));
    }
    // the cues move with it: the thread leaves the first act as the dub's first line ends
    assert.equal((await dub.page.eval('throughline.cues()')).find(c => c.kind === 'leave').t, 3.5);
    assert.ok((await dub.page.eval('throughline.travel(4.6, 4.7)')) > 0);
    assert.deepEqual(dub.page.errors, []);
  } finally { await plain.browser.close(); await dub.browser.close(); }
});

test('a warp by hand: the first two seconds of the film take four, and the captions go with the picture', { skip: noChrome }, async () => {
  const { browser, page, film } = await open(`${fixture}?case=warp`);
  try {
    assert.equal(film.duration, 8.4);
    assert.equal(film.captions[0].t0, 0.6);                        // said at 0.3 s of the film, which is now shown at 0.6 s
    assert.equal(film.captions[0].t1, 4.9);                        // 2.9 s of the film: 4 s for the first 2, then 0.9 at speed
    assert.deepEqual(await page.eval('throughline.warp'), [[0, 0], [4, 2], [8.4, 6.4]]);
    const a = await page.eval('throughline.probe(2).thread'), b = await page.eval('throughline.probe(1).thread');
    assert.ok(a[0] < b[0] + 300, 'two seconds into the warped film is where one second of the film was');
    assert.deepEqual(page.errors, []);
  } finally { await browser.close(); }
});

test('read: captions are a class of their own; a line too long for its time is brief; text under the captions is covered', { skip: noChrome }, async () => {
  const plain = await read(`${fixture}?case=plain`);
  const caps = plain.lines.filter(l => l.class === 'caption');
  assert.deepEqual(caps.map(l => [l.act, l.text, l.flags]), [
    ['captions', 'A thread runs through the whole film.', []],
    ['captions', 'Nothing is cut.', []],
    ['captions', 'Every frame is a function of time, and so is every caption.', ['brief']],
  ]);
  const low = plain.lines.find(l => l.text === 'Low on the frame'), high = plain.lines.find(l => l.text === 'Cut to what is said');
  assert.deepEqual([low.flags, low.under], [['covered'], ['captions']]);
  assert.deepEqual(high.flags, []);
  // left to the platform: nothing is set, and the band is still kept clear
  const hidden = await read(`${fixture}?case=hidden`);
  assert.equal(hidden.lines.filter(l => l.class === 'caption').length, 0);
  assert.deepEqual(hidden.lines.find(l => l.text === 'Low on the frame').flags, ['covered']);
  const band = hidden.covered.filter(z => z.name === 'captions');
  assert.equal(band.length, 1, 'left to the platform, the captions keep one band, as wide as they may be');
  assert.deepEqual(band[0].when, [[0.3, 2.9], [3.4, 5.2], [5.4, 5.9]]);
  // what the command line adds: the top three tenths of the frame, where a platform might put its buttons
  const top = await read(`${fixture}?case=hidden`, { cover: [[0, 0, 1, 0.3]] });
  assert.deepEqual(top.lines.find(l => l.text === 'Cut to what is said').under, ['cover 1']);
});

// read — can the words be read? First the arithmetic on its own, then small films in a real browser.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { findChrome } from '../tools/cdp.mjs';
import { RULES, contrast, parseColor, needs, grows, mergeGlyphs, distinct, follow, settle, judge, edge, ground, read, table } from '../tools/read.mjs';

let chrome = true;
try { findChrome(); } catch { chrome = false; }
const noChrome = !chrome && 'no Chrome on this machine';
const fixture = fileURLToPath(new URL('./fixtures/read.html', import.meta.url));
const tool = fileURLToPath(new URL('../tools/read.mjs', import.meta.url));
const about = (a, b, by = 1e-9) => Math.abs(a - b) <= by;

// ── contrast

test('contrast is the WCAG ratio: 21 for black on white, 4.54 for #767676 on white, next to nothing for #777 on #808080', () => {
  assert.ok(about(contrast([0, 0, 0], [255, 255, 255]), 21));
  assert.equal(contrast([255, 255, 255], [0, 0, 0]), contrast([0, 0, 0], [255, 255, 255]));      // either way round
  assert.equal(contrast([90, 120, 30], [90, 120, 30]), 1);
  assert.ok(about(contrast(parseColor('#767676'), [255, 255, 255]), 4.54, 0.01));                // the grey every accessibility guide quotes
  const faint = contrast(parseColor('#777'), parseColor('#808080'));
  assert.ok(about(faint, 1.13, 0.01) && faint < RULES.contrast);
});

test('colours are read the way a canvas and a computed style write them; anything else is not a plain colour', () => {
  assert.deepEqual(parseColor('#777'), [119, 119, 119, 1]);
  assert.deepEqual(parseColor('#15171c'), [21, 23, 28, 1]);
  assert.deepEqual(parseColor('#ff000080').map(v => +v.toFixed(2)), [255, 0, 0, 0.5]);
  assert.deepEqual(parseColor('rgb(21, 23, 28)'), [21, 23, 28, 1]);
  assert.deepEqual(parseColor('rgba(21, 23, 28, 0.42)'), [21, 23, 28, 0.42]);
  assert.deepEqual(parseColor('rgb(21 23 28 / 50%)'), [21, 23, 28, 0.5]);
  for (const odd of [null, undefined, {}, 'color(display-p3 1 0 0)', 'oklch(0.7 0.1 30)', '#12345', 'rgb(1, 2)']) assert.equal(parseColor(odd), null);
});

test('the ground behind a box is the median of a ring around it, and there is none when the box is out of the picture', () => {
  const img = { width: 40, height: 20, data: new Uint8Array(40 * 20 * 3) };
  for (let y = 0; y < 20; y++) for (let x = 0; x < 40; x++) {
    const ink = x >= 10 && x < 30 && y >= 6 && y < 14, speck = x === 8 && y === 5;         // white text box on a dark ground, one stray light pixel in the ring
    img.data.set(ink || speck ? [255, 255, 255] : [10, 20, 30], (y * 40 + x) * 3);
  }
  assert.deepEqual(ground(img, [10, 6, 30, 14], 3), [10, 20, 30]);
  assert.deepEqual(ground(img, [-5, 6, 12, 14], 3), [10, 20, 30]);        // hanging over the edge: what is left of the ring
  assert.equal(ground(img, [60, 40, 90, 60], 3), null);
});

// ── time

test('a line needs 0.4 s and 0.06 s a character, 0.17 s for a Chinese, Japanese or Korean one; spaces are free', () => {
  assert.ok(about(needs('Hello'), 0.4 + 5 * 0.06));
  assert.ok(about(needs('一条线'), 0.4 + 3 * 0.17));
  assert.ok(about(needs('AI 时代'), 0.4 + 2 * 0.06 + 2 * 0.17));
  assert.ok(about(needs('かな'), 0.4 + 2 * 0.17) && about(needs('カナ'), 0.4 + 2 * 0.17) && about(needs('한글'), 0.4 + 2 * 0.17));
  assert.ok(about(needs('线，'), 0.4 + 0.17 + 0.06));                    // punctuation is a plain character, whatever its width
  assert.equal(needs('Read me'), needs('Readme'));
  assert.equal(needs(''), 0.4);
});

test('typing is growth: the old text is the start of the new one, spaces aside', () => {
  assert.ok(grows('Typ', 'Type'));
  assert.ok(grows('Typed', 'Typed out') && grows('Typed ', 'Typed o') && grows('Typed o', 'Typedout'));
  assert.ok(grows('same', 'same'));
  assert.ok(!grows('Type', 'Typo') && !grows('12', '13') && !grows('Typed', 'Type'));
});

// ── glyphs into lines

// a fillText call as the page reports it: a font box in its own space, and the matrix that takes it to the screen
const FONT = '700 72px sans-serif';
const glyph = (text, x, w, o = {}) => ({
  act: 0, sheet: 0, kind: 'fill', text, font: o.font || FONT, px: o.px || 72, color: 'color' in o ? o.color : '#f2f2f2', alpha: o.alpha ?? 1,
  m: o.m || [1, 0, 0, 1, 0, 0], x0: x, x1: x + w, y0: (o.y ?? 300) - 66, y1: (o.y ?? 300) + 18,
});
const spell = (word, x = 100, w = 40, o = {}) => [...word].map((ch, i) => glyph(ch, x + i * w, w, o));

test('letters drawn one call each, side by side, are one line', () => {
  const lines = mergeGlyphs(spell('Word'));
  assert.equal(lines.length, 1);
  assert.equal(lines[0].text, 'Word');
  assert.equal(lines[0].pieces, 4);
  assert.deepEqual(lines[0].box, [100, 234, 260, 318]);
  assert.equal(lines[0].em, 72);
  assert.deepEqual(lines[0].rgb, [242, 242, 242]);
  // in whatever order they were drawn
  assert.equal(mergeGlyphs(spell('Word').reverse())[0].text, 'Word');
});

test('a gap the width of a space is a space, a wide gap is another line, and so is another colour or font', () => {
  assert.deepEqual(mergeGlyphs([...spell('Read', 100), ...spell('me', 100 + 4 * 40 + 20)]).map(l => l.text), ['Read me']);
  assert.deepEqual(mergeGlyphs([...spell('Read', 100), ...spell('me', 100 + 4 * 40 + 120)]).map(l => l.text).sort(), ['Read', 'me']);
  assert.deepEqual(mergeGlyphs([...spell('Re', 100), ...spell('ad', 180, 40, { color: '#ff5b2e' })]).map(l => l.text).sort(), ['Re', 'ad']);
  assert.deepEqual(mergeGlyphs([...spell('Re', 100), ...spell('ad', 180, 40, { font: '400 72px serif' })]).map(l => l.text).sort(), ['Re', 'ad']);
  // two lines of a paragraph, one under the other, stay two
  assert.equal(mergeGlyphs([...spell('one', 100), ...spell('two', 100, 40, { y: 390 })]).length, 2);
});

test('a letter still rising into place, paler than the rest, belongs to its word — one that is far below does not', () => {
  const rising = mergeGlyphs([...spell('Wor'), glyph('d', 220, 40, { y: 322, alpha: 0.3 })]);
  assert.equal(rising.length, 1);
  assert.equal(rising[0].text, 'Word');
  assert.ok(about(rising[0].alpha, (3 + 0.3) / 4));
  assert.equal(mergeGlyphs([...spell('Wor'), glyph('d', 220, 40, { y: 380 })]).length, 2);
  // and one that can hardly be seen yet is not there at all
  assert.deepEqual(mergeGlyphs([...spell('Wor'), glyph('d', 220, 40, { alpha: 0.02 })]).map(l => l.text), ['Wor']);
  assert.deepEqual(mergeGlyphs([...spell('Wor'), glyph('d', 220, 40, { color: 'rgba(242, 242, 242, 0.02)' })]).map(l => l.text), ['Wor']);
});

test('glyphs are joined where they are on screen: under a turned and scaled matrix, and when each has its own translate', () => {
  const c = Math.cos(Math.PI / 6), s = Math.sin(Math.PI / 6), turned = mergeGlyphs(spell('Word', 100, 40, { m: [2 * c, 2 * s, -2 * s, 2 * c, 500, 80] }));
  assert.equal(turned.length, 1);
  assert.equal(turned[0].text, 'Word');
  assert.ok(about(turned[0].em, 144, 1e-6));
  assert.ok(turned[0].box[2] - turned[0].box[0] > 160 * 2 * c - 1);          // the upright box around the turned one
  const each = [...'Word'].map((ch, i) => glyph(ch, 0, 40, { m: [1, 0, 0, 1, 100 + i * 40, 0] }));
  assert.deepEqual(mergeGlyphs(each).map(l => l.text), ['Word']);
});

test('the same glyph drawn twice on one spot is not two letters, and the same words twice are one line', () => {
  const twice = mergeGlyphs([glyph('i', 100, 18), glyph('i', 100, 18)]);
  assert.deepEqual(twice.map(l => l.text), ['i', 'i']);
  assert.equal(distinct(twice).length, 1);
  assert.deepEqual(mergeGlyphs([...spell('Hello'), ...spell('Hello')]).map(l => l.text), ['Hello']);       // every letter twice, and still two l's
  const outlined = mergeGlyphs([...spell('Word'), ...spell('Word').map(g => ({ ...g, kind: 'stroke', color: '#000000', alpha: 0.6 }))]);
  assert.equal(outlined.length, 2);
  assert.deepEqual(distinct(outlined).map(l => [l.text, l.rgb[0]]), [['Word', 242]]);       // the stronger of the two is kept
});

test('a fill that is not a plain colour (a gradient comes back as an object, noted as null) still makes a line, without a colour', () => {
  const lines = mergeGlyphs(spell('Word', 100, 40, { color: null }));
  assert.deepEqual(lines.map(l => [l.text, l.rgb, l.alpha]), [['Word', null, 1]]);
});

// ── lines through time

const FILM = { fps: 30, width: 1280, height: 720, acts: [{ name: 'one', t0: 0, t1: 2 }, { name: 'two', t0: 3, t1: 5 }], handoffs: [{ from: 'one', to: 'two', t0: 2, t1: 3 }] };
const line = (text, o = {}) => ({ src: '2d', act: o.act ?? 0, face: '700 sans-serif', font: FONT, text, rgb: [242, 242, 242], alpha: o.alpha ?? 1, em: o.em ?? 72, box: o.box || [o.x ?? 100, 200, (o.x ?? 100) + 40 * text.length, 290] });
const watch = frames => settle(follow(frames), 30).map(l => judge(l, { ...FILM, handoffs: [] }));      // handoffs have a test of their own

test('a line typed letter by letter is one line: its text is the longest form, and it is read from when half of it is written', () => {
  const frames = [[], ...['T', 'Ty', 'Typ', 'Type', 'Typed'].map(s => [line(s)]), ...Array(24).fill([line('Typed')])];
  const lines = watch(frames);
  assert.equal(lines.length, 1);
  assert.equal(lines[0].text, 'Typed');
  assert.ok(!lines[0].ticker);
  assert.ok(about(lines[0].t, 1 / 30) && about(lines[0].onScreen, 29 / 30));
  assert.ok(lines[0].typed && about(lines[0].readable, 27 / 30));       // not the two frames in which less than half of it was there
  // a line that appears in two pieces was not typed: it counts from when it is whole
  const two = watch([[], [line('Half')], [line('Half')], ...Array(24).fill([line('Half and half')])]);
  assert.ok(!two[0].typed && about(two[0].readable, 24 / 30));
  assert.deepEqual(lines[0].flags, []);
});

test('a number that changes every frame is a ticker: one line, never brief — even when the number beside it pushes it along', () => {
  const lines = watch(Array.from({ length: 30 }, (_, i) => [line(String(1000 + i * 37), { x: 100 + (i % 3) * 30 })]));
  assert.equal(lines.length, 1);
  assert.ok(lines[0].ticker);
  assert.equal(lines[0].forms, 30);
  assert.equal(lines[0].text, String(1000 + 29 * 37));
  assert.deepEqual(lines[0].flags, []);
});

test('text replaced once, or slowly, is not a ticker: a placeholder and what is typed over it, a countdown', () => {
  const typed = watch([...Array(10).fill([line('Say something')]), ...['H', 'He', 'Hel', 'Hell', 'Hello'].map(s => [line(s)]), ...Array(30).fill([line('Hello')])]);
  assert.deepEqual(typed.map(l => [l.text, l.ticker]), [['Say something', false], ['Hello', false]]);
  assert.deepEqual(typed.map(l => l.flags), [['brief'], []]);                                // ten frames are not enough for the placeholder
  const count = watch(['3', '2', '1'].flatMap(s => Array(30).fill([line(s)])));
  assert.deepEqual(count.map(l => [l.text, l.readable, l.flags.length]), [['3', 1, 0], ['2', 1, 0], ['1', 1, 0]]);
});

test('a line stays itself while it moves, two lines that say the same stay two, and a line that leaves and returns is seen twice', () => {
  const flying = watch(Array.from({ length: 30 }, (_, i) => [line('Fly', { x: 100 + i * 150 })]));
  assert.equal(flying.length, 1);
  const pair = watch(Array.from({ length: 30 }, () => [line('100', { box: [100, 200, 220, 290] }), line('100', { box: [100, 400, 220, 490] })]));
  assert.deepEqual(pair.map(l => l.onScreen), [1, 1]);
  const back = watch([...Array(15).fill([line('Blink')]), [], ...Array(15).fill([line('Blink')])]);
  assert.deepEqual(back.map(l => l.onScreen), [0.5, 0.5]);
});

// ── judging

const held = (text, from, to, o = {}) => ({ src: '2d', act: o.act ?? 0, font: FONT, ticker: !!o.ticker, forms: 1, at: Array.from({ length: to - from }, (_, i) => ({ f: from + i, text, box: o.box || [100, 200, 500, 290], alpha: o.alpha ? o.alpha(from + i) : 1, em: o.em ?? 72, rgb: [242, 242, 242] })) });

test('size decides who is judged: 3 % of the frame height is a headline, 2 % is body, less is fine print and never flagged', () => {
  assert.equal(judge(held('Big', 0, 30, { em: 21.6 }), FILM).class, 'headline');
  assert.equal(judge(held('Mid', 0, 30, { em: 21.5 }), FILM).class, 'body');
  assert.equal(judge(held('Mid', 0, 30, { em: 14.4 }), FILM).class, 'body');
  const fine = judge(held('axis', 0, 1, { em: 14.3, box: [1270, 200, 1300, 215] }), FILM);
  assert.equal(fine.class, 'fine');
  assert.deepEqual(fine.flags, []);                             // one frame, half out of the frame — and still not judged
});

test('brief: on screen for less time than it takes to read; a ticker is not asked', () => {
  const blink = judge(held('Blink', 30, 36), FILM);
  assert.ok(about(blink.readable, 0.2) && about(blink.needs, 0.7) && about(blink.t, 1));
  assert.deepEqual(blink.flags, ['brief']);
  assert.deepEqual(judge(held('Blink', 30, 51), FILM).flags, []);                 // 0.7 s is just enough
  assert.deepEqual(judge(held('Blink', 30, 50), FILM).flags, ['brief']);
  assert.deepEqual(judge(held('4821', 30, 36, { ticker: true }), FILM).flags, []);
});

test('moving: a line must be held still for as long as it takes to read; a line typed from where it starts is still while it grows, a centred one is not', () => {
  const drift = watch(Array.from({ length: 30 }, (_, i) => [line('Blink', { x: 100 + 0.2 * i })]));              // a fifth of a pixel a frame, all along
  assert.ok(about(drift[0].readable, 1) && about(drift[0].held, 1 / 30));
  assert.deepEqual(drift[0].flags, ['moving']);
  const settles = watch(Array.from({ length: 32 }, (_, i) => [line('Blink', { x: 100 + 5 * Math.min(i, 10) })]));  // slides in, then 21 frames at rest: 0.7 s
  assert.ok(about(settles[0].held, 22 / 30));
  assert.deepEqual(settles[0].flags, []);
  // typed, then held for 18 frames: from the left edge the written letters never move; centred, they shift with each new one
  const typed = (box, tail) => watch([[], ...['T', 'Ty', 'Typ', 'Type', 'Typed'].map(s => [line(s, { box: box(s) })]), ...Array(tail).fill([line('Typed', { box: box('Typed') })])]);
  const left = typed(s => [100, 200, 100 + 40 * s.length, 290], 18), centred = typed(s => [640 - 20 * s.length, 200, 640 + 20 * s.length, 290], 18);
  assert.ok(about(left[0].readable, 0.7) && about(left[0].held, 0.7));
  assert.deepEqual(left[0].flags, []);
  assert.ok(about(centred[0].held, 19 / 30));
  assert.deepEqual(centred[0].flags, ['moving']);
  // a ticker is not asked, and a line too brief to read is brief, not moving as well
  assert.deepEqual(watch(Array.from({ length: 30 }, (_, i) => [line(String(1000 + i * 37), { x: 100 + i })]))[0].flags, []);
  assert.deepEqual(watch(Array.from({ length: 6 }, (_, i) => [line('Blink', { x: 100 + i })]))[0].flags, ['brief']);
});

test('in a handoff the arriving act counts from the middle on, the leaving act up to the middle', () => {
  const leaving = judge(held('Goodbye', 0, 90, { act: 0 }), FILM), arriving = judge(held('Hello', 60, 150, { act: 1 }), FILM);
  assert.ok(about(leaving.onScreen, 3) && about(leaving.readable, 2.5 + 1 / 30));      // frames 0 … 75: the one on the middle counts for both
  assert.ok(about(arriving.onScreen, 3) && about(arriving.readable, 2.5));             // frames 75 … 149
  assert.equal(leaving.act, 'one');
  assert.equal(arriving.act, 'two');
  // a line there for the whole handoff and nothing else: half a second each, too little for either
  assert.deepEqual(judge(held('Goodbye', 60, 90, { act: 0 }), FILM).flags, ['brief']);
  assert.deepEqual(judge(held('Hello', 60, 90, { act: 1 }), FILM).flags, ['brief']);
  // a line whose act is not known is placed by the clock and nothing is withheld
  assert.ok(about(judge({ ...held('Hello', 60, 150), act: null }, FILM).readable, 3));
});

test('readable means at half its own strength or more: a fade-in does not count, a caption in pale ink does', () => {
  const fading = judge(held('Fade in', 0, 60, { alpha: f => Math.min(1, f / 30) }), FILM);
  assert.ok(about(fading.readable, 45 / 30));                   // from the frame it reaches 0.5
  assert.equal(fading.opacity, 1);
  const pale = judge(held('Caption', 0, 60, { alpha: () => 0.42 }), FILM);
  assert.ok(about(pale.readable, 2) && pale.opacity === 0.42);
});

test('cut off: partly out of the frame for 0.3 s outside handoffs — not when it is all the way out, and not during a handoff', () => {
  const over = [900, 200, 1320, 290], out = [1300, 200, 1700, 290];          // 40 px of 420 beyond the right edge; and all of it
  assert.ok(edge(over, 1280, 720).off > RULES.edge && !edge(over, 1280, 720).gone);
  assert.ok(edge([100, 200, 500, 290], 1280, 720).off === 0 && edge(out, 1280, 720).gone);
  assert.ok(edge([100, 690, 500, 730], 1280, 720).off === 0.25);            // its height counts as its width does
  const cut = judge(held('Over the edge', 0, 9, { box: over }), FILM);
  assert.ok(about(cut.cut, 0.3) && cut.readable === 0);
  assert.deepEqual(cut.flags, ['brief', 'cut off']);                      // what is cut off cannot be read either
  assert.ok(!judge(held('Over the edge', 0, 8, { box: over }), FILM).flags.includes('cut off'));
  assert.ok(!judge(held('Gone', 0, 30, { box: out }), FILM).flags.includes('cut off'));
  assert.ok(!judge(held('Passing', 61, 90, { box: over }), FILM).flags.includes('cut off'));
});

test('the table: a row for every headline and body line, the fine print counted, and what could not be judged said', () => {
  const row = o => ({ t: 0, act: 'words', class: 'headline', px: 77.76, readable: 2, held: 2, needs: 0.7, contrast: 16.2, flags: [], text: 'Read me', ticker: false, forms: 1, ...o });
  const out = table({ duration: 3, height: 720, finePrint: 2, unseen: ['field'], lines: [
    row({ readable: 0.2, held: 0.2, contrast: null, flags: ['brief'], text: 'A line of text that is a good deal longer than forty characters' }),
    row({ t: 1.5, class: 'body', px: 19.44, contrast: 2.51, flags: ['faint', 'cut off'], ticker: true, forms: 60, text: '1234' }),
    row({ class: 'fine', text: 'axis' }), row({ class: 'fine', text: 'label' }),
  ] }).split('\n');
  assert.equal(out.length, 6);
  assert.match(out[0], /^ +s +act +class +px +readable +held +needs +contrast +flags +text$/);
  assert.match(out[1], /^ +0\.00 +words +headline +78 +0\.20 +0\.20 +0\.70 +\? +brief +A line of text that is a good deal long…$/);          // forty characters, the last of them the mark
  assert.match(out[2], /^ +1\.50 +words +body +19 +2\.00 +2\.00 +– +2\.5 +faint, cut off +1234 +\(ticker, 60 values\)$/);
  assert.equal(out[3], '');
  assert.equal(out[4], '2 fine-print lines (under 14 px on screen; counted, not judged)');
  assert.equal(out[5], '2 lines to read in 3.0 s: 2 flagged (1 brief, 1 cut off, 1 faint) · contrast unknown for 1 · text inside WebGL acts (field) is not seen');
  // nothing to judge: no empty table
  assert.deepEqual(table({ duration: 2, height: 1080, finePrint: 0, unseen: [], lines: [] }).split('\n'), ['0 fine-print lines (under 22 px on screen; counted, not judged)', 'No headline or body text in 2.0 s']);
});

// ── whole films, in a real browser

const see = name => read(fixture, { query: { case: name } });
const judged = report => report.lines.filter(l => l.class !== 'fine');

test('in a real film: a 2-D headline held for two seconds and an HTML paragraph can both be read; small print is counted, not judged', { skip: noChrome }, async () => {
  const report = await see('ok'), [head, para] = judged(report);
  assert.deepEqual(report.errors, []);
  assert.equal(judged(report).length, 2);
  assert.deepEqual([head.text, head.act, head.src, head.class], ['Read me', 'words', '2d', 'headline']);
  assert.deepEqual([para.text, para.act, para.src, para.class], ['Words stay long enough to be read.', 'page', 'dom', 'body']);
  assert.ok(about(head.px, 72 * 1.08, 0.5) && about(para.px, 18 * 1.08, 0.2), `sizes on screen: ${head.px}, ${para.px}`);
  // the headline counts until the middle of the handoff (2.3 s), the paragraph from there to the end
  assert.ok(about(head.readable, 2.3, 0.04) && about(para.readable, 3.3, 0.04), `readable: ${head.readable}, ${para.readable}`);
  assert.ok(head.contrast > 10 && para.contrast > 10);
  assert.deepEqual([head.ground, para.ground, head.color, para.color], ['#14161c', '#f3efe6', '#f2f2f2', '#15171c']);
  assert.deepEqual([head.flags, para.flags], [[], []]);
  assert.equal(report.flagged, 0);
  assert.equal(report.finePrint, 1);
  const fine = report.lines.find(l => l.class === 'fine');
  assert.deepEqual([fine.text, fine.flags, fine.contrast], ['fig. 1', [], null]);
  assert.match(table(report), /2 lines to read in 5\.6 s: all of them can be read/);
});

test('in a real film: a headline shown for 0.2 s is brief', { skip: noChrome }, async () => {
  const [l, ...rest] = judged(await see('brief'));
  assert.equal(rest.length, 0);
  assert.equal(l.text, 'Blink');
  assert.ok(about(l.t, 1) && about(l.readable, 0.2) && about(l.needs, 0.7));
  assert.deepEqual(l.flags, ['brief']);
});

test('in a real film: a headline that runs out of the frame is cut off', { skip: noChrome }, async () => {
  const [l, ...rest] = judged(await see('cutoff'));
  assert.equal(rest.length, 0);
  assert.equal(l.text, 'Cut off here');
  assert.ok(l.flags.includes('cut off'));
  assert.ok(about(l.cut, 3) && l.box[2] > 1280 && l.box[0] < 1280);
  assert.ok(l.contrast > 10);                                // the part of its ground that is in the picture is still found
});

test('in a real film: #777 on #808080 is faint, and nothing else is wrong with it', { skip: noChrome }, async () => {
  const [l, ...rest] = judged(await see('faint'));
  assert.equal(rest.length, 0);
  assert.deepEqual([l.text, l.color, l.ground], ['Hard to see', '#777777', '#808080']);
  assert.ok(about(l.contrast, 1.13, 0.02));
  assert.deepEqual(l.flags, ['faint']);
});

test('in a real film: a line typed letter by letter is one line and is not brief', { skip: noChrome }, async () => {
  const [l, ...rest] = judged(await see('typing'));
  assert.equal(rest.length, 0);
  assert.equal(l.text, 'Typed out');
  assert.ok(!l.ticker && about(l.t, 0.3, 0.04));
  assert.ok(l.typed && about(l.readable, 2.4, 0.04), `readable ${l.readable}`);        // half of it is written at 0.6 s (whole at 1.1 s); the film ends at 3
  assert.deepEqual(l.flags, []);
});

test('in a real film: a headline that drifts a third of a pixel a frame is never still, so it is moving', { skip: noChrome }, async () => {
  const [l, ...rest] = judged(await see('drift'));
  assert.equal(rest.length, 0);
  assert.equal(l.text, 'Drifting');
  assert.ok(l.readable > 2.9 && l.held < 0.1, `readable ${l.readable}, held ${l.held}`);
  assert.deepEqual(l.flags, ['moving']);
});

test('in a real film: a number that changes every frame is a ticker and is not called brief', { skip: noChrome }, async () => {
  const [l, ...rest] = judged(await see('ticker'));
  assert.equal(rest.length, 0);
  assert.ok(l.ticker && l.forms === 90);
  assert.ok(about(l.onScreen, 3));
  assert.deepEqual(l.flags, []);
  assert.match(l.text, /^\d{4}$/);
});

test('in a real film: a word set down letter by letter, each rising into place, is one line', { skip: noChrome }, async () => {
  const report = await see('glyphs'), [l, ...rest] = report.lines;
  assert.equal(rest.length, 0, `lines: ${report.lines.map(x => x.text).join(' | ')}`);
  assert.equal(l.text, 'Glyphs');
  assert.equal(l.class, 'headline');
  assert.ok(l.readable > 2.4 && l.readable < 2.75, `readable ${l.readable}`);      // from the third letter (0.36 s) at half strength, to the end at 3
  assert.deepEqual(l.flags, []);
});

// ── the command

test('the command: no film is a usage error', () => {
  const run = spawnSync(process.execPath, [tool], { encoding: 'utf8' });
  assert.equal(run.status, 2);
  assert.match(run.stderr, /usage: node tools\/read\.mjs <film\.html>/);
});

test('the command: a table, a JSON report with the fine print in it, and exit 1 only with --strict and a flag', { skip: noChrome }, () => {
  const dir = mkdtempSync(join(tmpdir(), 'throughline-read-'));
  try {
    const ok = spawnSync(process.execPath, [tool, fixture, '--strict', '--json', join(dir, 'ok.json')], { encoding: 'utf8' });
    assert.equal(ok.status, 0, ok.stderr);
    assert.match(ok.stdout, /^ +s +act +class +px +readable +held +needs +contrast +flags +text\n/);
    assert.match(ok.stdout, /words +headline +78 +2\.\d\d +2\.\d\d +0\.76 +16\.\d +Read me\n/);
    assert.match(ok.stdout, /\n1 fine-print line \(under 14 px on screen; counted, not judged\)\n2 lines to read in 5\.6 s: all of them can be read\n/);
    const report = JSON.parse(readFileSync(join(dir, 'ok.json'), 'utf8'));
    assert.deepEqual(report.lines.map(l => l.class).sort(), ['body', 'fine', 'headline']);
    const brief = spawnSync(process.execPath, [tool, `${fixture}?case=brief`, '--strict'], { encoding: 'utf8' });
    assert.equal(brief.status, 1, brief.stderr);
    assert.match(brief.stdout, /brief +Blink\n/);
    assert.match(brief.stdout, /1 line to read in 3\.0 s: 1 flagged \(1 brief\)/);
    assert.equal(spawnSync(process.execPath, [tool, `${fixture}?case=brief`], { encoding: 'utf8' }).status, 0);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

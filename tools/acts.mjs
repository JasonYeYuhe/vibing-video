#!/usr/bin/env node
// acts — what is on the shelf.
//
//   node tools/acts.mjs                     every act on the shelf (this package's acts/): what it is, what it takes, stills
//   node tools/acts.mjs acts/globe.js       only these files (or folders)
//   options: --json (the catalogue on stdout, no pictures)  --out out/acts.png  --no-sheet  --shrink 0.25
//
// Everything it prints is what the acts say about themselves (about, props, cues, steps), read from the acts as a
// browser loads them — so it cannot go stale. For every file it also writes a page that plays the act alone
// (out/acts/<file>.html). That page is a film like any other: add ?play to watch it, or hand it to stills, check
// or render to try an act before it is in a film.

import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { args, open, fmt } from './shared.mjs';
import { decode, encode } from './png.mjs';

const a = args();
// with no files named, the shelf that comes with the tools — wherever they were installed, whatever the folder now
const given = a._.length ? a._ : [resolve(dirname(fileURLToPath(import.meta.url)), '../acts')];
const files = given.flatMap(p => statSync(p).isDirectory() ? readdirSync(p).filter(f => f.endsWith('.js')).sort().map(f => join(p, f)) : [p]);
if (!files.length) { console.error(`no act files in ${given.join(', ')}`); process.exit(2); }

const out = resolve(a.out || 'out/acts.png'), pages = join(dirname(out), 'acts');
const lib = resolve(dirname(fileURLToPath(import.meta.url)), '../lib/throughline.js');
const rel = to => { const r = relative(pages, to).split(sep).join('/'); return r.startsWith('.') ? r : './' + r; };
const KIND = { '2d': '2-D canvas', dom: 'HTML', gl: 'WebGL' };

/** A page that shows one act alone: the act named by ?act=, or the last one its file registers. */
function pageFor(file) {
  const src = rel(resolve(file)), module = /^\s*(import|export)\s/m.test(readFileSync(file, 'utf8'));
  const mount = `TL.mount(TL.film({ width: 1920, height: 1080, fps: 30, thread: { color: '#ff5b2e' }, acts: [{ use: new URLSearchParams(location.search).get('act') || TL.acts().at(-1).name }] }), document.getElementById('stage'));`;
  return `<!doctype html>
<meta charset="utf-8">
<title>Vibing Video · ${basename(file)}</title>
<style>html, body { margin: 0; background: #000; overflow: hidden; }</style>
<div id="stage"></div>
<script src="${rel(lib)}"></script>
${module ? `<script type="module">\n  import '${src}';\n  ${mount}\n</script>` : `<script src="${src}"></script>\n<script>\n  ${mount}\n</script>`}
`;
}

/** The card that heads an act's row of the sheet, drawn by the browser so that it can set any script. */
const card = (act, cues) => `(() => {
  const d = document.createElement('div'), add = (text, css) => { const p = document.createElement('div'); p.textContent = text; p.style.cssText = css; d.appendChild(p); };
  d.id = 'tl-card';
  d.style.cssText = 'position:fixed;inset:0;z-index:2147483647;box-sizing:border-box;padding:84px 96px;background:#111318;color:#f3efe6;font:400 60px/1.3 system-ui,-apple-system,"PingFang SC","Hiragino Sans",sans-serif;overflow:hidden';
  add(${JSON.stringify(act.name)}, 'font:600 168px/1.05 system-ui,-apple-system,sans-serif;letter-spacing:-3px');
  add(${JSON.stringify(`${KIND[act.kind] || act.kind} · ${act.box.join(' × ')} · ${fmt(act.dur, 1)} s`)}, 'margin:26px 0 44px;font:500 54px ui-monospace,"SF Mono",Menlo,monospace;color:#ff5b2e');
  add(${JSON.stringify(act.about || '(says nothing about itself)')}, 'color:rgba(243,239,230,.86)');
  add(${JSON.stringify([Object.keys(act.props).length ? 'props: ' + Object.keys(act.props).join(', ') : '', cues ? 'cues: ' + cues : ''].filter(Boolean).join('\n'))}, 'margin-top:44px;white-space:pre-wrap;font:400 46px/1.4 ui-monospace,"SF Mono",Menlo,monospace;color:rgba(243,239,230,.5)');
  document.body.appendChild(d);
})()`;

const show = v => { const s = JSON.stringify(v); return s.length > 44 ? s.slice(0, 41) + '…' : s; };
const tally = cues => { const n = new Map(); for (const c of cues) n.set(c.kind, (n.get(c.kind) || 0) + 1); return [...n].map(([k, v]) => (v > 1 ? `${k} × ${v}` : k)).join(', '); };

mkdirSync(pages, { recursive: true });
const shrink = Number(a.shrink || 0.25), sheet = !a.json && !a['no-sheet'], AT = [0.04, 0.3, 0.55, 0.8, 1];
const list = [], rows = [];

for (const file of files) {
  const page_ = join(pages, basename(file, '.js') + '.html');
  writeFileSync(page_, pageFor(file));
  let names = null;
  for (let i = 0; !names || i < names.length; i++) {
    const { browser, page } = await open(page_, { query: names ? { act: names[i] } : {}, tmp: a.tmp });
    try {
      const all = await page.eval('TL.acts()');
      names ||= all.map(d => d.name).reverse();              // the page shows the last one first, so start there
      const act = all.find(d => d.name === names[i]), dur = await page.eval('throughline.duration');
      const cues = (await page.eval('throughline.cues()')).map(c => ({ u: c.t, kind: c.kind, strength: c.strength }));
      list.push({ ...act, dur, cues, file: relative('.', file), page: relative('.', page_) + (names.length > 1 ? `?act=${act.name}` : '') });
      if (sheet) {
        const row = [];
        await page.eval(card(act, tally(cues)));
        row.push(decode(await page.shot({ shrink })));
        await page.eval(`document.getElementById('tl-card').remove()`);
        for (const k of AT) { await page.eval(`throughline.seek(${dur * k})`); row.push(decode(await page.shot({ shrink }))); }
        rows.push(row);
      }
    } finally { await browser.close(); }
  }
}

if (a.json) { console.log(JSON.stringify(list, null, 2)); process.exit(0); }

for (const act of list) {
  console.log(`\n${act.name}  ·  ${KIND[act.kind] || act.kind}  ·  ${act.box.join(' × ')}  ·  ${fmt(act.dur, 1)} s      ${act.file}`);
  console.log(`  ${act.about || '(says nothing about itself: give it an "about")'}`);
  const keys = Object.keys(act.props), wide = Math.max(0, ...keys.map(k => k.length)), vals = keys.map(k => show(act.props[k].default)), wv = Math.max(0, ...vals.map(v => v.length));
  keys.forEach((k, i) => console.log(`  ${i ? '     ' : 'props'}  ${k.padEnd(wide)}  ${vals[i].padEnd(wv)}  ${act.props[k].note || ''}`));
  if (!keys.length) console.log('  props  none');
  console.log(`  cues   ${act.cues.length ? tally(act.cues) : 'none'}${act.steps ? '      steps  says where it switches things at once' : ''}`);
  console.log(`  alone  ${act.page}`);
}

if (sheet) {
  const gap = 6, cols = rows[0].length, tw = rows[0][0].width, th = rows[0][0].height;
  const W = cols * tw + (cols + 1) * gap, H = rows.length * th + (rows.length + 1) * gap, img = new Uint8Array(W * H * 3).fill(24);
  rows.forEach((row, r) => row.forEach((tile, c) => {
    const ox = gap + c * (tw + gap), oy = gap + r * (th + gap);
    for (let y = 0; y < th; y++) img.set(tile.data.subarray(y * tw * 3, (y + 1) * tw * 3), ((oy + y) * W + ox) * 3);
  }));
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, encode(W, H, img));
  console.log(`\n${list.length} acts, each at ${AT.map(k => Math.round(k * 100) + '%').join(' · ')} of its time → ${out}`);
}

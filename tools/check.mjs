#!/usr/bin/env node
// check — is this film one take, or a slideshow?
//
//   node tools/check.mjs films/demo/film.html
//   node tools/check.mjs films/demo/film.html --control     the same film as a slideshow; the checker must reject it
//   options: --json report.json   --no-picture (skip the screenshot pass)   --shrink 0.25   --calm 1440
//            --no-steady (leave everything faster than --calm to the cut test, as before 0.5)
//
// Six questions, each answered by measuring:
//   model    does the film's own description of itself (thread, camera, the opening of each act) jump anywhere?
//   picture  do the rendered frames jump anywhere? (independent of what the film says about itself)
//   local    is any small part of the picture switched on or off at once, or does anything flicker?
//            (where the film travels more than --calm px a second the pictures are first held steady against the
//            camera, which the film reports exactly; an act that ticks digits over or sets letters down says where
//            with `steps`, and what changes there is counted, not judged)
//   thread   is the thread on screen and visible the whole time?
//   repeat   does seeking to the same instant twice, in a different order, give the same pixels?
//   pure     is the picture made from the time alone? (no clock, no random number, no timer, nothing the browser
//            animates by itself — watched from before the page's first line runs; see tools/pure.mjs)
// Rhythm is reported as numbers, not judged.
//
// Exit status 0 when every handoff is carried and nothing jumps, pops or flickers; 1 otherwise.
// With --control it is the other way round, and stricter: 0 only when every swap was found, by the model and in the picture.

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { args, open, fmt } from './shared.mjs';
import * as measure from './measure.mjs';
import { HOOK, pure } from './pure.mjs';

const a = args();
if (!a._[0]) { console.error('usage: node tools/check.mjs <film.html> [--control] [--json report.json] [--no-picture]'); process.exit(2); }

const control = !!a.control;
const { browser, page, film } = await open(a._[0], { query: { mode: control ? 'slides' : undefined }, tmp: a.tmp, before: HOOK });
const report = { film: a._[0], control, duration: film.duration, fps: film.fps, acts: film.acts, handoffs: [] };
let ok = true, caught = false;

try {
  const frames = Math.round(film.duration * film.fps), dt = 1 / film.fps;
  console.log(`\nVibing Video · check · ${a._[0]}${control ? '  (control: every handoff collapsed into a swap)' : ''}`);
  console.log(`  ${fmt(film.duration)} s · ${film.fps} fps · ${film.acts.length} acts · ${film.handoffs.length} handoffs\n`);

  // ── model: ask the film, between every pair of frames, how far things move — and look for jumps
  const model = await measure.model(page, film);

  // ── picture: screenshot every frame small, and halve the interval wherever much of the frame changes;
  //    local: follow every patch that changes while the film is calm, to see whether it moved or was switched
  let seen = { cuts: [], pops: [], steps: 0, biggest: 0, suspects: 0, examined: 0, steadied: 0, skipped: 0, taken: { small: 0, full: 0, seconds: 0 } };
  if (!a['no-picture']) {
    seen = await measure.pictures(page, film, {
      moved: model.moved, shrink: Number(a.shrink || 0.25), calm: Number(a.calm || 1440), steady: !a['no-steady'],
      progress: (i, n) => { if (process.stdout.isTTY && i % 30 === 0) process.stdout.write(`\r  looking at frames ${i}/${n}`); },
    });
    if (process.stdout.isTTY) process.stdout.write('\r' + ' '.repeat(40) + '\r');
  }
  const { cuts, biggest, suspects, taken } = seen;
  // whose pop is it? the act that holds the thread then; in a handoff, both acts are in the picture
  const owners = t => { const h = film.handoffs.find(h => t >= h.t0 && t < h.t1); return h ? film.acts.filter(x => x.name === h.from || x.name === h.to) : [film.acts.findLast(x => t >= x.t0) || film.acts[0]]; };
  for (const p of seen.pops) p.act = owners(p.t).map(x => x.name).join(' → ');
  // the control's planted marks: each has to turn up as a pop at its instant, in its corner
  const shrink = Number(a.shrink || 0.25), touches = (p, m) => Math.abs(p.t - m.t) <= dt && p.box[0] < m.box[2] * shrink + 2 && m.box[0] * shrink - 2 < p.box[2] && p.box[1] < m.box[3] * shrink + 2 && m.box[1] * shrink - 2 < p.box[3];
  const marks = (film.planted || []).map(m => ({ ...m, found: seen.pops.some(p => touches(p, m)), calm: (model.moved[Math.floor(m.t * film.fps)] ?? 0) <= Number(a.calm || 1440) / film.fps }));
  seen.pops = seen.pops.filter(p => !marks.some(m => touches(p, m)));
  const flickers = seen.pops.filter(p => p.flicker), stray = seen.pops.filter(p => !p.flicker);

  // ── repeat: the same instants, shot in two different orders
  const again = await measure.repeat(page, film);
  // ── pure: what the page read besides the time, over everything drawn so far and a few instants more
  const clean = await pure(page, film);

  // ── verdicts
  const within = (list, t0, t1) => list.filter(j => j.t >= t0 - dt && j.t <= t1 + dt);
  const name = h => `${h.from} → ${h.to}`, wide = Math.max(8, ...film.handoffs.map(h => name(h).length));
  const style = h => (h.flood ? 'flood' : h.via || 'iris');
  console.log(`  ${'handoff'.padEnd(wide)}   via       window            thread on screen   jumps   cuts   verdict`);
  for (const h of film.handoffs) {
    const i0 = Math.floor(h.t0 * film.fps), i1 = Math.ceil(h.t1 * film.fps), seen = model.probes.slice(i0, i1 + 1);
    const on = seen.filter(p => p[4]).length / seen.length, jumps = within(model.jumps, h.t0, h.t1), cut = within(cuts, h.t0, h.t1);
    const carried = on === 1 && !jumps.length && !cut.length;
    if (!carried) ok = false;
    report.handoffs.push({ from: h.from, to: h.to, via: style(h), t0: h.t0, t1: h.t1, threadOnScreen: on, jumps, cuts: cut, carried });
    console.log(`  ${name(h).padEnd(wide)}   ${style(h).padEnd(7)}   ${fmt(h.t0).padStart(5)}–${fmt(h.t1).padEnd(5)} s     ${(Math.round(on * 100) + ' %').padStart(5)}              ${String(jumps.length).padStart(2)}      ${a['no-picture'] ? ' –' : String(cut.length).padStart(2)}    ${carried ? 'carried' : 'CUT'}`);
  }
  console.log('');

  const line = (label, text, pass) => console.log(`  ${label.padEnd(9)} ${text.padEnd(74)} ${pass === null ? '' : pass ? 'pass' : 'FAIL'}`);

  const modelOk = model.jumps.length === 0;
  line('model', modelOk ? `no jumps between any two of ${frames + 1} frames (fastest move ${Math.round(Math.max(...model.moved))} px/frame)`
    : `${model.jumps.length} jump(s): ${model.jumps.slice(0, 4).map(j => `${Math.round(j.px)} px at ${fmt(j.t)} s`).join(', ')}${model.jumps.length > 4 ? ', …' : ''}`, modelOk);

  const pictureOk = cuts.length === 0;
  if (a['no-picture']) line('picture', 'skipped', null);
  else line('picture', pictureOk ? `no cuts (largest change between frames ${Math.round(biggest * 100)} % of the picture; ${suspects} big changes all shrank when halved)`
    : `${cuts.length} cut(s): ${cuts.slice(0, 4).map(c => `${Math.round(c.share * 100)} % of the picture ${c.faint ? 'shifted a little, all at once,' : 'replaced'} at ${fmt(c.t)} s`).join(', ')}`, pictureOk);

  const where = p => `${fmt(p.share * 100, p.share < 0.001 ? 2 : 1)} % of the picture at ${fmt(p.t)} s in ${p.act}`;
  const localOk = flickers.length === 0 && stray.length === 0;
  if (a['no-picture']) line('local', 'skipped', null);
  else if (flickers.length) line('local', `${flickers.length} flicker(s): ${flickers.slice(0, 3).map(where).join(', ')}${flickers.length > 3 ? ', …' : ''}`, false);
  else if (stray.length) line('local', `${stray.length} part(s) of the picture switched at once: ${stray.slice(0, 3).map(where).join(', ')}${stray.length > 3 ? ', …' : ''}`, false);
  else line('local', `nothing switched at once in ${seen.examined} calm frames${seen.steadied ? ` and ${seen.steadied} fast ones held steady` : ''} (${seen.skipped} left to the cut test)${seen.steps ? ` · ${seen.steps} declared steps` : ''}`, true);
  // a step box is a place the check does not look. Said, not judged — but a big one is worth a second thought
  if (!a['no-picture'] && seen.stepShare > 0.1) line('', `step boxes cover up to ${Math.round(seen.stepShare * 100)} % of the picture at once: nothing switched in there is looked at`, null);

  const onAll = model.probes.filter(p => p[4]).length / model.probes.length, thin = Math.min(...model.probes.map(p => Math.min(p[2], p[3])));
  const threadOk = onAll === 1;
  line('thread', `on screen ${fmt(onAll * 100, 1)} % of the film · never thinner than ${fmt(thin, 1)} px`, threadOk);

  const repeatOk = again.unlike.length === 0;
  line('repeat', `${again.of - again.unlike.length}/${again.of} instants gave the same picture when shot again in reverse order${again.shade.length ? ` (${again.shade.length} to within a shade)` : ''}`, repeatOk);
  // which instants, and how unlike: a few pixels a shade apart is the browser, a patch that is somewhere else is the film
  const differ = (d, what) => `${what} at ${fmt(d.t)} s: ${d.px} px differ, by up to ${d.most} of 255, in box ${d.box.join(' ')}`;
  if (again.unlike.length || again.shade.length) console.log(`\n  ${[...again.unlike.map(d => differ(d, 'not the same twice')), ...again.shade.map(d => differ(d, 'a shade apart'))].slice(0, 8).join('\n  ')}`);
  if (stray.length || flickers.length) console.log(`\n  ${[...flickers, ...stray].slice(0, 8).map(p => `${p.flicker ? 'flicker' : 'pop'} at ${fmt(p.t, 3)} s, ${p.area} px in the small picture, box ${p.box.join(' ')} (${p.act})`).join('\n  ')}`);

  const pureOk = clean.pure !== false, reads = clean.reads.sort((p, q) => (p.phase === q.phase ? 0 : p.phase === 'load' ? -1 : 1));
  const said = r => `${r.what} ${r.phase === 'load' ? 'while setting up' : r.phase === 'seek' ? 'while drawing' : 'by itself'} at ${r.where}${r.n > 1 ? ` (${r.n}×)` : ''}`;
  if (clean.pure === null) line('pure', 'not watched (the page was opened without the hook)', null);
  else line('pure', pureOk ? 'nothing read a clock or drew a random number; nothing ran by itself'
    : [...reads.map(said), ...clean.running.map(r => `${r.what} running on ${r.on}`)].slice(0, 2).join('; ') + (reads.length + clean.running.length > 2 ? `; ${reads.length + clean.running.length - 2} more` : ''), pureOk);
  if (!pureOk && reads.length + clean.running.length > 2) console.log(`\n  ${[...reads.map(said), ...clean.running.map(r => `${r.what} running on ${r.on}`)].slice(0, 8).join('\n  ')}`);

  // rhythm: numbers only
  const durs = film.acts.map(x => x.t1 - x.t0), still = model.moved.filter(d => d < 0.5).length / model.moved.length;
  let rest = 0, run = 0;
  for (const d of model.moved) { run = d < 0.5 ? run + 1 : 0; rest = Math.max(rest, run); }
  line('rhythm', `acts ${durs.map(d => fmt(d, 1)).join(' / ')} s (longest ${fmt(Math.max(...durs) / Math.min(...durs), 1)}× shortest) · camera and thread at rest ${Math.round(still * 100)} % · longest rest ${fmt(rest * dt, 1)} s`, null);
  // the same way in three times running is something a viewer starts to expect: said, not judged
  const ways = film.handoffs.map(style);
  let same3 = 0;
  for (let i = 2; i < ways.length; i++) if (ways[i] === ways[i - 1] && ways[i] === ways[i - 2]) same3 = i;
  if (ways.length) line('handoffs', `${ways.join(' · ')}${same3 ? `   (three in a row are "${ways[same3]}": by the third a viewer sees it coming)` : ''}`, null);

  ok = ok && modelOk && pictureOk && localOk && threadOk && repeatOk && pureOk;
  const brief = p => ({ t: p.t, share: p.share, box: p.box, act: p.act });
  Object.assign(report, {
    model: { jumps: model.jumps, fastest: Math.max(...model.moved) }, picture: a['no-picture'] ? null : { cuts, biggest, suspects, taken },
    local: a['no-picture'] ? null : { examined: seen.examined, steadied: seen.steadied, skipped: seen.skipped, flickers: flickers.map(brief), pops: stray.map(brief), steps: seen.steps, stepShare: seen.stepShare },
    thread: { onScreen: onAll, thinnest: thin }, repeat: again, pure: clean,
    rhythm: { acts: durs, still, longestRest: rest * dt, handoffs: ways }, pass: ok,
  });

  console.log('');
  if (control) {
    // The control is only worth something if it is rejected for the right reason: every swap found, by the film's
    // own account and in the picture, and every planted mark found among the small things. A film that fails for
    // some other reason has not shown the checker can see.
    const blindModel = report.handoffs.filter(h => !h.jumps.length), blindPicture = a['no-picture'] ? [] : report.handoffs.filter(h => !h.cuts.length);
    const lostMarks = a['no-picture'] ? [] : marks.filter(m => !m.found), restless = lostMarks.filter(m => !m.calm);
    caught = !ok && !blindModel.length && !blindPicture.length && !lostMarks.length;
    report.control = { caught, missedByModel: blindModel.map(name), missedByPicture: blindPicture.map(name), marks: marks.map(m => ({ t: m.t, act: m.act, found: m.found, calm: m.calm })) };
    const markWords = a['no-picture'] || !marks.length ? '' : `, and all ${marks.length} marks planted in the acts were found as pops`;
    if (ok) console.log('  The control passed. It should not have: the checker cannot tell a slideshow from a take.');
    else if (caught) console.log(`  The control was rejected, as it should be: ${a['no-picture'] ? `the model found all ${report.handoffs.length} swaps` : `all ${report.handoffs.length} swaps were found, by the model and in the picture`}${markWords}.`);
    else console.log(`  The control was rejected, but not everything in it was seen:${blindModel.length ? ` the model missed ${blindModel.map(name).join(', ')};` : ''}${blindPicture.length ? ` the picture test missed ${blindPicture.map(name).join(', ')};` : ''}${lostMarks.length ? ` the mark planted in ${lostMarks.map(m => m.act).join(', ')} was not found${restless.length ? ` (${restless.map(m => m.act).join(', ')} never rests, so small things are not looked at there)` : ''};` : ''}\n  where a swap or a mark is not seen, a pass in the real check says nothing.`);
  } else console.log(ok ? '  One take.' : '  Not one take.');
  console.log('');
  if (a.json) { const out = resolve(a.json); mkdirSync(dirname(out), { recursive: true }); writeFileSync(out, JSON.stringify(report, null, 2)); }
} finally {
  await browser.close();
}
process.exit(control ? (caught ? 0 : 1) : (ok ? 0 : 1));

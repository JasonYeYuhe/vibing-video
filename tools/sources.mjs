#!/usr/bin/env node
// sources — where every file a film uses came from, and on what terms.
//
//   node tools/sources.mjs films/sound/film.html                 the files the film uses, and what its sources.json says of each
//   node tools/sources.mjs films/sound/film.html --add sounds/tick.wav --licence CC0-1.0 --source https://… [--author …] [--credit …] [--role …]
//   node tools/sources.mjs films/sound/film.html --credits out/credits.txt      the lines a credit roll or a description needs
//   options: --json (the report on stdout)   --strict (exit 1 when a file is not listed, has changed since, or has no licence)
//
// A film made only of code needs none of this. As soon as it takes a sound, a song, a photo or a font from somewhere,
// someone will ask where it came from and whether it may be used, and the answer has to outlive the session that
// fetched it. So each such file is written down next to the film, in sources.json, with where it came from, who made
// it, its licence, the credit it asks for and a checksum (a file that is swapped later no longer matches what was
// listed). What a licence allows is not decided here: a licence that forbids commercial use or changes is named as
// such, and one this tool does not know is reported as unknown, to be read by a person.
//
// The files a film uses: every sound and song in its score (`sound` in TL.film), and every image, font, sound, video
// or 3-D model the page loads from its own folder. The package's own files (lib/, acts/, vendor/) are not counted:
// vendor/README.md lists what came from outside.

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, extname, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { args, open, split } from './shared.mjs';

const MEDIA = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.avif', '.svg', '.woff', '.woff2', '.ttf', '.otf',
  '.wav', '.mp3', '.m4a', '.aac', '.ogg', '.opus', '.flac', '.mp4', '.webm', '.mov', '.glb', '.gltf', '.bin', '.obj', '.hdr', '.exr', '.ktx2']);
const home = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const own = ['lib', 'acts', 'vendor', 'tools'].map(d => resolve(home, d) + sep);

/** What a licence name says about use, as far as its name goes. */
export function terms(licence) {
  const l = String(licence || '').trim(), u = l.toUpperCase();
  if (!l) return { known: false, credit: false, commercial: null, changes: null, note: 'no licence written down' };
  if (/^(OWN|MADE HERE)/.test(u)) return { known: true, credit: false, commercial: true, changes: true, note: 'made for this film' };
  if (/^CC0|PUBLIC DOMAIN|^PDDL/.test(u)) return { known: true, credit: false, commercial: true, changes: true, note: 'no rights reserved' };
  if (/^CC[- ]BY/.test(u)) {
    const nc = /-NC/.test(u), nd = /-ND/.test(u), sa = /-SA/.test(u);
    return { known: true, credit: true, commercial: !nc, changes: !nd, note: [nc && 'not for commercial use', nd && 'no changes allowed', sa && 'what is made from it must carry the same licence'].filter(Boolean).join('; ') || 'credit the author' };
  }
  if (/^(MIT|BSD|ISC|APACHE|OFL|SIL)/.test(u)) return { known: true, credit: true, commercial: true, changes: true, note: 'keep its licence notice with it' };
  if (/^PIXABAY/.test(u)) return { known: true, credit: false, commercial: true, changes: true, note: 'Pixabay Content License: no credit needed; not to be passed on as a file on its own' };
  return { known: false, credit: null, commercial: null, changes: null, note: 'a licence this tool does not know: read it' };
}

export const sha256 = file => createHash('sha256').update(readFileSync(file)).digest('hex');

/** The film's own sources.json, or an empty one. */
export function manifest(filmDir) {
  const file = resolve(filmDir, 'sources.json');
  return existsSync(file) ? { file, ...JSON.parse(readFileSync(file, 'utf8')) } : { file, files: {} };
}

/**
 * Each used file against the manifest. used: paths relative to the film's folder.
 * → [{ path, from, listed, exists, changed, licence, terms, entry }]
 */
export function audit(filmDir, used) {
  const m = manifest(filmDir), out = [];
  for (const { path, from } of used) {
    const abs = resolve(filmDir, path), entry = m.files[path], exists = existsSync(abs);
    out.push({ path, from, listed: !!entry, exists, changed: !!(entry && exists && entry.sha256 && entry.sha256 !== sha256(abs)), licence: entry?.licence || null, terms: terms(entry?.licence), entry: entry || null });
  }
  return out;
}

/** Sound files a score names, relative to the film's folder. */
export function scored(sound) {
  const out = [];
  if (!sound) return out;
  const add = src => { for (const s of [].concat(src || [])) if (typeof s === 'string') out.push({ path: s, from: 'score' }); };
  if (sound.music) add(sound.music.src);
  for (const r of sound.cues || []) add(r.src);
  return out;
}

/** Media the page itself loaded from the film's folder (not the package's own files). */
export async function loaded(page, filmDir) {
  const urls = await page.eval(`performance.getEntriesByType('resource').map(e => e.name)`);
  const out = [];
  for (const u of urls) {
    if (!u.startsWith('file:')) continue;
    const abs = fileURLToPath(u.split(/[?#]/)[0]);
    if (own.some(d => abs.startsWith(d)) || !MEDIA.has(extname(abs).toLowerCase())) continue;
    const rel = relative(filmDir, abs);
    if (!rel.startsWith('..')) out.push({ path: rel.split(sep).join('/'), from: 'page' });
  }
  return out;
}

/** Credit lines for whatever asks for one. */
export function credits(rows) {
  const out = [];
  for (const r of rows) {
    if (!r.entry || !(r.terms.credit || r.entry.credit)) continue;
    const e = r.entry;
    out.push(e.credit || [e.role ? `${e.role}:` : '', e.title ? `“${e.title}”` : r.path, e.author ? `by ${e.author}` : '', e.licence ? `(${e.licence})` : '', e.source || ''].filter(Boolean).join(' '));
  }
  return out;
}

// ───────────────────────────────────────────────────────────── the command line (not when imported)

if (process.argv[1] && existsSync(process.argv[1]) && realpathSync(resolve(process.argv[1])) === fileURLToPath(import.meta.url)) {
  const a = args();
  if (!a._[0]) { console.error('usage: node tools/sources.mjs <film.html> [--add file --licence id --source url] [--credits file] [--json] [--strict]'); process.exit(2); }
  const filmDir = dirname(resolve(split(a._[0]).file));

  if (a.add) {
    const abs = resolve(filmDir, a.add);
    if (!existsSync(abs)) { console.error(`no file at ${abs}`); process.exit(2); }
    const m = manifest(filmDir), path = relative(filmDir, abs).split(sep).join('/');
    m.files[path] = { ...(m.files[path] || {}), ...Object.fromEntries(['role', 'title', 'source', 'author', 'licence', 'credit'].filter(k => typeof a[k] === 'string').map(k => [k, a[k]])), sha256: sha256(abs), added: new Date().toISOString().slice(0, 10) };
    writeFileSync(m.file, JSON.stringify({ files: Object.fromEntries(Object.entries(m.files).sort()) }, null, 2) + '\n');
    console.log(`listed ${path} in ${m.file}${m.files[path].licence ? '' : ' (no licence given: add --licence)'}`);
    process.exit(0);
  }

  const { browser, page, film } = await open(a._[0], { tmp: a.tmp });
  let used;
  try { used = [...scored(await page.eval('throughline.sound')), ...await loaded(page, filmDir)]; } finally { await browser.close(); }
  const seen = new Set(), rows = audit(filmDir, used.filter(u => !seen.has(u.path) && seen.add(u.path)));
  const lines = credits(rows), bad = rows.filter(r => !r.exists || !r.listed || r.changed || !r.licence);
  if (a.credits) { const out = resolve(a.credits); mkdirSync(dirname(out), { recursive: true }); writeFileSync(out, lines.join('\n') + (lines.length ? '\n' : '')); }
  if (a.json) { console.log(JSON.stringify({ film: a._[0], duration: film.duration, files: rows, credits: lines }, null, 2)); process.exit(a.strict && bad.length ? 1 : 0); }

  console.log(`\nVibing Video · sources · ${a._[0]}\n`);
  if (!rows.length) console.log('  The film uses no file from outside: nothing to list.');
  const w = Math.max(4, ...rows.map(r => r.path.length));
  for (const r of rows) {
    const state = !r.exists ? 'MISSING' : !r.listed ? 'NOT LISTED' : r.changed ? 'CHANGED since it was listed' : !r.licence ? 'NO LICENCE' : r.licence;
    console.log(`  ${r.path.padEnd(w)}  ${r.from.padEnd(5)}  ${state}${r.listed && r.licence ? ` · ${r.terms.note}` : ''}`);
  }
  if (rows.some(r => r.terms.commercial === false)) console.log('\n  Some of these may not be used commercially.');
  if (lines.length) console.log(`\n  Credits:\n    ${lines.join('\n    ')}`);
  console.log(`\n  ${rows.length} file${rows.length === 1 ? '' : 's'} · ${bad.length ? `${bad.length} to see to (add each with --add … --licence …)` : 'every one listed, unchanged, with its licence'}${a.credits ? ` · credits written to ${resolve(a.credits)}` : ''}\n`);
  process.exit(a.strict && bad.length ? 1 : 0);
}

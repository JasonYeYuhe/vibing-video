// What the tools have in common: reading the command line and opening a film.

import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { launch } from './cdp.mjs';

/** `--name value` and bare `--flag` → { _: [positionals], name: 'value', flag: true }. */
export function args(argv = process.argv.slice(2)) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) { out._.push(a); continue; }
    const next = argv[i + 1];
    if (next === undefined || next.startsWith('--')) out[a.slice(2)] = true;
    else { out[a.slice(2)] = next; i++; }
  }
  return out;
}

/** 'film.html?case=a' → { file: 'film.html', query: { case: 'a' } }, so any tool can be given a film with its query. */
export function split(path) {
  if (existsSync(resolve(path)) || !path.includes('?')) return { file: path, query: {} };
  const q = path.indexOf('?');
  return { file: path.slice(0, q), query: Object.fromEntries(new URLSearchParams(path.slice(q + 1))) };
}

/** file path (+ query) → file:// URL */
export function filmUrl(path, query = {}) {
  const file = resolve(path);
  if (!existsSync(file)) throw new Error(`No film at ${file}`);
  const url = pathToFileURL(file);
  for (const [k, v] of Object.entries(query)) if (v !== undefined && v !== false) url.searchParams.set(k, v === true ? '1' : v);
  return url.href;
}

/**
 * Open a film in a fresh browser and wait until it is ready. `before`: a script to run in the page ahead of its own.
 * → { browser, page, film } where film = { duration, fps, width, height, acts, handoffs, slides, planted }.
 */
export async function open(path, { query = {}, scale = 1, tmp, before } = {}) {
  const given = split(path);
  path = given.file; query = { ...given.query, ...query };
  // the film decides its own size, so look first, then size the viewport to match
  const browser = await launch({ scale, tmp });
  try {
    let page = await browser.page(filmUrl(path, query), { before });
    const probe = () => page.eval(`(async () => {
      if (!window.throughline) return null;
      await throughline.ready;
      const { duration, fps, width, height, acts, handoffs, slides, version, planted, captions, covered } = throughline;
      return { duration, fps, width, height, acts, handoffs, slides, version, planted: planted || [], captions: captions || null, covered: covered || [] };
    })()`);
    let film = await probe();
    if (!film) throw new Error(`${path} did not publish window.throughline${page.errors.length ? ':\n  ' + page.errors.join('\n  ') : ' (is TL.mount called?)'}`);
    if (film.width !== 1920 || film.height !== 1080) {
      await page.close();
      page = await browser.page(filmUrl(path, query), { width: film.width, height: film.height, scale, before });
      film = await probe();
    }
    if (page.errors.length) throw new Error(`${path} reported errors:\n  ${page.errors.join('\n  ')}`);
    return { browser, page, film };
  } catch (err) {
    await browser.close();
    throw err;
  }
}

export const fmt = (n, d = 2) => Number(n).toFixed(d);

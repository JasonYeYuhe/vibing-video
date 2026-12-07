#!/usr/bin/env node
// serve — open films in an ordinary browser over http.
//
//   node tools/serve.mjs [--port 4173] [--root folder]
//
// A film whose acts are all plain scripts opens by double-click. A film that loads ES modules (an act written with
// Three.js) does not: browsers refuse to load modules from file://. This serves a folder (this project, unless
// --root names another) to this machine only, and lists the films in it. The other tools (stills, check, render) never need it.

import { createServer } from 'node:http';
import { createReadStream, existsSync, readdirSync, statSync } from 'node:fs';
import { extname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.md': 'text/plain; charset=utf-8',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.svg': 'image/svg+xml',
  '.mp4': 'video/mp4', '.webm': 'video/webm', '.woff2': 'font/woff2', '.glb': 'model/gltf-binary',
};

/** Serve `root` on 127.0.0.1. → { server, port, url } */
export function serve({ root, port = 4173 } = {}) {
  root = resolve(root);
  const server = createServer((req, res) => {
    const say = (code, text) => { res.writeHead(code, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end(text); };
    if (req.method !== 'GET' && req.method !== 'HEAD') return say(405, 'GET only');
    let path;
    try { path = decodeURIComponent(new URL(req.url, 'http://x').pathname); } catch { return say(400, 'bad address'); }
    let file = resolve(join(root, path));
    if (file !== root && !file.startsWith(root + sep)) return say(403, 'outside the project');       // no climbing out with ..
    if (existsSync(file) && statSync(file).isDirectory()) file = join(file, 'index.html');
    if (!existsSync(file) || !statSync(file).isFile()) return say(404, 'not here');
    res.writeHead(200, {
      'Content-Type': TYPES[extname(file).toLowerCase()] || 'application/octet-stream',
      'Content-Length': statSync(file).size,
      'Cache-Control': 'no-store',                                                                  // an edited act shows on reload
    });
    if (req.method === 'HEAD') return res.end();
    createReadStream(file).pipe(res);
  });
  return new Promise((done, fail) => {
    server.once('error', fail);
    server.listen(port, '127.0.0.1', () => done({ server, port: server.address().port, url: `http://localhost:${server.address().port}` }));
  });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const at = process.argv.indexOf('--port'), from = process.argv.indexOf('--root');
  const root = from > 0 ? resolve(process.argv[from + 1]) : fileURLToPath(new URL('..', import.meta.url));
  try {
    const { url } = await serve({ root, port: at > 0 ? Number(process.argv[at + 1]) : 4173 });
    console.log(`Serving ${from > 0 ? root : 'this folder'} to this machine only, at ${url} — Ctrl-C to stop.\n`);
    // the films: films/<name>/film.html as in this project, or <name>/film.html and film.html in a folder of one's own
    const films = [];
    for (const base of ['films', '.']) {
      if (!existsSync(join(root, base))) continue;
      if (base === '.' && existsSync(join(root, 'film.html'))) films.push('film.html');
      for (const name of readdirSync(join(root, base)).sort())
        if (name !== 'node_modules' && !name.startsWith('.') && existsSync(join(root, base, name, 'film.html'))) films.push(base === '.' ? `${name}/film.html` : `${base}/${name}/film.html`);
    }
    for (const film of films) console.log(`  ${url}/${film}?play`);
    console.log('\n  ?play loops the film · &hud shows time and act · ?t=3.2 shows one instant · ?mode=slides is the control');
  } catch (err) {
    console.error(err.code === 'EADDRINUSE' ? 'That port is taken: try --port 4174' : err.message);
    process.exit(1);
  }
}

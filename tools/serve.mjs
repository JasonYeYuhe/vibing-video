#!/usr/bin/env node
// serve — open films in an ordinary browser over http.
//
//   node tools/serve.mjs [--port 4173]
//
// A film whose acts are all plain scripts opens by double-click. A film that loads ES modules (an act written with
// Three.js) does not: browsers refuse to load modules from file://. This serves the project folder to this machine
// only, and lists the films. The other tools (stills, check, render) never need it.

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
  const at = process.argv.indexOf('--port'), root = fileURLToPath(new URL('..', import.meta.url));
  try {
    const { url } = await serve({ root, port: at > 0 ? Number(process.argv[at + 1]) : 4173 });
    console.log(`Serving this folder to this machine only, at ${url} — Ctrl-C to stop.\n`);
    for (const name of readdirSync(join(root, 'films')).sort())
      if (existsSync(join(root, 'films', name, 'film.html'))) console.log(`  ${url}/films/${name}/film.html?play`);
    console.log('\n  ?play loops the film · &hud shows time and act · ?t=3.2 shows one instant · ?mode=slides is the control');
  } catch (err) {
    console.error(err.code === 'EADDRINUSE' ? 'That port is taken: try --port 4174' : err.message);
    process.exit(1);
  }
}

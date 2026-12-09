// A small Chrome DevTools client with no dependencies.
// It starts a headless Chrome, talks to it over the debugging pipe (file descriptors 3 and 4,
// one JSON message per NUL-terminated record) and gives back pages that can evaluate code and take screenshots.

import { spawn } from 'node:child_process';
import { existsSync, readdirSync, mkdtempSync, rmSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';

/** Find a Chrome to drive. CHROME_PATH wins; then a Playwright-cached headless shell; then an installed browser. */
export function findChrome() {
  const env = process.env.CHROME_PATH;
  if (env && existsSync(env)) return { path: env, shell: /headless[-_]shell/.test(env) };

  for (const cache of [join(homedir(), 'Library/Caches/ms-playwright'), join(homedir(), '.cache/ms-playwright')]) {
    if (!existsSync(cache)) continue;
    const builds = readdirSync(cache).filter(d => d.startsWith('chromium_headless_shell-')).sort().reverse();
    for (const b of builds) {
      for (const sub of readdirSync(join(cache, b))) {
        for (const name of ['chrome-headless-shell', 'headless_shell']) {
          const p = join(cache, b, sub, name);
          if (existsSync(p)) return { path: p, shell: true };
        }
      }
    }
  }
  const installed = [
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser',
  ];
  for (const p of installed) if (existsSync(p)) return { path: p, shell: false };
  throw new Error('No Chrome found. Install Google Chrome, or set CHROME_PATH to a Chrome / Chromium binary.');
}

/** Start a browser. Returns { page(url, size), close() }. */
export async function launch({ width = 1920, height = 1080, scale = 1, tmp = tmpdir(), flags = [] } = {}) {
  const chrome = findChrome();
  const profile = mkdtempSync(join(tmp, 'throughline-chrome-'));
  const args = [
    chrome.shell ? '--headless' : '--headless=new',
    '--remote-debugging-pipe',
    `--user-data-dir=${profile}`,
    `--window-size=${width},${height}`,
    `--force-device-scale-factor=${scale}`,
    '--force-color-profile=srgb',          // same pixels on every display
    '--disable-lcd-text',                  // grey antialiasing: no subpixel colour fringes to average
    '--font-render-hinting=none',
    '--hide-scrollbars', '--mute-audio',
    '--no-first-run', '--no-default-browser-check',
    '--disable-extensions', '--disable-component-update', '--disable-background-networking',
    '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows',
    '--allow-file-access-from-files',
    '--enable-unsafe-swiftshader',         // WebGL in software, for acts of kind 'gl'; these browsers only ever open local films
    // An installed Chrome draws on the graphics card, as the headless shell cannot. On a busy machine that went wrong
    // twice on GitHub's runner (a virtual card): a 2-D canvas rounded the edge of a letter 1/255 differently from one
    // shot to the next, and a page could not get a WebGL context at all. So 2-D canvases and WebGL are drawn in
    // software here too, on SwiftShader as in the shell; only putting the layers together stays on the card. (Turning
    // the card off altogether made the tests several times slower.)
    ...(chrome.shell ? [] : ['--disable-accelerated-2d-canvas', '--use-angle=swiftshader-webgl']),
    ...flags,
    'about:blank',
  ];
  const proc = spawn(chrome.path, args, { stdio: ['ignore', 'ignore', 'pipe', 'pipe', 'pipe'] });
  const toChrome = proc.stdio[3], fromChrome = proc.stdio[4];

  let stderr = '';
  proc.stderr.on('data', d => { stderr = (stderr + d).slice(-4000); });

  let nextId = 1, dead = null;
  const waiting = new Map();                 // id → { resolve, reject, method }
  const listeners = new Set();               // (message) => void
  const fail = err => { dead = err; for (const w of waiting.values()) w.reject(err); waiting.clear(); };
  proc.on('exit', code => fail(new Error(`Chrome exited (code ${code}).\n${stderr}`)));
  proc.on('error', err => fail(new Error(`Could not start Chrome at ${chrome.path}: ${err.message}`)));

  let parts = [];
  fromChrome.on('data', chunk => {
    let from = 0;
    for (let end = chunk.indexOf(0, from); end !== -1; end = chunk.indexOf(0, from)) {
      parts.push(chunk.subarray(from, end));
      const msg = JSON.parse(Buffer.concat(parts).toString('utf8'));
      parts = []; from = end + 1;
      if (msg.id && waiting.has(msg.id)) {
        const w = waiting.get(msg.id); waiting.delete(msg.id);
        if (msg.error) w.reject(new Error(`${w.method}: ${msg.error.message}`)); else w.resolve(msg.result);
      } else for (const fn of listeners) fn(msg);
    }
    if (from < chunk.length) parts.push(chunk.subarray(from));
  });

  const send = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
    if (dead) return reject(dead);
    const id = nextId++;
    waiting.set(id, { resolve, reject, method });
    toChrome.write(JSON.stringify({ id, method, params, sessionId }) + '\0');
  });

  async function page(url, size = {}) {
    const w = size.width ?? width, h = size.height ?? height, s = size.scale ?? scale;
    const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
    const call = (method, params) => send(method, params, sessionId);
    const errors = [];
    let onLoad = null;
    const listen = msg => {
      if (msg.sessionId !== sessionId) return;
      if (msg.method === 'Page.loadEventFired' && onLoad) onLoad();
      if (msg.method === 'Runtime.exceptionThrown') errors.push(describe(msg.params.exceptionDetails));
      if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error')
        errors.push(msg.params.args.map(a => a.value ?? a.description ?? '').join(' '));
    };
    listeners.add(listen);
    await call('Page.enable'); await call('Runtime.enable');
    if (size.before) await call('Page.addScriptToEvaluateOnNewDocument', { source: size.before });   // runs before the page's own scripts
    await call('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: s, mobile: false });
    const loaded = new Promise(r => { onLoad = r; });
    await call('Page.navigate', { url });
    await loaded;

    return {
      errors,
      /** Evaluate an expression in the page; a returned promise is awaited; the value comes back by value. */
      async eval(expression) {
        const r = await call('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
        if (r.exceptionDetails) throw new Error(describe(r.exceptionDetails));
        return r.result.value;
      },
      /** PNG of the viewport. `shrink` < 1 returns a smaller image (for sheets and the picture check). */
      async shot({ shrink = 1 } = {}) {
        const params = { format: 'png', optimizeForSpeed: true, captureBeyondViewport: false };
        if (shrink !== 1) params.clip = { x: 0, y: 0, width: w, height: h, scale: shrink };
        const r = await call('Page.captureScreenshot', params);
        return Buffer.from(r.data, 'base64');
      },
      async close() { listeners.delete(listen); await send('Target.closeTarget', { targetId }).catch(() => {}); },
    };
  }

  async function close() {
    try { await send('Browser.close'); } catch { /* already gone */ }
    await new Promise(r => { if (proc.exitCode !== null) r(); else { proc.once('exit', r); setTimeout(() => { proc.kill('SIGKILL'); r(); }, 3000).unref(); } });
    // An installed Chrome starts helpers that outlive it (its crash handler, its updater), and they inherit these
    // pipes: left open, they kept the tool that called us from ending for as long as the helpers lived.
    for (const pipe of [proc.stderr, toChrome, fromChrome]) pipe.destroy();
    rmSync(profile, { recursive: true, force: true, maxRetries: 5 });   // a helper may still be writing in it for a moment
  }

  return { page, close, chrome: chrome.path };
}

function describe(d) {
  const where = d.url ? ` (${d.url.split('/').slice(-2).join('/')}:${d.lineNumber + 1})` : '';
  return (d.exception?.description || d.text || 'page error') + where;
}

// The one command: it hands on to the tools, and a film it starts is a film the tools accept.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { findChrome } from '../tools/cdp.mjs';

let chrome = true;
try { findChrome(); } catch { chrome = false; }
const root = fileURLToPath(new URL('..', import.meta.url)), cli = join(root, 'bin/vibing-video.mjs');
const run = (args, cwd = root) => spawnSync(process.execPath, [cli, ...args], { encoding: 'utf8', cwd });

test('one version: the package, the engine and the command say the same', () => {
  const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version;
  assert.equal(readFileSync(join(root, 'lib/throughline.js'), 'utf8').match(/const VERSION = '([^']+)'/)[1], pkg);
  assert.equal(run(['--version']).stdout.trim(), pkg);
  assert.match(readFileSync(join(root, 'CHANGELOG.md'), 'utf8'), new RegExp(`^## ${pkg.replaceAll('.', '\\.')} `, 'm'), 'the changelog has an entry for it');
});

test('the command: help lists every tool, a tool that does not exist is a usage error, and a tool is handed its arguments', () => {
  const help = run([]);
  assert.equal(help.status, 0);
  for (const tool of ['new', 'acts', 'stills', 'check', 'read', 'render', 'cues', 'serve']) assert.match(help.stdout, new RegExp(`^  ${tool} `, 'm'));
  const wrong = run(['chekc']);
  assert.equal(wrong.status, 2);
  assert.match(wrong.stderr, /no tool called "chekc"/);
  const handed = run(['read']);                       // read without a film: the tool's own usage error comes back
  assert.equal(handed.status, 2);
  assert.match(handed.stderr, /usage: node tools\/read\.mjs/);
});

test('the command: a film started with `new`, in a folder somewhere else, opens and has no jumps — and is not written over', { skip: !chrome && 'no Chrome on this machine' }, () => {
  const dir = mkdtempSync(join(tmpdir(), 'throughline-new-'));
  try {
    const made = run(['new', 'first'], dir);
    assert.equal(made.status, 0, made.stderr);
    assert.match(made.stdout, /^first[\\/]film\.html\n/);
    const check = run(['check', 'first/film.html', '--no-picture'], dir);
    assert.equal(check.status, 0, check.stdout + check.stderr);
    assert.match(check.stdout, /no jumps between any two of \d+ frames/);
    const again = run(['new', 'first'], dir);
    assert.equal(again.status, 1);
    assert.match(again.stderr, /There is a film at .* already/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

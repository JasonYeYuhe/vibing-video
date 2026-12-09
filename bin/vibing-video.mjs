#!/usr/bin/env node
// vibing-video — the tools under one name, for a film that lives outside this folder.
//
//   vibing-video new my-film              a folder with a film.html of three acts, to start from
//   vibing-video stills my-film/film.html --handoffs
//   vibing-video check  my-film/film.html
//   vibing-video render my-film/film.html --out my-film.mp4
//
// Each tool takes the options it takes as `node tools/<tool>.mjs`; see the top of that file, or README.md.

import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const home = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const TOOLS = {
  acts: 'the acts on the shelf: what each is, the props it takes, a sheet of stills',
  stills: 'frames of a film as one picture (--handoffs: eight across every handoff)',
  check: 'is it one take? jumps, cuts, pops, flickers, the thread in frame (--control: the slideshow version)',
  read: 'can the words be read? size, time on screen, held still, contrast, cut off, under the captions',
  render: 'film.html → mp4 with motion blur (--final: 4K, 60 fps)',
  cues: 'the instants a sound could sit on, with frame numbers',
  mix: 'the film\'s score as one sound file: lockstep, buried hits, loudness, handoffs against the bar lines',
  music: 'a song\'s tempo, beats, bar lines and pauses (--features: a row of band energies per frame)',
  sources: 'where each outside file came from, its licence and checksum; credits (--add to list one)',
  serve: 'this folder over http on this machine, for films that load ES modules',
};
const [name, ...rest] = process.argv.slice(2);

if (name === '--version' || name === '-v') {
  console.log(JSON.parse(readFileSync(join(home, 'package.json'), 'utf8')).version);
} else if (name === 'new') {
  const dir = resolve(rest[0] || 'my-film'), file = join(dir, 'film.html');
  if (existsSync(file)) { console.error(`There is a film at ${file} already.`); process.exit(1); }
  const to = relative(dir, home).split(sep).join('/') || '.';
  mkdirSync(dir, { recursive: true });
  writeFileSync(file, `<!doctype html>
<html>
<meta charset="utf-8">
<title>A film</title>
<style>html, body { margin: 0; background: #000; overflow: hidden; }</style>
<div id="stage"></div>
<script src="${to}/lib/throughline.js"></script>
<script src="${to}/acts/prompt.js"></script>
<script src="${to}/acts/candles.js"></script>
<script src="${to}/acts/wordmark.js"></script>
<script>
  // One row per act. \`handoff\` sits on the later act and says how the thread comes in from the one before.
  TL.mount(TL.film({
    width: 1920, height: 1080, fps: 30, tail: 1,
    thread: { color: '#ff5b2e' },
    acts: [
      { use: 'prompt', dur: 3.2, props: { text: 'Say what the film is about' } },
      { use: 'candles', dur: 4.2, handoff: { dur: 1.2, scale: 0.7, turn: -4 } },
      { use: 'wordmark', dur: 3.6, handoff: { via: 'frame', dur: 1.1, scale: 2.2, turn: 4 } },
    ],
  }), document.getElementById('stage'));
</script>
`);
  const shown = relative(process.cwd(), file) || file;
  console.log(`${shown}\n\n  open it in a browser with ?play after the address, then:\n  vibing-video stills ${shown} --handoffs\n  vibing-video check  ${shown}\n  vibing-video render ${shown} --out film.mp4`);
} else if (Object.hasOwn(TOOLS, name)) {
  const args = [...rest];
  if (name === 'serve' && !args.includes('--root')) args.push('--root', process.cwd());
  const run = spawnSync(process.execPath, [join(home, 'tools', `${name}.mjs`), ...args], { stdio: 'inherit' });
  process.exit(run.status ?? 1);
} else {
  const say = name && name !== 'help' && name !== '--help' && name !== '-h' ? console.error : console.log;
  if (say === console.error) say(`vibing-video: no tool called "${name}"\n`);
  say('usage: vibing-video <tool> [film.html] [options]\n');
  say(`  ${'new'.padEnd(7)} a folder with a film.html of three acts, to start from`);
  for (const [tool, what] of Object.entries(TOOLS)) say(`  ${tool.padEnd(7)} ${what}`);
  process.exit(say === console.error ? 2 : 0);
}

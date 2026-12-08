# Changelog

What changed and why is told at length, in Chinese, in the sections of `README.md` named below.

## 0.5.3 — 2026-12-08

The first version on npm: <https://www.npmjs.com/package/vibing-video>.

- **An installed Chrome draws WebGL in software too (`--use-angle=swiftshader-webgl`)**, on SwiftShader as the
  headless shell does. The first run of 0.5.2 on GitHub's runner, whose graphics card is a virtual one, failed one
  test because a page got no WebGL 2 context at all; the same test had passed on the run before. With 2-D canvases
  already in software since 0.5.1, only putting the layers together is left to the card. It costs time in 3D films:
  a check of `films/three` went from 54 s to 62 s here, `films/mixed` from 60 s to 86 s.
- The READMEs link to the latest release for the rendered films.

## 0.5.2 — 2026-12-08

Published: the sample films playing at https://jasonyeyuhe.github.io/vibing-video/, and the five rendered films attached to
the [release on GitHub](https://github.com/JasonYeYuhe/vibing-video/releases/tag/v0.5.2). The package was made ready for npm.

- **Fixed: `vibing-video acts` with options looked in the wrong folder.** `vibing-video acts --out sheet.png` took
  the value of `--out` for a file named on the command line, so it did not fall back to the package's own acts, and
  looked for `acts/` in the folder it was run in. Found by installing the packed package into an empty folder and
  using it. `tools/acts.mjs` itself now defaults to the shelf next to it, wherever it is run from.
- `package.json` is no longer private; its homepage is the page of sample films.

## 0.5.1 — 2026-12-08

What the first full run on GitHub's machine found (README: 「0.5.1：公开当天 CI 找到的一处」).

- **An installed Chrome draws 2-D canvases in software (`--disable-accelerated-2d-canvas`).** On a busy machine its
  accelerated canvas did not round the edge of a letter the same way twice: the same instant came out 1/255
  different in up to 174 pixels, and `repeat` failed now and then. The headless shell, which has no card to use,
  was never seen to. Turning the card off altogether (`--disable-gpu`) cured it too, but made the tests several times slower;
  WebGL stays on the card.
- **`repeat` lets a shade pass, and lists it.** Two shots of an instant that differ by at most 2 of 255 in at most
  0.1 % of the picture count as the same. The canvas switch removes the likely source, but that could not be shown
  side by side with the card under the same load afterwards; this keeps rounding of that kind, from
  wherever it comes, from failing a film. An act that remembers what it drew differs by far more.
- **`repeat` says what was not the same**: which instants, how many pixels, by how much at most, and in what box.
  It used to give a count and nothing else.
- **`repeat` is tested against an act that must fail it**, one that remembers how often it was drawn. It was the one
  question of the five that had never been shown to see anything.
- **Fixed: a tool could stay alive after it had finished.** An installed Chrome leaves helpers behind (its crash
  handler, its updater) that held on to the pipes between the tool and the browser. They are closed with the browser.
  Removing the browser's profile folder is retried for a moment, for a helper still writing in it.

## 0.5.0 — 2026-12-08

The five things the 0.4.1 review got right and 0.4.1 left alone, and four more ways into an act (README: 「0.5：把审阅里剩下的做完」).

- **Four more handoffs.** `curtain` (the thread stretches into a bar across the frame and the bar parts), `trace` (the
  path the thread flew stays, and widens into the next act), `pass` (the thread comes at the lens, fills the frame, and
  the next act is there when it has gone by), `flip` (the picture turns over about a hinge through the thread). With
  `iris`, `frame` and `pan` that makes seven, plus `flood`. A fifth sample film, `films/turns`, uses one of each.
- **WebGL acts give their context back when off stage.** A browser keeps 16 WebGL contexts on a page; a film could
  hold no more WebGL acts than that. Now at most six are alive at a time (`keep`), and an act is set up again when it
  is next on show. A film of twenty WebGL acts draws every one.
- **A turned HTML node as the thread is measured as itself**, not as the upright box around it.
- **Motion blur: up to 64 exposures a frame** (it was 24), so a thin fast edge is a smear and not a row of strands.
- **`check` looks for small things under a fast camera too.** An interval too fast to be calm is redrawn as the camera
  at its end saw it, and looked through like a calm one. Films say what their camera is (`probe().lens`) and how far
  things move inside their acts (`inner()`); `--no-steady` gives the old behaviour.
- **`tools/read.mjs`: can the words be read?** Every line of text in a film, with its size on screen, how long it can
  be read, its contrast, and whether it is cut off at the edge of the frame.
- **Fixed, found by the checker in the new film:** an HTML thread was measured while its act was still turned for a
  flip, and drawn a few hundred pixels from where the film said it was.
- Films hold their last frame (`tail`); pale captions in the sample acts were given enough contrast to read.
- The tests are run as `node --test test/*.test.mjs`: `node --test test/` does not work on Node 22, the oldest
  version this asks for.
- One command for all the tools (`vibing-video check film.html`), `vibing-video new` for a film to start from,
  `serve --root`, and `index.html`: the sample films, playing in the browser.

## 0.4.1 — 2026-12-07

A review by another model, every point of it turned into a runnable case first (README: 「0.4.1：请 Gemini 4 Carbon 审了一遍」).
Found and fixed: a whole-frame step too faint for the per-pixel threshold, a small pop hidden behind bigger moving
things, a pop in two halves, a hidden speed limit in the jump test, a control that could not fail the pop test, and
films with more than 16 WebGL acts breaking without a word.

## 0.4.0

Four ways into an act instead of one (`iris`, `frame`, `pan`, `flood`); the checker's `local` question (pops and
flickers of small things); acts that describe themselves (`about`, `props`, `cues`) and a catalogue made from that;
cue sheets for sound.

## 0.3.0 and before

The thread, the camera that rides on it, acts made of canvas, HTML, WebGL and Three.js under one contract, the
renderer with real motion blur, and the checker with its slideshow control.

# Changelog

What changed and why is told at length, in Chinese, in the sections of `README.md` named below.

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

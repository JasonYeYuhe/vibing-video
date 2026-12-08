# Vibing Video

Short motion films in one take. Effects are interchangeable **acts**; one shape, the **thread**, is handed from each
act to the next, and the camera rides on it. Nothing is swapped for something else, so there is nothing to cut. A
checker measures whether that is true of a given film: whether anything jumps, pops or flickers.

This is the short English overview. The full account (contracts, every parameter, what was measured and what is
not done) is in Chinese in [README.md](README.md); the order of work for an agent is in [SKILL.md](SKILL.md).

The engine inside is called throughline (`lib/throughline.js`, the `TL` global, `window.throughline` on a film's page).

## See it

The sample films are web pages, drawn frame by frame in the browser:

They play at <https://jasonyeyuhe.github.io/vibing-video/>, or from a clone:

```bash
node tools/serve.mjs          # then open http://localhost:4173/
```

`index.html` plays the five of them, each next to its own slideshow version (the control, see below). The rendered
mp4s are attached to the [latest release](https://github.com/JasonYeYuhe/vibing-video/releases/latest).

## Run it

The package is on npm as [`vibing-video`](https://www.npmjs.com/package/vibing-video).

Node 22 or later, ffmpeg, and any Chrome or Chromium. Nothing else.

In a folder of your own:

```bash
npm install vibing-video
npx vibing-video new my-film                  # a film of three acts; its scripts point into node_modules
npx vibing-video check my-film/film.html
```

Install first: a film started by a bare `npx vibing-video new` points into npx's cache, and stops opening when the
cache is cleared.

In a clone of this repository nothing needs installing:

```bash
node tools/acts.mjs                                   # the acts on the shelf, and a sheet of stills
node tools/stills.mjs films/turns/film.html --handoffs   # eight frames across every handoff
node tools/check.mjs  films/turns/film.html           # is it one take?
node tools/check.mjs  films/turns/film.html --control # the same film as a slideshow: every swap must be found
node tools/read.mjs   films/turns/film.html           # can the words be read?
node tools/render.mjs films/turns/film.html --out out/turns.mp4   # 1080p30 with motion blur (--final: 4K60)
node tools/cues.mjs   films/turns/film.html           # the instants a sound could sit on
node --test test/*.test.mjs                           # the tests; most of the time goes to the ones that start Chrome
```

`bin/vibing-video.mjs` is the same tools under one name (`vibing-video check film.html`), and
`vibing-video new my-film` writes a film of three acts to start from.

## How it works

- **A film is a pure function of time.** Give it a time, get a frame, whatever was drawn before. Preview, stills,
  motion blur and the checker all stand on that.
- **An act is one effect under one contract.** It lives in its own coordinates and answers three questions: what is
  drawn at this instant, where the thread is, what the camera should frame. An act can be a 2-D canvas, HTML and
  CSS, WebGL written by hand, or a Three.js scene; the kinds mix freely in one film and share one camera.
- **The thread is the only shape that runs through the whole film**: a caret in one act, a knob in the next, the
  newest candle of a chart, the dot of an i. The core draws it; acts never do.
- **A handoff passes the thread on.** The next act is placed in the world where the thread enters it and comes into
  the picture from the thread. The camera is anchored to the thread, so the thread cannot leave the frame.

| `via` | what happens | what it says |
|---|---|---|
| `iris` | a circle opens from the thread | the next act was inside the thread, or around it |
| `frame` | the thread's own outline opens into the frame | the thread was a window all along |
| `pan` | both acts lie side by side in the world; the camera moves across | the next act is beside this one |
| `curtain` | the thread stretches into a bar across the frame, and the bar parts | the same place, opened |
| `trace` | the path the thread flew stays as a line, and the line widens | the next act is made of what the thread did |
| `pass` | the thread comes at the lens, fills the frame, and has gone by | a jump ahead without stopping |
| `flip` | the picture turns over about a hinge through the thread | the next act is the back of this one |
| `flood` (with `iris`) | the thread's colour takes the screen first | full stop: once a film |

- **The checker measures whether anything is replaced.** A real move gets smaller the closer you look in time; a
  swap does not. So every interval between two frames is halved again and again, down to about a millionth of a
  second. It asks this of the film's own account of itself (`model`), of the screenshots alone (`picture`), and of
  every small patch that changes (`local`: pops and flickers), and checks that the thread stays in frame and that
  a frame is the same when drawn again. Under a fast camera the pictures are first redrawn as one camera saw them.
- **Every film carries its own control.** `?mode=slides` is the same film as a slideshow, with one small mark
  switched on in a corner of every act. `--control` passes only when every swap is found twice and every mark is
  found. A checker that cannot fail the slideshow has no business passing the film.
- **The renderer does real motion blur**: as many exposures per frame as the motion needs (up to 64), averaged in
  linear light.

## What it does not do

No sound (there is a cue sheet, nothing is synthesised). The acts are laid out for 16:9. 2-D canvases and 3D are drawn in
software (an installed Chrome is told to, as the headless shell must), which makes heavy 3D scenes slow; a graphics
card under load once drew the same instant two ways, and once gave a page no WebGL at all. System fonts, so type differs between machines;
it has been run on one Mac. Seven demo acts, written for the sample films. The checker does not judge rhythm or
taste, and says where its eyes end: things smaller than about a dozen pixels, fainter than about a sixth of full
contrast, or inside a region an act has declared to change in steps. The full list is under 「还没做的」 in
[README.md](README.md).

## Where the ideas come from

Two projects were read for their ideas, and none of their code, documents, assets or tuned numbers were used:
[vibe-motion/skills](https://github.com/vibe-motion/skills) (effects as small, parameterised, directly callable
units; that repository has no licence) and [feitangyuan/onetake](https://github.com/feitangyuan/onetake) (something
must carry across every transition, continuity should be measured, motion blur from several exposures; PolyForm
Noncommercial). The thread-and-act contract, the camera anchored to the thread, telling a fast move from a swap by
halving time, the slideshow control, and one camera shared by canvas, HTML and WebGL are this project's own.

## Licence

MIT, see `LICENSE`. `vendor/three/` is Three.js (MIT, its licence is beside it).

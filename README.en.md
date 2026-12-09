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

`index.html` plays the six of them, each next to its own slideshow version (the control, see below). The page is
silent; the rendered mp4s, `films/sound` with its sound, are attached to the
[latest release](https://github.com/JasonYeYuhe/vibing-video/releases/latest).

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
node tools/mix.mjs    films/sound/film.html --out out/sound.wav           # mix the film's score, and say what is wrong with it
node tools/render.mjs films/sound/film.html --sound --out out/sound.mp4   # render with the mix laid in
node tools/music.mjs  films/sound/music/bed.m4a       # a song's tempo, beats and bar lines (--click to check by ear)
node tools/sources.mjs films/sound/film.html          # every outside file the film uses, and its licence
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
  linear light. What an act declares to change in steps (a counter) is taken from one exposure, so it stays sharp.
- **Sound hangs on the film's own events.** `cues()` lists them (a key typed, a landing, every handoff's leaving
  and arriving); a film's `sound` puts files on them by kind, over music that can start on its own first bar line.
  Change an act and the sound moves with it. `mix` measures what a laptop speaker hides: one sound repeated so fast
  it turns into a pitch, a sound buried under the rest, the peak, loudness (BS.1770), and how far each handoff lands
  from a bar line. With `tempo` on a film, acts and handoffs can be measured in bars and beats.
- **Captions are part of the film.** SRT, WebVTT or a list; the core sets them above every act and can underline the
  word being said. An act can end when a line ends (`through`). A `dub` (the same film in another voice or
  language) warps the film so each line falls where the dub says it; the tools see the film as warped, so check,
  read, mix and render need nothing new. `read` flags text that sits under a caption or under a zone a platform
  will cover, and text that moves while it is being read.

## What it does not do

No library of sounds: the sample film's sounds are made from sine waves and noise, and sound you bring is yours to
list in `sources.json`. The beat finder has only been tried on synthesised songs. The mix is not compressed or
limited. The page plays silent; sound is in what `mix` and `render --sound` write. The acts are laid out for 16:9. 2-D canvases and 3D are drawn in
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

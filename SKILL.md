---
name: vibing-video
description: Make a short motion film (10–30 s) as one continuous take, with sound and captions. Effects are interchangeable acts; one shape, the thread, is handed from each act to the next (through an iris, a frame, a pan, a curtain, a trace, a pass or a flip) and the camera rides on it. Sounds hang on the film's own events and acts can be measured in bars. A checker measures whether anything jumps, pops or flickers, a second tool whether the words can be read, a third whether every sound can be heard. Use for launch films, product teasers, feature intros, and for fixing a motion video that feels like a slideshow.
license: MIT
---

# Vibing Video

A film here is a row of **acts** and one **thread**. Every act holds the thread for a while (as its caret, its
moving dot, the bar being drawn) and then hands it on. The next act is placed in the world where the thread
enters it, and comes into the picture from the thread. Nothing is ever swapped for something else, so there is
nothing to cut.

The engine is called throughline (`lib/throughline.js`, the `TL` global, `window.throughline` on a film's page).
Read `README.md` for the contracts and the handoff parameters. This file is the order of work.

## 1 · Say what the film is, in three lines

Before any act is chosen, write these and show them to the user:

- **It says:** one sentence a viewer could repeat afterwards.
- **What carries:** the thread, as one thing with one colour that the eye can follow from the first second to
  the last. Name it for every act (*in this act the thread is the …*): a caret, a dot on a map, the newest bar of a
  chart, a knob, an underline, the dot of an i. If you cannot say what it is in some act, that act does not belong
  in this film yet. Change the act or change the thread.
- **What is still:** where the film rests. At least one stretch in which the camera and the thread do nothing and
  the viewer reads. A film with no rest has no emphasis either.

## 2 · The beat sheet

One row per act. Show it to the user before writing code; it is much cheaper to change than a film.

| act | seconds | the thread is | the one thing that happens | it leaves as | way into the next act, and why that way |
|---|---|---|---|---|---|

One thing happens per act. If a row needs "and then", it is two acts or one act too long.

## 3 · Use an act, or write one

```bash
node tools/acts.mjs            # what is on the shelf: what each act is, the props it takes, a sheet of stills
```

Every act says what it takes (`props`, with defaults). A prop the act does not list is refused by name, so a
misspelt one cannot be silently ignored. `out/acts/<name>.html` is each act alone: a film of one act that
`stills`, `check` and `render` open like any other, which is the quickest way to try an act before it is in a film.

To write a new act, pick what it is made of, then follow the contract in `README.md`:

| kind | made of | reach for it when | example |
|---|---|---|---|
| `2d` (default) | a 2-D canvas | shapes, charts, type you place yourself; sharp at every zoom | `acts/candles.js` |
| `dom` | HTML and CSS | real text layout, UI, CSS effects (blur, 3-D transforms, gradients), CSS animations | `acts/panel.js` |
| `gl` | WebGL 2, written by hand | particles, shaders, thousands of instances | `acts/field.js` |
| `gl` with Three.js | a Three.js scene on the same canvas | a lit scene of objects: meshes, materials, shadows | `acts/clay.js` |

The rules are the same for all of them:

- `draw`, `thread` and `focus` are pure functions of local time `u`. No `Math.random()` (use `kit.rng(seed)`),
  no clock, no state kept between calls. Anything simulated is computed once in `setup`.
- Hold the first pose for `u < 0` and the last pose for `u > dur`: the act is on screen during its handoffs.
- Never draw the thread. Return its shape from `thread` and let the core draw it.
- The thread moves continuously. If something would make it step (a typed character, the next bar), slide it
  there over a few hundredths of a second instead.
- **Nothing is switched on.** Whatever appears grows, slides or fades in over at least a few frames, or comes out
  from behind something. A ring that is simply there at full strength the instant something lands is a pop, and
  `check` will say so. The only things allowed to change at once are things that are discrete by nature (a digit
  ticking over): say where they are with `steps`, and keep that box tight.
- Give the act a reason for the thread to be where it leaves: a landing, a send, a last bar. The handoff starts
  from that moment.
- Say what the act is: `about` (one sentence, with what the thread is), `props` (every one it reads, with its
  default and a note), and `cues` (the instants in it that a sound could sit on).
- Fit what you are given. An act that is handed a longer text or a shorter time still finishes what it does
  (`acts/prompt.js` types faster rather than be cut off mid-word).

And a few that belong to one kind:

- `dom`: build the nodes in `setup`, set them to time `u` in `draw`. CSS animations and Web Animations inside the
  act are paused and moved to `u` by the film, so an entrance can be plain CSS with `animation-fill-mode: both`.
  No CSS transitions, no timers, no iframes. `thread` may return a node: the film measures where the browser put
  it. Leave that node invisible (`opacity: 0`); the film draws the thread on top of it.
- `gl`: project the scene onto the act's box with your own camera, then multiply by `env.lens`
  (`gl_Position = lens · projection · view · model`). Give `thread` the same projection (`TL.M4.toBox`), and
  `motion(state, u0, u1)` if your camera moves, or a moving camera will strobe instead of blur. The film draws the
  thread flat, on top of the canvas: keep the thread in front of the scene, not behind parts of it.
- Three.js: `import { THREE, threeStage } from '../lib/throughline-three.js'`. `threeStage(info, { fov, near, far })`
  gives a renderer on the act's canvas and a camera; pose everything from `u` and call `stage.render(scene, env)`
  (never `renderer.render`, never `camera.updateProjectionMatrix()`); `stage.toBox(point)` is where a point of the
  scene is in the box, for `thread`. No `THREE.Clock`, no `mixer.update(delta)` (use `mixer.setTime(u)`). Do not
  draw the thread's object: let it cast a shadow or carry a light instead. Anything flat lying on another surface
  must not depend on the depth test (`depthTest: false` and a `renderOrder` just after that surface).
  The act is an ES module, so the film imports it and calls `TL.mount` from `<script type="module">`
  (copy `films/three/film.html`), and a person previews it with `node tools/serve.mjs`, not by double-click.
- p5 and other libraries that make a canvas of their own should fit inside a `dom` act. That is not tested here.

## 4 · Compose: choose each way in for what the two acts are to each other

`handoff.via` on the later act. Pick by the relation between the two acts, not for variety's sake:

| way in | what it says | use it when | take care |
|---|---|---|---|
| `iris` (default) | the next act was **inside** the thread (`scale` < 1, the camera dives) or **around** it (`scale` > 1, it pulls back) | the acts differ in scale: a city inside a dot, a word around a bar | with `scale: 1` it is only a wipe: give it a scale |
| `frame` | the thread **was a window** all along | the thread is a rectangle when it leaves: a bar, a card, a caret, a candle | a round thread makes a frame that looks like a clumsy iris |
| `pan` | the next act is **beside** this one | the two stand on the same ground (same `bg`, same lattice) at about the same size | grounds that differ show the seam as a straight edge: sometimes wanted, never by accident |
| `iris` with `flood: 1` | **full stop.** The thread's colour takes the screen and the next act opens through it | the biggest change of subject in the film | once a film. It is the loudest thing here |
| `curtain` | this is **the same place, opened**: the thread stretches into a bar across the frame and the bar parts | the two acts are about one thing at one scale: a prompt and what it asked for, a title and what is under it. Best when the thread leaves long and thin (a caret, an underline, a bar) | `toward` sets which way it parts (0: an upright bar that parts sideways); by default the bar runs along the thread's longer side. A round thread has to become a bar first, and that reads as a wipe |
| `trace` | the next act is **made of what the thread just did**: the path it flew stays as a line, and the line widens | the thread flies somewhere (`travel`, with `arc`) and the path means something: a route, a stroke, a trend | without `travel` there is no path and it is an iris. The opening has the shape of the path, so keep the path simple |
| `pass` | **a jump ahead, without stopping**: the thread comes at the lens, fills the frame, and the next act is there when it has gone by | time or place skips and the film should not pause for it | the thread's colour fills the frame for an instant, as a flood does: not next to a flood, and not twice in a row |
| `flip` | the next act is **the back of this one**: the picture turns over about a hinge through the thread | two sides of one thing: the settings and what they make, a card and its reverse | the stage shows around the turning picture, so give the film a `bg` on purpose. `check` cannot hold a turning picture steady: during a flip only the cut test is asked |

`scale`, `turn`, `travel`, `arc` and `dur` work with every one of them. Three handoffs made the same way in a row
read as a pattern (`check` says so, without failing the film); so do three with the same numbers. Vary act
lengths too. Copy `films/styles/film.html` (pan, flood, frame), `films/turns/film.html` (curtain, flip, trace, pass),
`films/demo/film.html` (all 2-D, three irises), `films/mixed/film.html` (HTML → WebGL → 2-D) or
`films/three/film.html` (2-D → Three.js → 2-D). Give a film `tail: 1` so it holds its last frame a second: the last
line needs the time to be read.

## 5 · Look, then check, then render

```bash
node tools/stills.mjs film.html --handoffs      # eight frames across every handoff
node tools/check.mjs  film.html                 # must end with "One take."
node tools/check.mjs  film.html --control       # the slideshow version of the same film: every swap must be found
node tools/read.mjs   film.html                 # every line of text: its size, how long it can be read, its contrast
node tools/render.mjs film.html --out draft.mp4 # 1080p30 with motion blur
node tools/cues.mjs   film.html                 # the instants a sound could sit on, with frame numbers
node tools/mix.mjs    film.html --out mix.wav   # mix the film's score and say what is wrong with it
node tools/render.mjs film.html --sound --out draft.mp4   # with the mix laid in
node tools/sources.mjs film.html                # every outside file, its source and licence
```

Read the handoff sheet yourself: in each row, can you see where the new act comes from? Run `--control` once for
every new film. The control is the film as a slideshow, with one small mark switched on in a corner of every act.
It passes only when every swap is found twice, by the film's own account and in the picture, and every mark is
found as a pop; where one is missed, a pass on the real film says nothing about that handoff or that act.

When `check` reports a pop or a flicker it gives the time and the box. Look at that frame and the ones on both
sides (`stills --times`). Fix the act so the thing arrives instead of appearing. Declare `steps` only for what is
discrete by nature; do not use it to quiet the checker (it says so when the boxes cover more than a tenth of the
picture).

`read` lists every line of text in the film and flags five things: `brief` (on screen for less time than it takes
to read), `moving` (never still for as long as it takes to read), `faint` (contrast under 3), `cut off` (partly out
of the frame outside a handoff) and `covered` (under a caption, or under a zone a platform will lay its buttons
over: put those on the film as `covered`, or pass `--cover`). Fix what it flags
unless the line is meant to go unread, like a placeholder that is typed over; then leave the flag standing and say
so. It never fails a film unless asked to (`--strict`).

A film may hold any number of WebGL acts. Only a few have a context at a time (six; `keep` on the film changes
it), so an act's `setup` runs again when it comes back on show: one more reason for `setup` to be pure. Whatever
must be let go before its context is (a renderer) is registered with `info.release(fn)`; `threeStage` does that.

**Sound.** If the film has music, map it first (`tools/music.mjs song.m4a --out song.map.json`) and read its
warnings; give the film the song's `tempo` and measure acts and handoffs in bars and beats, so that landings fall on
bar lines. Hang sounds on cues by kind in the film's `sound`, never on times. Then run `mix` and fix what it names:
`lockstep` (spread the hits or give the rule a `min`), `buried` (raise that sound or lower what is under it), a
peak that keeps the loudness target out of reach (it names the second and the sound). Every file the film plays must
be in `sources.json` with its licence; `sources --strict` fails otherwise. Never download a sound, a song or a font
without asking the user, and say where it came from.

**Captions.** Put the lines on the film as `captions` (SRT or WebVTT); let acts that wait on a line end `through` it.
For another language, give the new track as `dub` instead of writing a second film. Then `read` the film once more:
captions are a class of their own and are held to the same rules.

Render `--final` (4K, 60 fps) only after the user has accepted the draft. It is roughly an order of magnitude
slower per second of film.

## 6 · Say what was and was not verified

`check` answers: does anything jump, is any part of the picture switched at once, does anything flicker, is the
thread always there, is a frame the same when it is drawn again, does the picture depend on anything but the time.
`mix` answers whether every sound can be heard as itself and how loud the whole is; it does not judge whether the
sounds suit the film. `read` answers whether the words are big enough,
there long enough and dark enough. Neither judges rhythm, taste, or whether the film says anything.

Where `check` stops seeing: under a fast camera it first redraws the pictures as one camera saw them, and it gives
that up during a flip, when the camera zooms by more than a fifth in one frame, and while an act's own declared
`motion` is fast; those intervals get only the cut test, and the `local` line says how many there were. It does
not see a thing smaller than roughly a dozen pixels across at 1080p or fainter than about a sixth of full
contrast, and does not judge what happens inside a `steps` box. So after rendering, pull frames out of the video
and look at them, far objects and handoffs first. Report the output of both tools as it is, flags included, and
show the user the draft for everything else.

## Not there yet

No library of sounds; the sample film's are synthesised. The beat finder has been tried on synthesised songs only.
The mix is not compressed or limited. Captions are horizontal, one or two lines. The acts on the shelf are laid
out for 16:9. System fonts. Three.js is wired up (core only:
no loaders, no post-processing); p5 and Remotion are not. The thread is always drawn above an act, so a 3-D scene
cannot hide it. No morph between two shapes other than the thread's own.

<!-- Unedited answer from Gemini 4 Carbon (High), asked through the agy command line on 2026-12-07 about Vibing Video 0.4. It names itself only as "Gemini 4". What was checked against the code and what was done about it is in the README, section 0.4.1. Some of its assumptions are wrong: u is already in seconds and acts are told their duration; frames already reach ffmpeg as raw video; the shutter is already 180 degrees. -->

Model: Gemini 4

## Top 3

1. **Your halving rules test an absolute floor at a fixed depth, not continuity, and `local` freezes an Eulerian pixel mask.** Smooth motion obeys contraction ($\Delta(h/2) \approx 0.5\,\Delta(h)$) regardless of speed, whereas a jump has ratio $1.0$. Testing $\ge 6\text{ px}$ at $1/4096\text{ s}$ or $\ge 10\%$ at $1/64$ frame conflates high velocity with discontinuity, while `local`’s fixed screen-space region mask flags any fast small object that exits its own footprint in $1/64$ frame as a pop—and misses real pops masked by greedy caps (12 screenshots in `picture`, top-4 regions in `local`).
2. **`--control` never tests `local`, `thread`, or `repeat`.** In `?mode=slides`, every swap has `travel > 48 px`, so `local` skips 100% of control swaps (and `--control` doesn’t assert `local` anyway). `local` could `return true` unconditionally and pass `--control`.
3. **Keeping all act plates mounted will hit Chrome’s 16-WebGL-context eviction cliff and blow up RAM at 4K.** Virtualize the stage now so at most two active plates exist at seek time $t$, share one WebGL2 context across `'gl'` acts, and stop sending 24 PNGs per frame over CDP JSON-RPC.

---

## 1. Holes in the checker

The mathematical flaw in your halving implementation is testing $|\Delta| \ge \text{floor}$ at a fixed horizon instead of **contraction ratio** ($\max(\Delta_{\text{left}}, \Delta_{\text{right}}) / \Delta_{\text{full}} < 0.7$).

### (a) Real cuts, pops, or flickers that PASS all five legs

* **Sparse-scene cut during camera motion (`model` + `picture` + `local` gap):** `model` tracks only engine primitives (thread, camera, plate, reveal), not internal act drawing. On a dark SaaS canvas (92% `#111`), hard-swapping a central UI card changes $7\%$ of pixels ($<10\%$, passing `picture`) while a $55\text{ px/frame}$ pan disables `local`. *Change:* reproject $I(t_0)$ by the known camera delta before diffing so `local` stays active during pans. *Cheap test:* $7\%$-area shape swap mid-pan ($60\text{ px/frame}$).
* **Greedy 12-picture hijack & top-4 starvation:** In `picture`, once 12 midpoints are spent (always by level 4 if a textured background pans), you chase *only the busier half*. If a smooth pan changes $22\%$ of pixels in $[t{+}0.5, t{+}1]$ while a $14\%$ hard cut occurs at $t{+}0.1$ ($18\%$ total in $[t, t{+}0.5]$), bisection abandons the cut branch. Similarly, in `local`, 4 large smoothly sliding cards consume the "biggest 4 regions" slots, leaving a 5th-largest $30\text{-px}^2$ icon pop untested. *Change:* prioritize branches by concentration ($\max\_\text{half}/\text{parent}$), and raise top-4 to top-16 (reusing the same bisection screenshots). *Cheap test:* 4 large sliding bars + 1 smaller instant square pop on a static camera.
* **Two-step pops defeating the 50% / 25% rule (and 3-step cuts defeating `picture`):** If two touching parts of one blurred component pop on across a bisection boundary (e.g., glyph burst at $0.48\,\Delta t$ and $0.52\,\Delta t$, or z-fighting where 60% of a mesh’s triangles flip in half A and 40% in half B), $\text{quieter}/\text{busier} = 40/60 = 67\% > 25\%$, so `local` gives up. Likewise, three $8\%$-area panels popping at $0.2, 0.5, 0.8\,\Delta t$ sum to $24\%$ (triggering `picture`) but isolate to $8\% < 10\%$ at level 6. *Change:* re-segment connected components at each bisection level instead of evaluating ratios over the frozen outer mask. *Cheap test:* left and right halves of a $60\times 60$ square popping at $u=0.49$ and $u=0.51$ of one frame.
* **Low-contrast cuts & intra-frame spikes:** An instant full-screen background shift of $22/255$ (`#141414` $\to$ `#2a2a2a`) or a $+38/255$ local badge pop is glaring in dark UIs but under $24/255$ and $40/255$. Also, any defect strictly inside $(t_0, t_1)$ (e.g., the Chrome `clip-path` glitch firing at $t_0 + 0.5\,\Delta t$) has zero diff between frame endpoints $t_0, t_1$, so no leg bisects it. *Cheap test:* full-screen `#141414` $\to$ `#2a2a2a` swap; plus jittering checker sample phase by $+\phi\,\Delta t$.

### (b) Legitimate continuous motion that FAILS

* **Fast small/thin objects evacuating `local`’s fixed mask:** Suppose camera is calm (`travel = 0`), and an $8\times 80\text{ px}$ bright bar (blurred width $\sim 16\text{ px}$) sweeps inside an act at $1100\text{ px/frame}$. Between $t_0$ and $t_1$, its start and end footprints are disjoint components. `local` freezes mask $R$ at the $t_0$ position. Within the first $1/64$ frame the bar moves $17\text{ px}$, completely vacating $R$: slice 0 changes $100\%$ of $R$, slices 1–63 change $0\%$. `local` flags smooth motion as two pops. *Change:* check whether total positive flux near $R$ matches negative flux in an adjacent displaced blob (optical-flow / centroid pairing). *Cheap test:* static camera, $8\times 80\text{ px}$ bar translating smoothly at $1200\text{ px/frame}$.
* **Deep scale-dive handoffs failing `model`:** `6 px` at $1/4096\text{ s}$ is $24{,}576\text{ px/s}$. During a $100\times$ `iris` dive (`scale = 0.01`) over $0.4\text{ s}$, outer plate offsets/corners easily exceed $150{,}000\text{ px/s}$ ($>36\text{ px}$ per $1/4096\text{ s}$). *Change:* require $\max(\text{travel}(a,m), \text{travel}(m,b)) \le 0.65\,\text{travel}(a,b)$ instead of an absolute speed ceiling. *Cheap test:* `iris` dive with `scale = 0.005` over $0.35\text{ s}$.
* **Quarter-size reflow, moiré, dithering, AA shimmer & grain (`picture` / `local`):** Notice an asymmetry: `local` verifies pops against box-averaged full-size screenshots, **but `picture` trusts raw quarter-size browser screenshots**. Dense DOM text or sub-pixel-hinted code blocks under a slow $2\%$ zoom re-snap layout across $>10\%$ of a quarter-size viewport at an exact sub-frame threshold, failing `picture`. Procedural film grain (`hash(uv, u)`), video-like noise, ordered Bayer dithering, and high-frequency wireframes (moiré/strobing) violate $\Delta \to 0$ as $dt \to 0$ across $>10\%$ of pixels. *Cheap test:* full-screen `12px` monospace text zooming $1.00 \to 1.03$, and a slowly scrolling Bayer-dithered gradient.
* **Naturally discrete visuals & GPU nondeterminism:** Glyph-by-glyph typing, cursor blinks, counting digits, and spawning particles *are* genuine mathematical pops; forcing authors to wrap 300 spawning particles in `steps` boxes won't scale (require particles to scale/fade from 0 over $\ge 2$ frames; handle typing/counters via engine `kit` helpers that auto-emit tight `steps`). Uninitialized Three.js post-processing ping-pong FBOs or un-awaited image decodes fail `repeat` by $1/255$. *Cheap test:* seek `[0.8, 0.2, 0.5, 0.2]` on a Three.js `EffectComposer` bloom act.

---

## 2. Is the control strong enough?

No. `?mode=slides` only tests catastrophic simultaneous global failure (100% pixel swap + massive `travel`). It never exercises `local` (skipped because `travel > 48 px`), `thread`, `repeat`, intra-act bugs, $<10\%$ visual pops, or busy-frame masking.

Build these four mutants (`?mutant=...`), ranked by value:
1. **`patch-pop`:** Inject a $24\times 24\text{ px}$, $+60/255$ rect inside an act (both sustained and 1-frame flicker) on a calm frame *and* a fast-camera frame, without moving `thread`/`camera`. Must fail `local`.
2. **`thread-seam`:** Perturb one incoming act’s `thread(u=0)` by $+10\text{ px}$ on a sparse ($<5\%$ pixel area) scene, and teleport the thread off-screen for 1 frame mid-act. Exercises `model` and `thread` when `picture` is blind.
3. **`impure`:** Increment a hidden counter on each `seek()` that shifts one draw call by $1\text{ px}$ or $+2/255$. Must fail `repeat`.
4. **`decoy-pop`:** Fire an $11\%$ cut (and a $30\text{-px}^2$ local pop) concurrently with 5 large fast-moving decoy bars. Catches greedy-budget and top-4 regressions.

---

## 3. Architecture risks

* **What breaks first at 10+ acts & 4K60:**
  1. **WebGL context eviction:** Chrome caps active WebGL contexts at **16 per page** *(known)*; the 17th `'gl'` plate evicts act 1 (`webglcontextlost`), breaking backward seeks and `repeat`.
  2. **VRAM / SwiftShader memory:** At 4K, one RGBA layer is $33\text{ MB}$ (and a Three.js `EffectComposer` chain is $200\text{–}400\text{ MB}$). Keeping 12 promoted plates mounted across 8 parallel browsers consumes $15\text{–}30\text{ GB}$ RAM.
  3. **CSS `clip-path` over 4K WebGL + CSS zoom raster-scale pops:** CSS `clip-path: path(...)` on a full-screen 4K WebGL canvas still runs the fragment shader on 100% of 4K pixels in SwiftShader even when the iris radius is $10\text{ px}$. Also, scaling promoted DOM plates across huge ratios (`scale = 0.02 -> 1.0`) triggers Blink texture raster-scale re-snapping *(guess on exact threshold version behavior; known Blink mechanism)*, causing sudden text sharpness pops mid-dive.
  4. **DOM `thread` measurement & `<video>`:** Calling `getBoundingClientRect()` on a rotated DOM node returns its axis-aligned bounding box (corrupting `{w, h}` with rotation) and forces synchronous layout up to $24\times/\text{frame}$. `<video>.currentTime` seeks asynchronously and will deadlock or tear inside synchronous `draw()`.
  5. **Top-canvas thread:** Nothing in any act can ever occlude the thread, flattening 3D scenes.

* **Change now while cheap:** Virtualize the stage so **only the 1–2 active acts at time $t$ are mounted**; pass **one shared engine WebGL2 context/renderer** via `kit` to all `'gl'` acts; clip `'2d'` via `ctx.clip()` and `'gl'` via scissor + fragment SDF/stencil (reserve CSS `clip-path` for `'dom'`); measure DOM threads via `offsetWidth`/`offsetHeight` + local transform matrix.

---

## 4. Determinism and capture in headless Chrome

* **Known nondeterminism & hardening:**
  * *Fonts:* CoreText (macOS) vs FreeType (Linux) produces different glyph widths and DOM line wraps even with identical `.woff2` files. Ban system fonts, preload bundled `.woff2` (`await document.fonts.ready`), set `text-rendering: geometricPrecision; -webkit-font-smoothing: antialiased`, pass `--font-render-hinting=none`, and run cross-machine CI inside a pinned Linux container.
  * *SwiftShader vs GPU:* Pin `--use-gl=angle --use-angle=swiftshader` for `check` (note x86 AVX vs ARM NEON SwiftShader still differs by 1–2 LSBs on transcendentals); allow hardware Metal/Vulkan for fast renders, running `repeat` bit-exact per machine.
  * *Async decode, DPR & occlusion:* Pre-decode all images in `setup` via `await img.decode()`; pass `--force-device-scale-factor=1 --disable-renderer-backgrounding --disable-backgrounding-occluded-windows --run-all-compositor-stages-before-draw`.

* **Capture path (Known vs Measure):**
  * *Known:* `Page.captureScreenshot` is racy without deterministic frame control and round-trips **up to 24 zlib PNG encodes + base64 JSON strings + JS PNG decodes per output frame** (~$800\text{ MB}$ raw pixel traffic/frame at 4K). Because `'dom'` acts require Blink’s compositor, `gl.readPixels` / WebCodecs alone cannot capture DOM. Switch synchronization to **`HeadlessExperimental.beginFrame`** (`--deterministic-mode --disable-threaded-animation`), ditch JS PNG encoding on the output leg (pipe raw `-f rawvideo -pix_fmt rgba` straight to `ffmpeg`), and swap JS PNG decoding for native `sharp`/`libspng`. For spans without `'dom'` acts, accumulate all sub-exposures on-GPU into an `RGBA16F` WebGL2 FBO and read back **once per frame**.
  * *Need to measure / verify:* Profile wall-time split between SwiftShader raster vs PNG+base64 IPC; verify `HeadlessExperimental.beginFrame` stability in `chrome-headless-shell` vs `--headless=new` on your pinned Chrome build *(guess: `chrome-headless-shell` is markedly more reliable for `BeginFrame`)*.

---

## 5. Motion blur

* **Whole-frame time jitter fails on stills:** With full-screen screenshots, one random offset $\xi_k$ per exposure shifts the entire image together—strands remain crisp, just unevenly spaced (and boiling frame-to-frame).
* **Pure analytical per-layer blur** is $24\times$ faster for rigid `pan`s but breaks on internal 3D rotation, deforming DOM, and moving clip edges.
* **What I would do:**
  1. Ensure **180° shutter** ($0.5/\text{fps}$, not $360^\circ$) and weight exposures with a **tapered Hann/Tukey shutter window** instead of a flat box (eliminates sharp leading/trailing ghost edges).
  2. Keep the **16–24 exposure cap**, and whenever inter-exposure travel $\Delta s > 2.5\text{ px}$, convolve each exposure $I_k$ in linear light with a **1D directional box kernel of length $\|\mathbf{v}(x,y,t_k)\|\,\Delta t_{\text{sub}}$** along the exact analytical plate/camera velocity vector $\mathbf{v}$ at $t_k$. Over 24 segments, piecewise-linear tangents match curved trajectories to sub-pixel accuracy and fuse strands at near-zero cost. Raise the cap (to 48) *only* when internal `act.motion()` is high while camera velocity is near zero.

---

## 6. The act contract

* **Add now (painful later):**
  1. **`async setup(...)` + `dispose(state)`** + `kit` asset loaders (`loadImage`, `loadFont`), mandatory for pre-decoded determinism and 10+ act virtualization.
  2. **`info.duration` (seconds):** Pure normalized $u \in [0,1]$ makes a $0.25\text{ s}$ entrance stretch into a sluggish $1.0\text{ s}$ crawl when an act’s duration changes from $1.5\text{ s}$ to $6\text{ s}$.
  3. **`focus(state, u, aspect)` + required bleed/background fill:** Fixed `1600x900` boxes inside `9:16` output either expose hard plate edges when zooming out or crop horizontal headlines.
  4. **Explicit `thread` fields `{x, y, w, h, r, angle, fill}`** (matching what `frame` and `flood` already assume) and **`kit.fitText` / `kit.measureText`**.
  5. **Inward timing `beats`:** Named normalized landmarks (`{ hit: 0.4 }`) so the film timeline can time-warp $u(t)$ to voice-over timestamps.
* **Keep out:** Multiple threads (breaks unambiguous camera anchoring) and runtime act-to-act data passing (destroys `seek(t)` purity—compute shared values statically in film config `props`).
* **Over-specified:** Mandatory agent-written `motion()` (agents get analytical bounds wrong; auto-estimate via coarse pixel/transform probes when omitted) and unbounded `steps()` boxes (cap total `steps` area to $\le 8\%$ of the frame so agents cannot silence `local` with huge boxes).

---

## 7. What to build next

Ranked for **AI agents producing watchable 15–60 s product explainers**:

1. **(Missing from your list) Legibility & layout checker (`legibility` leg):** Continuity doesn't prevent white-on-white text, DOM `scrollWidth > clientWidth` overflow, overlapping labels, or headlines flashing for $0.3\text{ s}$. Fail checks on text overflow, contrast $< 4.5:1$, and dwell time $< 0.22\text{ s/word}$.
2. **Captions & voice-over timing (TTS word-timestamps driving act durations/`beats`):** Silent 45 s explainers lose viewers by second 10; VO is the structural backbone.
3. **12–15 canonical product-explainer acts:** CLI/code-diff execution, UI window + cursor zoom, prompt-to-output flow, metric counter/bar chart, architecture node graph, before/after slider, kinetic headline/CTA.
4. **9:16 and 1:1 aspect ratios:** Do before scaling the act library so `focus(state, u, aspect)` is baked in early.
5. **Synthesised sound from cues** (offline WebAudio/Node wav synth: velocity-scaled subtle whooshes + stereo ticks, ducked under VO).
6. **Faster 1080p check/render (<10 s)** via stage virtualization + raw `ffmpeg` pipe + `BeginFrame` (tightens the agent self-correction loop; **defer 4K60** until final export—nobody needs 4K for social explainers, and 60fps/4K costs $\sim 5\times$ compute).
7. **Publish as npm package + `SKILL.md`**, followed by **8. Browsable gallery page** (doubles as few-shot reference for agents).
* **Drop:** **p5 / Remotion / Lottie adapters** (Remotion drags in React/bundlers and fights `throughline`’s camera; p5 sketches mutate frame-to-frame state, breaking `seek(t)`) and **a separate "auto-director"** (the frontier coding agent reading `SKILL.md` + `acts.mjs` schemas *is* the director; encode beat/handoff rules as prompt rubrics and checker warnings).

---

## 8. Missing continuous handoff styles

* **`curtain` (thread stretches into a sliding split-screen bar):** The thread elongates along one axis into a full-frame divider and sweeps across to uncover the next act in-place. *Tells the viewer:* direct **before/after transformation** of the same subject at the same location (unlike `pan`, which moves to a neighbor).
* **`flip` (3D plane turn hinged through the thread):** The outgoing plate rotates $180^\circ$ in perspective around an axis passing through the thread, revealing the next act on its reverse face while the thread stays pinned on the hinge. *Tells the viewer:* **"under the hood"**—the mechanism behind the surface just shown.
* **`pass` (foreground silhouette wipe without stopping):** The thread rushes briefly *past* the lens (filling the screen in motion blur while camera velocity stays nonzero) and clears the opposite edge to reveal the next scene already moving. *Tells the viewer:* **time ellipsis with unbroken forward momentum** (contrasting `flood`’s full chapter stop).
* **`trace` (thread wake becomes next act’s geometry):** As outgoing elements exit frame, the path drawn by the moving thread remains pinned in world space as the axis, horizon, or wireframe from which the next act grows—no clip seam at all. *Tells the viewer:* **causal construction**—step A’s output builds step B.

---

## 9. Name

Keep **`throughline`**, drop **"Vibing Video"**—and promote **Throughline** to name the whole project. `throughline` comes directly from dramatic theory (Stanislavski’s connecting thread across scenes), fits your architecture verbatim, and reads like serious craft; its notable existing uses (NPR’s *Throughline* history podcast and communications consultancies) sit outside developer/video tooling, though the unscoped `throughline` npm name is likely taken *(guess—use a scoped `@org/throughline` package)*. By contrast, "Vibing Video" rides peak-"vibe coding" slang that increasingly signals **unverified, sloppy AI output**—the exact opposite of a pure-time engine with a five-leg mathematical continuity proof—and blurs into dozens of disposable "Vibe*" AI video wrappers.

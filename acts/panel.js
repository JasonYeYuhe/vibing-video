// panel — a settings card made of real HTML and CSS: wrapped text, sliders, a grid tilted with CSS 3-D.
// The thread is the knob of the last slider. It is dragged across, then lifts off the card.
//
// This act shows the three things an act of kind 'dom' can lean on:
//   · ordinary CSS animations (the entrance) — the film pauses them and moves them to its own clock
//   · styles set from time in draw() (the drag, the tilt, the lift)
//   · thread() returning a node — the film measures where the browser put it, entrance and all
(function () {
  const { mix, span, ease } = TL;
  const INK = '#15171c';

  TL.act('panel', {
    kind: 'dom', box: [1600, 900], dur: 3.8, bg: '#f3efe6',
    lattice: { color: INK, alpha: 0.13 },
    about: 'A settings card in real HTML and CSS. The thread is the knob of its last slider: dragged across, then lifted off the card.',
    props: {
      label: { default: 'SCENE', note: 'the small caption over the title' },
      title: { default: '给画面加一个维度', note: 'the title; it wraps as HTML does' },
      rows: { default: [['圆角', 24], ['柔化', 60]], note: 'the sliders that are already set: [name, value 0…100]' },
      live: { default: '纵深', note: 'the name of the slider the thread drags' },
      note: { default: 'CSS · preserve-3d', note: 'the caption under the grid' },
      seed: { default: 7, note: 'the heights and tones of the tiles' },
    },
    // the knob is taken, let go, and lifted off the card
    cues: s => [{ u: s.drag[0], kind: 'grab', strength: 0.5 }, { u: s.drag[1], kind: 'release', strength: 0.5 }, { u: s.lift[0], kind: 'lift', strength: 0.7 }],

    css: `
      .tl-panel { font-family: system-ui, -apple-system, "PingFang SC", "Hiragino Sans", sans-serif; color: ${INK}; }
      .tl-panel .card { position: absolute; left: 230px; top: 150px; width: 1140px; height: 600px; box-sizing: border-box;
        padding: 62px 72px; display: flex; gap: 76px; border-radius: 44px; background: #fffdf8;
        border: 1.5px solid rgba(21,23,28,.12); box-shadow: 0 28px 70px rgba(21,23,28,.16); }
      .tl-panel .left { width: 492px; flex: none; }
      .tl-panel .kicker { font: 600 19px ui-monospace, "SF Mono", Menlo, monospace; letter-spacing: 4px; color: rgba(21,23,28,.52); }
      .tl-panel .title { margin: 16px 0 40px; font-size: 50px; line-height: 1.16; font-weight: 600; letter-spacing: -.5px; }
      .tl-panel .row { display: grid; grid-template-columns: 1fr auto; row-gap: 15px; margin-top: 30px; font-size: 24px; }
      .tl-panel .name { color: rgba(21,23,28,.62); }
      .tl-panel .val { font: 500 23px ui-monospace, "SF Mono", Menlo, monospace; font-variant-numeric: tabular-nums; }
      .tl-panel .track { grid-column: 1 / -1; position: relative; height: 8px; border-radius: 4px; background: rgba(21,23,28,.1); }
      .tl-panel .fill { position: absolute; left: 0; top: 0; bottom: 0; width: calc(var(--v) * 100%); border-radius: 4px; background: ${INK}; transform-origin: 0 50%; }
      .tl-panel .dot { position: absolute; top: 50%; left: calc(var(--v) * 100%); width: 22px; height: 22px; margin: -11px; border-radius: 50%; background: ${INK}; }
      .tl-panel .knob, .tl-panel .cast { position: absolute; left: 0; top: 50%; width: 34px; height: 34px; margin: -17px; border-radius: 50%; }
      .tl-panel .knob { opacity: 0; }                     /* the film draws the thread here; this node only says where */
      .tl-panel .cast { background: ${INK}; }
      .tl-panel .view { position: relative; flex: 1; perspective: 1100px; }
      .tl-panel .grid { position: absolute; left: 50%; top: 46%; width: 354px; height: 354px; margin: -177px; display: grid;
        grid-template-columns: repeat(6, 1fr); gap: 10px; transform-style: preserve-3d; }
      .tl-panel .cell { position: relative; transform-style: preserve-3d; }
      .tl-panel .cell i { position: absolute; inset: 0; border-radius: 9px; }
      .tl-panel .sh { background: rgba(21,23,28,.24); }
      .tl-panel .note { position: absolute; left: 0; right: 0; bottom: 0; text-align: center;
        font: 500 17px ui-monospace, "SF Mono", Menlo, monospace; letter-spacing: 1px; color: rgba(21,23,28,.52); }

      /* the entrance is plain CSS */
      .tl-panel .kicker, .tl-panel .title, .tl-panel .row, .tl-panel .note { animation: tl-panel-rise .6s cubic-bezier(.2,.7,.2,1) both; animation-delay: var(--d, 0s); }
      .tl-panel .row .fill { animation: tl-panel-grow .75s cubic-bezier(.3,.7,.2,1) both; animation-delay: calc(var(--d) + .12s); }
      .tl-panel .row .dot { animation: tl-panel-slide .75s cubic-bezier(.3,.7,.2,1) both; animation-delay: calc(var(--d) + .12s); }
      .tl-panel .live .fill { animation: none; }
      .tl-panel .top { animation: tl-panel-pop .5s cubic-bezier(.2,.8,.2,1) both; animation-delay: calc(.12s + var(--i) * 14ms); }
      @keyframes tl-panel-rise { from { opacity: 0; transform: translateY(18px); } }
      @keyframes tl-panel-grow { from { transform: scaleX(0); } }
      @keyframes tl-panel-slide { from { left: 0; } }
      @keyframes tl-panel-pop { from { opacity: 0; scale: .5; } }
    `,

    setup(props, kit, { el, measure }) {
      const rnd = kit.rng(props.seed || 7);
      const rows = props.rows || [['圆角', 24], ['柔化', 60]], live = props.live || '纵深';
      const row = (name, v, i, cls = '') => `
        <div class="row ${cls}" style="--v:${v / 100};--d:${(0.16 + i * 0.09).toFixed(2)}s">
          <span class="name">${name}</span><span class="val">${v}</span>
          <div class="track"><i class="fill"></i>${cls ? '<i class="cast"></i><i class="knob"></i>' : '<i class="dot"></i>'}</div>
        </div>`;
      let cells = '';
      for (let i = 0; i < 36; i++) cells += `<div class="cell"><i class="sh"></i><i class="top" style="--i:${(i % 6) + Math.floor(i / 6)}"></i></div>`;
      el.innerHTML = `
        <div class="card">
          <div class="left">
            <div class="kicker">${props.label || 'SCENE'}</div>
            <div class="title" style="--d:.06s">${props.title || '给画面加一个维度'}</div>
            ${rows.map((r, i) => row(r[0], r[1], i)).join('')}
            ${row(live, 0, rows.length, 'live')}
          </div>
          <div class="view"><div class="grid">${cells}</div><div class="note" style="--d:.5s">${props.note || 'CSS · preserve-3d'}</div></div>
        </div>`;

      const q = sel => el.querySelector(sel), track = q('.live .track'), grid = q('.grid');
      // Where things are once the entrance has settled. The knob will fly from the end of its track to a point above the grid.
      const tr = measure(track, 60), gr = measure(grid, 60);
      const tiles = [...el.querySelectorAll('.cell')].map(c => {
        const h = 10 + 105 * rnd() ** 1.6, tone = Math.round(mix(21, 74, rnd()));
        c.lastChild.style.background = `rgb(${tone},${tone + 2},${tone + 7})`;
        return { top: c.lastChild, sh: c.firstChild, h };
      });
      // where the slider's value is printed: it counts in whole numbers
      const val = q('.live .val');
      val.textContent = '100';
      const vb = measure(val, 60);
      val.textContent = '0';
      return {
        knob: q('.knob'), cast: q('.cast'), fill: q('.live .fill'), val, grid, tiles,
        stepping: [{ x: vb.x - 70, y: vb.y - 8, w: vb.w + 84, h: vb.h + 16 }],
        width: tr.w,
        land: [gr.x + gr.w * 0.5 - tr.x, gr.y + gr.h * 0.3 - (tr.y + tr.h / 2)],   // above the grid, in the track's own coordinates
        drag: [0.8, 2.5], lift: [2.68, 3.5],
      };
    },

    thread(s) { return s.knob; },

    steps: s => s.stepping,

    focus() { return { x: 170, y: 105, w: 1260, h: 690 }; },

    draw(el, s, u) {
      const k = ease.io3(span(s.drag[0], s.drag[1], u)), up = ease.io3(span(s.lift[0], s.lift[1], u));

      // the slider
      s.fill.style.width = k * 100 + '%';
      s.val.textContent = Math.round(k * 100);

      // the knob: along the track, then off it in a bow to its place above the grid; it grows as it comes up off the card
      const x0 = s.width * k, bow = Math.sin(Math.PI * up) * 70;
      const x = mix(x0, s.land[0], up), y = mix(0, s.land[1], up) - bow, size = 1 + 0.5 * up;
      s.knob.style.transform = `translate(${x}px, ${y}px) scale(${size})`;
      // what it leaves on the card: a shadow that falls behind and softens with height
      s.cast.style.transform = `translate(${x + 10 * up}px, ${y + 34 * up}px) scale(${size})`;
      s.cast.style.opacity = up > 0 ? mix(0.3, 0.16, up) : 0;
      s.cast.style.filter = `blur(${mix(1, 13, up)}px)`;

      // the grid: depth tilts it and lifts every tile off its own shadow
      s.grid.style.transform = `rotateX(${58 * k}deg) rotateZ(${-34 * k}deg) scale(${1 - 0.08 * k})`;
      for (const c of s.tiles) {
        c.top.style.transform = `translateZ(${k * c.h}px)`;
        c.sh.style.filter = k > 0 ? `blur(${(k * c.h * 0.08).toFixed(2)}px)` : 'none';
      }
    },
  });
})();

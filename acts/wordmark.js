// wordmark — the closing lockup. The thread draws out as a rule under the word, the letters rise behind it,
// then it gathers into a dot and hops up to become the dot of the "i".
(function () {
  const { mix, span, ease, rgba, TAU } = TL;
  const PAPER = '#f3efe6';

  TL.act('wordmark', {
    box: [1600, 900], dur: 3.6, bg: '#0c0c0e',
    about: 'The closing lockup. The thread draws out as a rule under the word, gathers into a dot and hops onto the i.',
    props: {
      word: { default: 'vibing video', note: 'the word; the thread becomes the dot of its first "i"' },
      size: { default: 214, note: 'type size, in units of the box' },
      tag: { default: '', note: 'a line under the word' },
    },
    // the rule gathering, the dot leaving the ground, the dot on its mark
    cues: s => [{ u: s.gather[0], kind: 'gather', strength: 0.4 }, { u: s.hop[0], kind: 'hop', strength: 0.6 }, { u: s.hop[1], kind: 'settle', strength: 1 }],

    setup(props, kit) {
      const word = props.word || 'vibing video', size = props.size || 214, track = -size * 0.018;
      const font = `600 ${size}px system-ui, -apple-system, "Helvetica Neue", sans-serif`, width = kit.measurer(font);
      const at = word.indexOf('i');
      const shown = at < 0 ? word : word.slice(0, at) + 'ı' + word.slice(at + 1);   // dotless: the thread will be the dot
      const xs = [];
      for (let i = 0; i <= shown.length; i++) xs.push(width(shown.slice(0, i)) + track * i);
      const total = xs[shown.length] - track, x0 = 800 - total / 2, base = 470, rule = { y: base + 64, h: 10, min: 36 };
      // measure where this font really puts the dot of its "i"
      const blob = at < 0 ? null : kit.inkBlobs('i', font, size)[0];
      const dot = blob
        ? { x: x0 + xs[at] + (blob.left + blob.right) / 2, y: base + (blob.top + blob.bottom) / 2, d: ((blob.right - blob.left) + (blob.bottom - blob.top)) / 2 }
        : { x: x0 + total + 34, y: base - 16, d: 30 };
      const draw = [0.15, 1.1], run = u => total * ease.io3(span(draw[0], draw[1], u));
      // cue[i]: the moment the head of the rule passes under letter i (found once, by bisection)
      const cue = shown.split('').map((_, i) => {
        const mark = Math.max(1, (xs[i] + xs[i + 1]) / 2 - 20);
        let lo = draw[0], hi = draw[1];
        for (let j = 0; j < 32; j++) { const m = (lo + hi) / 2; if (run(m) < mark) lo = m; else hi = m; }
        return hi;
      });
      return { shown, font, size, xs, x0, base, total, rule, dot, run, cue, tag: props.tag || '', gather: [1.55, 2.05], hop: [2.05, 2.6] };
    },

    thread(s, u) {
      const r = s.rule, d = s.dot;
      if (u < s.gather[0]) {                                   // the rule runs out under the word
        const w = Math.max(r.min, s.run(u));   // it arrives as a short stub
        return { x: s.x0 + w / 2, y: r.y, w, h: r.h, r: r.h / 2 };
      }
      if (u < s.hop[0]) {                                      // … and gathers under the i
        const k = ease.io3(span(s.gather[0], s.gather[1], u));
        const l = mix(s.x0, d.x - d.d / 2, k), rt = mix(s.x0 + s.total, d.x + d.d / 2, k), h = mix(r.h, d.d, k);
        return { x: (l + rt) / 2, y: r.y, w: rt - l, h, r: h / 2 };
      }
      // the hop: up past its mark and back down onto it, stretched in flight
      const k = span(s.hop[0], s.hop[1], u), air = Math.sin(Math.PI * k);
      return {
        x: d.x + 44 * air * (1 - k), y: mix(r.y, d.y, ease.outBack(k, 2.2)),
        w: d.d * (1 - 0.22 * air), h: d.d * (1 + 0.5 * air), r: d.d,
      };
    },

    draw(ctx, s, u, env) {
      ctx.font = s.font; ctx.textBaseline = 'alphabetic'; ctx.fillStyle = PAPER;
      // each letter rises once the head of the rule has passed under it
      for (let i = 0; i < s.shown.length; i++) {
        const k = span(s.cue[i], s.cue[i] + 0.45, u);
        if (k <= 0) continue;
        ctx.globalAlpha = ease.out2(Math.min(1, k * 2.2));
        ctx.fillText(s.shown[i], s.x0 + s.xs[i], s.base + (1 - ease.out5(k)) * 78);
      }
      ctx.globalAlpha = 1;

      // landing: a ring off the dot. It starts under the dot (the film draws the thread on top) and grows out from
      // its edge — a ring that is simply there at full strength the instant the dot lands is a pop, and reads as one
      const landed = u - s.hop[1];
      if (landed > 0 && landed < 0.7) {
        const k = ease.out3(landed / 0.7);
        ctx.strokeStyle = rgba('#ff5b2e', (1 - k) ** 2); ctx.lineWidth = 3;
        ctx.beginPath(); ctx.arc(s.dot.x, s.dot.y, Math.max(1, s.dot.d / 2 - 2.5) + 62 * k, 0, TAU); ctx.stroke();
      }

      if (s.tag) {
        // as soon as the rule is drawn, while the thread is still gathering: a line of words needs its seconds
        const k = span(1.2, 1.85, u);
        if (k > 0) {
          ctx.font = '400 36px system-ui, -apple-system, "PingFang SC", "Hiragino Sans", sans-serif';
          ctx.textAlign = 'center'; ctx.letterSpacing = '6px';
          ctx.fillStyle = rgba(PAPER, 0.62 * ease.out2(k));
          ctx.fillText(s.tag, 800, s.base + 168 + (1 - ease.out5(k)) * 16);
          ctx.textAlign = 'start'; ctx.letterSpacing = '0px';
        }
      }
    },
  });
})();

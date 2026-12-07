// prompt — a line of text is typed into a field. The thread is the caret.
(function () {
  const { mix, span, ease, rgba, TAU } = TL;
  const INK = '#15171c', PAPER = '#f3efe6';

  TL.act('prompt', {
    box: [1600, 900], dur: 2.9, bg: PAPER,
    about: 'A line of text is typed into a field and sent. The thread is the caret.',
    props: {
      text: { default: 'one line through every scene', note: 'the line that is typed' },
      hint: { default: '', note: 'what the empty field says, until the first key' },
      label: { default: 'PROMPT', note: 'the small caption over the field' },
      seed: { default: 11, note: 'the rhythm of the keystrokes' },
      start: { default: 0.5, note: 'seconds before the first key' },
      pace: { default: 0.085, note: 'seconds a key, on average' },
    },
    // every key, and the send key going down
    cues: s => [...s.at.map(u => ({ u, kind: 'key', strength: 0.35 })), { u: s.press, kind: 'press', strength: 0.8 }],

    setup(props, kit, { dur }) {
      const text = props.text || 'one line through every scene';
      const font = '500 46px system-ui, -apple-system, "PingFang SC", "Hiragino Sans", sans-serif';
      const width = kit.measurer(font), rnd = kit.rng(props.seed || 11);
      // keystrokes are uneven on purpose: seeded jitter, and a breath after punctuation
      const xs = [0], at = [];
      const start = props.start ?? 0.5;
      let t = start;
      for (let i = 0; i < text.length; i++) {
        xs.push(width(text.slice(0, i + 1)));
        at.push(t);
        t += (props.pace || 0.085) * (0.65 + 0.8 * rnd()) + (/[，,。.、；;：: ]/.test(text[i]) ? 0.2 : 0);
      }
      // a line too long for the act's time is typed faster: whatever the text, it is finished and sent before the act ends
      const last = dur - 0.35;
      if (t > last) { const k = (last - start) / (t - start); for (let i = 0; i < at.length; i++) at[i] = start + (at[i] - start) * k; t = last; }
      return {
        text, font, xs, at, slide: 0.07,
        press: Math.max(t + 0.25, dur - 0.4),          // when the send key goes down
        hint: props.hint || '', label: props.label || 'PROMPT',
        bar: { x: 280, y: 384, w: 1040, h: 132 }, pad: 46,
      };
    },

    /** Whole characters on the line, and how far the newest one has slid in (0…1). */
    typed(s, u) {
      let n = 0;
      while (n < s.at.length && u >= s.at[n]) n++;
      return { n, k: n ? ease.out3(span(s.at[n - 1], s.at[n - 1] + s.slide, u)) : 1 };
    },

    thread(s, u) {
      const { n, k } = this.typed(s, u);
      const x = s.bar.x + s.pad + (n ? mix(s.xs[n - 1], s.xs[n], k) : 0);
      return { x: x + 9, y: s.bar.y + s.bar.h / 2, w: 5, h: 58, r: 2.5 };
    },

    focus() { return { x: 190, y: 170, w: 1220, h: 560 }; },

    draw(ctx, s, u, env) {
      const b = s.bar, cy = b.y + b.h / 2, { n, k } = this.typed(s, u), x0 = b.x + s.pad;
      env.lattice({ color: INK, alpha: 0.13 });

      // the field
      env.shadow(rgba(INK, 0.16), 46, 0, 22);
      ctx.fillStyle = '#fffdf8';
      ctx.beginPath(); ctx.roundRect(b.x, b.y, b.w, b.h, 34); ctx.fill();
      env.noShadow();
      ctx.lineWidth = Math.max(1.5, env.px); ctx.strokeStyle = rgba(INK, 0.14); ctx.stroke();

      ctx.font = '600 19px ui-monospace, "SF Mono", Menlo, monospace';
      ctx.textBaseline = 'alphabetic'; ctx.letterSpacing = '4px';
      ctx.fillStyle = rgba(INK, 0.52);                  // (0.42 measured 2.6 : 1 against the paper; tools/read.mjs calls under 3 faint)
      ctx.fillText(s.label, b.x + 8, b.y - 24);
      ctx.letterSpacing = '0px';

      // the text: everything settled in one run (so kerning is right), the newest character on its way in
      ctx.font = s.font; ctx.textBaseline = 'middle';
      const hint = s.hint ? 1 - span(s.at[0] - 0.12, s.at[0], u) : 0;
      if (hint > 0) { ctx.fillStyle = rgba(INK, 0.46 * hint); ctx.fillText(s.hint, x0, cy + 2); }
      const settled = k >= 1 ? n : n - 1;
      ctx.fillStyle = INK;
      if (settled > 0) ctx.fillText(s.text.slice(0, settled), x0, cy + 2);
      if (n && k < 1) {
        ctx.globalAlpha = k;
        ctx.fillText(s.text[n - 1], x0 + s.xs[n - 1], cy + 2 + (1 - k) * 10);
        ctx.globalAlpha = 1;
      }

      // the send key: goes dark once there is something to send, dips when pressed
      const d = u - s.press, dip = d < 0 ? 0 : span(0, 0.05, d) * Math.exp(-d * 9) * Math.cos(d * 21);
      const r = 36 * (1 - 0.2 * dip), bx = b.x + b.w - 66, lit = span(s.at[0], s.at[0] + 0.25, u);
      ctx.fillStyle = rgba(INK, mix(0.2, 1, lit));
      ctx.beginPath(); ctx.arc(bx, cy, r, 0, TAU); ctx.fill();
      ctx.strokeStyle = '#fffdf8'; ctx.lineWidth = 4.5; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      ctx.beginPath();
      ctx.moveTo(bx, cy + 13 * r / 36); ctx.lineTo(bx, cy - 13 * r / 36);
      ctx.moveTo(bx - 11 * r / 36, cy - 2 * r / 36); ctx.lineTo(bx, cy - 13 * r / 36); ctx.lineTo(bx + 11 * r / 36, cy - 2 * r / 36);
      ctx.stroke();
    },
  });
})();

// candles — a candlestick chart is stamped out one candle at a time. The thread is the candle being made:
// it slides to the next slot, grows from open to close, and leaves the finished candle behind in ink.
(function () {
  const { mix, span, ease, rgba } = TL;
  const INK = '#15171c', PAPER = '#f3efe6';
  const SLIDE = 0.38;       // share of each candle's slot spent travelling to it

  TL.act('candles', {
    box: [1600, 900], dur: 4.2, bg: PAPER,
    about: 'A candlestick chart drawn one candle at a time. The thread is the body of the candle being made.',
    props: {
      count: { default: 16, note: 'how many candles' },
      seed: { default: 5, note: 'the price history' },
      name: { default: 'THRD', note: 'ticker shown above the price' },
      unit: { default: '1D', note: 'interval shown beside it' },
    },
    steps: s => [{ x: s.area.x - 14, y: 150, w: 700, h: 92 }],     // the price and its change are printed to the cent
    // every candle closing; the last one is the result
    cues: s => s.at.slice(1).map((u, i) => ({ u, kind: 'close', strength: i === s.n - 1 ? 1 : 0.4 })),

    setup(props, kit, { dur }) {
      const n = props.count || 16, rnd = kit.rng(props.seed || 5), bars = [];
      let p = 100;
      for (let i = 0; i < n; i++) {
        const o = p, c = i === n - 1 ? o * 1.085 : o * (1 + (rnd() - 0.44) * 0.07);   // the last one is the result: a long green
        bars.push({ o, c, hi: Math.max(o, c) * (1 + rnd() * 0.012), lo: Math.min(o, c) * (1 - rnd() * 0.012) });
        p = c;
      }
      const min = Math.min(...bars.map(b => b.lo)), max = Math.max(...bars.map(b => b.hi)), pad = (max - min) * 0.1;
      const lo = min - pad, hi = max + pad;
      const area = { x: 170, y: 262, w: 1180, h: 430 }, step = area.w / n;
      // slots get shorter as the chart runs, then the last candle takes its time
      const share = bars.map((_, i) => (i === n - 1 ? 2.8 : mix(1.9, 0.5, ease.out2(i / (n - 2)))));
      const total = share.reduce((a, b) => a + b, 0), start = 0.3, run = dur - start - 0.8;
      const at = [];
      let t = start;
      for (const g of share) { at.push(t); t += g / total * run; }
      at.push(t);
      return {
        bars, n, area, step, at, lo, hi, bw: Math.min(30, step * 0.46),
        y: v => area.y + area.h * (1 - (v - lo) / (hi - lo)),
        name: props.name || 'THRD', unit: props.unit || '1D',
      };
    },

    /** Index of the candle being made at local time u. */
    live(s, u) { let i = 0; while (i < s.n - 1 && u >= s.at[i + 1]) i++; return i; },
    /** How far candle i has grown from open to close, 0…1 (the last one overshoots and settles). */
    grown(s, i, u) {
      const g = span(SLIDE, 1, span(s.at[i], s.at[i + 1], u));
      return i === s.n - 1 ? ease.outBack(g, 1.5) : ease.out3(g);
    },
    price(s, i, k) { const b = s.bars[i]; return mix(b.o, b.c, k); },
    body(s, i, k) {
      const y0 = s.y(s.bars[i].o), y1 = s.y(this.price(s, i, k));
      return { x: s.area.x + s.step * (i + 0.5), y: (y0 + y1) / 2, w: s.bw, h: Math.max(8, Math.abs(y1 - y0)), r: 4 };
    },

    thread(s, u) {
      const i = this.live(s, u), g = span(s.at[i], s.at[i + 1], u), cur = this.body(s, i, this.grown(s, i, u));
      if (i === 0 || g >= SLIDE) return cur;
      const prev = this.body(s, i - 1, 1), k = ease.io3(g / SLIDE);
      return { x: mix(prev.x, cur.x, k), y: mix(prev.y, cur.y, k), w: s.bw, h: mix(prev.h, cur.h, k), r: 4 };
    },

    // start close on the first candles, pull back as the chart fills
    focus(s, u) {
      const k = ease.io3(span(s.at[1], s.at[s.n - 1], u));
      return { x: mix(96, 70, k), y: mix(84, 60, k), w: mix(1010, 1460, k), h: mix(568, 821, k) };
    },

    draw(ctx, s, u, env) {
      const a = s.area, i = this.live(s, u), k = this.grown(s, i, u), now = this.price(s, i, k);
      env.lattice({ color: INK, alpha: 0.1 });

      // price lines
      ctx.font = '500 18px ui-monospace, "SF Mono", Menlo, monospace'; ctx.textBaseline = 'middle';
      ctx.lineWidth = Math.max(1, env.px);
      for (let j = 0; j <= 4; j++) {
        const v = mix(s.lo, s.hi, j / 4), y = s.y(v);
        ctx.strokeStyle = rgba(INK, j === 0 ? 0.3 : 0.09);
        ctx.beginPath(); ctx.moveTo(a.x, y); ctx.lineTo(a.x + a.w, y); ctx.stroke();
        ctx.fillStyle = rgba(INK, 0.42); ctx.fillText(v.toFixed(1), a.x + a.w + 22, y);
      }

      // finished candles in ink: solid when they closed up, hollow when they closed down
      ctx.lineWidth = 2.5; ctx.strokeStyle = INK;
      for (let j = 0; j < i; j++) {
        const b = s.bars[j], x = a.x + s.step * (j + 0.5), body = this.body(s, j, 1);
        ctx.beginPath(); ctx.moveTo(x, s.y(b.hi)); ctx.lineTo(x, s.y(b.lo)); ctx.stroke();
        ctx.fillStyle = b.c >= b.o ? INK : PAPER;
        ctx.beginPath(); ctx.roundRect(body.x - body.w / 2, body.y - body.h / 2, body.w, body.h, 4); ctx.fill(); ctx.stroke();
      }
      // the wick of the candle being made grows with its body (the body itself is the thread)
      const b = s.bars[i], x = a.x + s.step * (i + 0.5);
      if (k > 0) {
        ctx.beginPath(); ctx.moveTo(x, s.y(mix(b.o, b.hi, Math.min(1, k)))); ctx.lineTo(x, s.y(mix(b.o, b.lo, Math.min(1, k)))); ctx.stroke();
      }

      // header: name, price, change since the first open
      ctx.textBaseline = 'alphabetic';
      ctx.font = '600 20px ui-monospace, "SF Mono", Menlo, monospace'; ctx.letterSpacing = '4px';
      ctx.fillStyle = rgba(INK, 0.5);
      ctx.fillText(`${s.name} · ${s.unit}`, a.x, 138);
      ctx.letterSpacing = '0px';
      ctx.font = '600 76px system-ui, -apple-system, sans-serif'; ctx.fillStyle = INK;
      const text = now.toFixed(2);
      ctx.fillText(text, a.x - 3, 222);
      const w = ctx.measureText(text).width, change = (now / s.bars[0].o - 1) * 100;
      ctx.font = '600 30px system-ui, -apple-system, sans-serif';
      ctx.fillStyle = rgba(INK, 0.55);
      ctx.fillText(`${change >= 0 ? '+' : '−'}${Math.abs(change).toFixed(1)}%`, a.x + w + 22, 222);
    },
  });
})();

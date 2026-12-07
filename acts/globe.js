// globe — a dotted Earth turns while a route is flown from one city to another. The thread is the head of the route.
(function () {
  const { clamp, mix, span, ease, rgba, TAU } = TL;
  const D = Math.PI / 180, PAPER = '#f3efe6', ACCENT = '#ff5b2e';

  // Coarse outlines drawn by hand as [lon, lat]. They only decide which dots of the globe are land,
  // so a few degrees of error do not show. No map data is shipped or downloaded.
  const LAND = [
    // North and Central America
    [[-168, 66], [-156, 71], [-141, 70], [-125, 70], [-110, 68], [-96, 68], [-94, 62], [-93, 58], [-85, 55], [-80, 52], [-79, 56], [-77, 62], [-72, 62], [-65, 60], [-61, 56], [-56, 52], [-60, 47], [-66, 44], [-70, 42], [-74, 40], [-76, 35], [-81, 31], [-80, 26], [-82, 28], [-84, 30], [-90, 30], [-94, 29], [-97, 26], [-97, 22], [-95, 19], [-91, 19], [-90, 21], [-87, 21], [-88, 16], [-84, 15], [-83, 10], [-79, 9], [-77, 8], [-80, 7], [-85, 10], [-87, 13], [-92, 15], [-96, 16], [-105, 20], [-106, 23], [-110, 23], [-112, 28], [-115, 31], [-117, 33], [-121, 35], [-124, 40], [-124, 47], [-128, 51], [-133, 56], [-140, 60], [-148, 61], [-152, 58], [-158, 57], [-164, 55], [-161, 59], [-165, 61], [-165, 64]],
    // Greenland, Iceland
    [[-53, 65], [-50, 61], [-44, 60], [-40, 65], [-25, 70], [-20, 75], [-20, 81], [-35, 83], [-55, 82], [-68, 78], [-60, 75], [-54, 70]],
    [[-24, 65], [-14, 66], [-14, 64], [-22, 63]],
    // South America
    [[-77, 8], [-72, 12], [-63, 11], [-60, 8], [-52, 5], [-50, 0], [-44, -2], [-37, -5], [-35, -8], [-39, -14], [-40, -20], [-45, -24], [-48, -28], [-53, -34], [-57, -36], [-62, -39], [-65, -42], [-67, -46], [-69, -51], [-68, -55], [-72, -53], [-75, -50], [-74, -42], [-72, -35], [-71, -28], [-70, -18], [-76, -14], [-81, -6], [-80, -2], [-78, 2]],
    // Africa, Madagascar
    [[-17, 15], [-17, 21], [-13, 27], [-10, 30], [-6, 35], [-1, 35], [10, 37], [11, 33], [20, 32], [25, 32], [32, 31], [34, 28], [36, 22], [38, 18], [43, 12], [51, 12], [48, 5], [42, -1], [40, -10], [40, -16], [35, -22], [35, -25], [32, -29], [28, -33], [22, -34], [18, -34], [15, -27], [12, -18], [13, -10], [12, -5], [9, -1], [9, 4], [5, 5], [1, 6], [-4, 5], [-8, 4], [-12, 7], [-15, 11]],
    [[44, -25], [47, -25], [50, -16], [49, -12], [44, -17]],
    // Eurasia, clockwise from Iberia
    [[-9, 37], [-9, 43], [-2, 43], [-1, 46], [-4, 48], [1, 50], [4, 52], [8, 54], [9, 57], [6, 58], [5, 62], [12, 66], [16, 69], [25, 71], [31, 70], [41, 67], [44, 66], [55, 69], [68, 69], [72, 73], [80, 73], [105, 77], [113, 74], [130, 71], [140, 73], [160, 70], [170, 70], [180, 69], [180, 65], [177, 62], [163, 60], [162, 55], [156, 51], [156, 57], [155, 59], [143, 59], [135, 54], [141, 52], [140, 47], [133, 43], [129, 41], [129, 36], [126, 34], [126, 38], [125, 40], [121, 39], [118, 38], [122, 37], [119, 35], [122, 31], [121, 28], [117, 23], [110, 21], [108, 21], [107, 17], [109, 12], [106, 9], [105, 9], [100, 13], [99, 9], [103, 2], [104, 1], [101, 3], [98, 8], [97, 16], [94, 18], [92, 22], [89, 22], [86, 20], [80, 15], [80, 10], [77, 8], [73, 16], [72, 21], [68, 24], [62, 25], [57, 26], [52, 28], [50, 30], [48, 30], [50, 26], [56, 24], [59, 22], [55, 17], [45, 13], [43, 13], [39, 21], [35, 28], [34, 31], [36, 36], [30, 36], [27, 37], [26, 40], [24, 40], [23, 38], [22, 37], [21, 39], [19, 42], [14, 45], [12, 44], [16, 41], [18, 40], [16, 38], [15, 40], [12, 42], [10, 44], [7, 44], [3, 43], [0, 39], [-2, 37], [-5, 36]],
    // Britain, Ireland
    [[-5, 50], [1, 51], [0, 53], [-3, 56], [-2, 58], [-5, 58], [-6, 56], [-3, 54], [-5, 52]],
    [[-10, 52], [-6, 52], [-6, 55], [-9, 54]],
    // Japan
    [[130, 31], [131, 34], [135, 34], [137, 35], [140, 35], [141, 38], [141, 41], [140, 43], [142, 45], [145, 44], [143, 42], [141, 42], [140, 40], [139, 38], [136, 37], [133, 35], [130, 33]],
    // South-east Asian islands
    [[95, 5], [104, -5], [106, -6], [100, 2]],
    [[105, -7], [114, -8], [114, -7], [106, -6]],
    [[109, 1], [117, 7], [119, 1], [116, -4], [110, -3]],
    [[119, -5], [121, 1], [125, 1], [122, -4]],
    [[120, 18], [122, 18], [124, 12], [126, 7], [122, 7], [120, 13]],
    [[131, -1], [141, -3], [147, -6], [150, -10], [141, -9], [138, -8], [132, -4]],
    // Australia, New Zealand
    [[114, -22], [114, -26], [115, -34], [119, -34], [124, -33], [129, -32], [134, -33], [138, -35], [141, -38], [147, -38], [150, -37], [153, -31], [153, -25], [149, -21], [146, -19], [145, -15], [142, -11], [141, -17], [137, -16], [136, -12], [131, -12], [129, -15], [125, -14], [122, -17]],
    [[172, -34], [178, -38], [175, -42], [173, -39]],
    [[172, -41], [174, -42], [170, -46], [166, -46]],
  ];

  const vec = (lon, lat) => { const a = lon * D, b = lat * D, c = Math.cos(b); return [c * Math.sin(a), Math.sin(b), c * Math.cos(a)]; };
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const unit = a => { const l = Math.hypot(a[0], a[1], a[2]); return [a[0] / l, a[1] / l, a[2] / l]; };
  function slerp(a, b, k) {
    const w = Math.acos(clamp(dot(a, b), -1, 1)), s = Math.sin(w);
    if (s < 1e-6) return a;
    const p = Math.sin((1 - k) * w) / s, q = Math.sin(k * w) / s;
    return [a[0] * p + b[0] * q, a[1] * p + b[1] * q, a[2] * p + b[2] * q];
  }
  function inside(poly, x, y) {
    let c = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const [xi, yi] = poly[i], [xj, yj] = poly[j];
      if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) c = !c;
    }
    return c;
  }

  TL.act('globe', {
    box: [1600, 900], dur: 4.4, bg: '#090e1b',
    about: 'A flight between two cities over a turning globe. The thread is the head of the flight.',
    props: {
      from: { default: { name: 'TOKYO', at: [139.69, 35.69] }, note: 'where the flight starts: a name and [longitude, latitude]' },
      to: { default: { name: 'PARIS', at: [2.35, 48.86] }, note: 'where it lands' },
      seed: { default: 3, note: 'scatters the land dots' },
    },
    steps: () => [{ x: 100, y: 740, w: 640, h: 92 }],     // the distance counter counts in whole kilometres
    cues: s => [{ u: s.depart, kind: 'depart', strength: 0.6 }, { u: s.arrive, kind: 'arrive', strength: 0.9 }],

    setup(props, kit, { dur }) {
      const from = props.from || { name: 'TOKYO', at: [139.69, 35.69] }, to = props.to || { name: 'PARIS', at: [2.35, 48.86] };
      const a = vec(from.at[0], from.at[1]), b = vec(to.at[0], to.at[1]), rnd = kit.rng(props.seed || 3);
      const land = [];
      for (let lat = -87.5, row = 0; lat < 88; lat += 2.5, row++) {
        const n = Math.max(1, Math.round(360 * Math.cos(lat * D) / 2.5));
        for (let j = 0; j < n; j++) {
          const lon = -180 + (j + (row & 1 ? 0.5 : 0)) * 360 / n;
          if (lat < -72 || LAND.some(p => inside(p, lon, lat))) land.push(vec(lon, lat));
        }
      }
      const stars = Array.from({ length: 150 }, () => [rnd() * 1600, rnd() * 900, 0.5 + rnd() * 1.2, 0.2 + rnd() * 0.5]);
      return {
        from, to, a, b, land, stars,
        km: Math.round(Math.acos(clamp(dot(a, b), -1, 1)) * 6371),
        c: [860, 440], R: 320, lift: 0.13,
        depart: 0.35, arrive: dur - 0.8,
      };
    },

    /** How much of the route has been flown, 0…1. */
    flown(s, u) { return ease.io3(span(s.depart, s.arrive, u)); },

    /** The view at local time u: the globe turns so the head of the route stays on the near side. */
    view(s, u) {
      const c = slerp(s.a, s.b, mix(0.16, 0.8, ease.ioSine(span(0, s.arrive, u))));
      const z = unit([c[0], c[1] - 0.2, c[2]]), x = unit(cross([0, 1, 0], z));
      return { x, y: cross(z, x), z };
    },

    /** A point of the sphere (or `alt` above it) in the act's own coordinates; `near` says whether it can be seen. */
    put(s, V, v, alt = 0) {
      const k = 1 + alt, ux = dot(v, V.x) * k, uy = dot(v, V.y) * k, z = dot(v, V.z);
      return { x: s.c[0] + s.R * ux, y: s.c[1] - s.R * uy, z, near: z > 0 || ux * ux + uy * uy > 1 };
    },
    route(s, V, q) { return this.put(s, V, slerp(s.a, s.b, q), s.lift * Math.sin(Math.PI * q)); },

    thread(s, u) {
      const p = this.route(s, this.view(s, u), this.flown(s, u));
      return { x: p.x, y: p.y, w: 17, h: 17, r: 8.5 };
    },

    draw(ctx, s, u, env) {
      const V = this.view(s, u), q = this.flown(s, u), [cx, cy] = s.c, R = s.R;

      // sky
      ctx.fillStyle = '#cfdcff';
      for (const [x, y, r, a] of s.stars) { ctx.globalAlpha = a; ctx.fillRect(x, y, r, r); }
      ctx.globalAlpha = 1;
      let g = ctx.createRadialGradient(cx, cy, R * 0.94, cx, cy, R * 1.26);
      g.addColorStop(0, 'rgba(96,140,255,0.34)'); g.addColorStop(1, 'rgba(96,140,255,0)');
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(cx, cy, R * 1.26, 0, TAU); ctx.fill();

      // the body, lit from the upper left
      g = ctx.createRadialGradient(cx - R * 0.38, cy - R * 0.42, R * 0.08, cx, cy, R);
      g.addColorStop(0, '#1d2a50'); g.addColorStop(1, '#0a1022');
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(cx, cy, R, 0, TAU); ctx.fill();

      // meridians and parallels on the near side
      ctx.strokeStyle = 'rgba(150,176,255,0.13)'; ctx.lineWidth = 1.2;
      ctx.beginPath();
      const arcOf = point => {
        let pen = false;
        for (let i = 0; i <= 60; i++) {
          const p = this.put(s, V, point(i / 60));
          if (p.z > 0) { if (pen) ctx.lineTo(p.x, p.y); else ctx.moveTo(p.x, p.y); pen = true; } else pen = false;
        }
      };
      for (let lon = -180; lon < 180; lon += 30) arcOf(k => vec(lon, -90 + 180 * k));
      for (let lat = -60; lat <= 60; lat += 30) arcOf(k => vec(-180 + 360 * k, lat));
      ctx.stroke();

      // land, as dots that dim toward the limb
      const bins = [[], [], []];
      for (const v of s.land) {
        const z = dot(v, V.z);
        if (z > 0.03) bins[Math.min(2, Math.floor(z * 3))].push(dot(v, V.x), dot(v, V.y), z);
      }
      bins.forEach((b, i) => {
        ctx.fillStyle = rgba('#cfdcff', [0.3, 0.58, 0.9][i]);
        ctx.beginPath();
        for (let j = 0; j < b.length; j += 3) {
          const x = cx + R * b[j], y = cy - R * b[j + 1], r = 2.2 * (0.5 + 0.5 * b[j + 2]);
          ctx.moveTo(x + r, y); ctx.arc(x, y, r, 0, TAU);
        }
        ctx.fill();
      });

      // the way still to go, as a faint dotted arc
      ctx.fillStyle = rgba(PAPER, 0.32);
      ctx.beginPath();
      for (let i = 1; i < 60; i++) {
        const k = i / 60;
        if (k <= q + 0.01) continue;
        const p = this.route(s, V, k);
        if (p.near) { ctx.moveTo(p.x + 1.5, p.y); ctx.arc(p.x, p.y, 1.5, 0, TAU); }
      }
      ctx.fill();

      // the way flown, brightest at the head
      if (q > 0) {
        ctx.lineCap = 'round'; ctx.lineWidth = 3.4;
        env.shadow(rgba(ACCENT, 0.7), 12);
        const n = Math.max(2, Math.ceil(q * 64));
        let prev = this.route(s, V, 0);
        for (let i = 1; i <= n; i++) {
          const p = this.route(s, V, q * i / n);
          if (prev.near && p.near) {
            ctx.strokeStyle = rgba(ACCENT, mix(0.12, 1, (i / n) ** 1.6));
            ctx.beginPath(); ctx.moveTo(prev.x, prev.y); ctx.lineTo(p.x, p.y); ctx.stroke();
          }
          prev = p;
        }
        env.noShadow();
      }

      // the two cities
      ctx.font = '600 19px ui-monospace, "SF Mono", Menlo, monospace';
      ctx.textBaseline = 'middle'; ctx.letterSpacing = '3px';
      const city = (v, name, strength) => {
        const p = this.put(s, V, v);
        if (p.z <= 0.05 || strength <= 0) return p;
        ctx.strokeStyle = rgba(PAPER, 0.9 * strength); ctx.lineWidth = 2;
        ctx.beginPath(); ctx.arc(p.x, p.y, 9, 0, TAU); ctx.stroke();
        ctx.fillStyle = rgba(PAPER, 0.88 * strength);
        ctx.fillText(name, p.x + 20, p.y - 16);
        return p;
      };
      city(s.a, s.from.name, 1 - 0.65 * span(0.3, 0.7, q));
      const end = city(s.b, s.to.name, span(0.3, 0.6, q));
      ctx.letterSpacing = '0px';
      const landed = u - s.arrive;
      if (landed > 0 && landed < 0.9) {   // touchdown: one ring leaves the city
        const k = ease.out3(landed / 0.9);
        ctx.strokeStyle = rgba(ACCENT, (1 - k) ** 2); ctx.lineWidth = 3;
        ctx.beginPath(); ctx.arc(end.x, end.y, 12 + 78 * k, 0, TAU); ctx.stroke();
      }

      // the distance counter
      ctx.textBaseline = 'alphabetic';
      ctx.font = '600 19px ui-monospace, "SF Mono", Menlo, monospace'; ctx.letterSpacing = '3px';
      ctx.fillStyle = rgba(PAPER, 0.5);
      ctx.fillText(`${s.from.name} → ${s.to.name}`, 120, 736);
      ctx.letterSpacing = '0px';
      ctx.font = '500 68px system-ui, -apple-system, sans-serif';
      ctx.fillStyle = PAPER;
      const km = Math.round(q * s.km).toLocaleString('en-US');
      ctx.fillText(km, 118, 806);
      const w = ctx.measureText(km).width;
      ctx.font = '500 30px system-ui, -apple-system, sans-serif'; ctx.fillStyle = rgba(PAPER, 0.5);
      ctx.fillText('km', 118 + w + 14, 806);
    },
  });
})();

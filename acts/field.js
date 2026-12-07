// field — a plain of columns in WebGL, breathing in slow waves and lit by one light that flies across it.
// The thread is that light: its place on screen is its place in the scene, put through the act's own camera.
//
// This act shows what an act of kind 'gl' has to do:
//   · project the scene onto its box as usual, then multiply by env.lens — the film's camera does the rest
//   · give thread() the same projection, so the film knows where the light is without looking at pixels
//   · tell motion() how far the scene itself moves, so the renderer can blur a moving camera
(function () {
  const { M4, mix, span, ease, clamp, TAU } = TL;
  const BOX = [1600, 900], FOV = TL.rad(36), N = 64;

  const VERT = `#version 300 es
    precision highp float;
    layout(location = 0) in vec3 aPos;      // one column: x, z in -.5 … .5, y in 0 … 1
    layout(location = 1) in vec3 aNor;
    layout(location = 2) in vec3 aCell;     // where it stands (x, z) and a random number
    uniform mat4 uClip;
    uniform vec3 uLight;
    uniform float uTime, uFloor;
    out vec3 vAt, vNor;
    out float vUp, vSeed;
    void main() {
      vec3 p;
      if (uFloor > 0.5) { p = vec3(aPos.x * 400.0, 0.0, aPos.z * 400.0); vUp = 1.0; vSeed = 0.0; }
      else {
        vec2 c = aCell.xy, d = c - uLight.xz;
        float swell = 0.55 * sin(c.x * 0.42 + uTime * 0.9) * cos(c.y * 0.31 - uTime * 0.7) + 0.35 * sin((c.x + c.y) * 0.23 + uTime * 0.5);
        float h = (1.0 + swell) * (0.7 + 0.6 * aCell.z) + 1.1 * exp(-dot(d, d) / 6.0);   // the columns under the light reach for it
        p = vec3(c.x + aPos.x * 0.8, aPos.y * h, c.y + aPos.z * 0.8);
        vUp = aPos.y; vSeed = aCell.z;
      }
      vAt = p; vNor = aNor;
      gl_Position = uClip * vec4(p, 1.0);
    }`;

  const FRAG = `#version 300 es
    precision highp float;
    in vec3 vAt, vNor;
    in float vUp, vSeed;
    uniform vec3 uEye, uLight, uGlow, uGround;
    uniform float uFloor;
    out vec4 o;
    void main() {
      vec3 n = normalize(vNor);
      vec3 base = uFloor > 0.5 ? vec3(0.012, 0.016, 0.03) : mix(vec3(0.04, 0.055, 0.105), vec3(0.085, 0.105, 0.19), vSeed);
      float key = max(dot(n, normalize(vec3(0.35, 0.9, 0.25))), 0.0);
      vec3 l = uLight - vAt;
      float d2 = dot(l, l), lit = max(dot(n, l * inversesqrt(d2)), 0.0) / (1.0 + 0.05 * d2 * d2);   // a pool of light, not a wash
      vec3 c = base * (0.22 + 0.9 * key) * mix(0.4, 1.0, vUp) + uGlow * lit * (1.1 + 3.0 * base);
      c = pow(clamp(c, 0.0, 1.0), vec3(1.0 / 2.2));
      // distance takes everything into the ground colour, so the plain has no edge
      o = vec4(mix(c, uGround, smoothstep(13.0, 33.0, length(uEye - vAt))), 1.0);
    }`;

  function column() {
    const faces = [   // normal, then four corners counter-clockwise seen from outside
      [[0, 1, 0], [-.5, 1, .5], [.5, 1, .5], [.5, 1, -.5], [-.5, 1, -.5]],
      [[0, 0, 1], [-.5, 0, .5], [.5, 0, .5], [.5, 1, .5], [-.5, 1, .5]],
      [[0, 0, -1], [.5, 0, -.5], [-.5, 0, -.5], [-.5, 1, -.5], [.5, 1, -.5]],
      [[1, 0, 0], [.5, 0, .5], [.5, 0, -.5], [.5, 1, -.5], [.5, 1, .5]],
      [[-1, 0, 0], [-.5, 0, -.5], [-.5, 0, .5], [-.5, 1, .5], [-.5, 1, -.5]],
    ], out = [];
    for (const [n, a, b, c, d] of faces) for (const v of [a, b, c, a, c, d]) out.push(...v, ...n);
    return new Float32Array(out);
  }
  const srgb = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16) / 255);

  TL.act('field', {
    kind: 'gl', box: BOX, dur: 4.6, bg: '#0a0e19',
    about: 'A plain of columns in WebGL, breathing in slow waves. The thread is a light that flies across it.',
    props: {
      seed: { default: 5, note: 'the heights of the columns' },
      radius: { default: 0.34, note: 'the size of the light, in units of the scene' },
      glow: { default: '#ff5b2e', note: 'the colour the light casts: give it the colour of the thread' },
    },

    setup(props, kit, { gl, dur }) {
      const prog = TL.program(gl, VERT, FRAG), rnd = kit.rng(props.seed || 5);
      const vao = gl.createVertexArray();
      gl.bindVertexArray(vao);
      const mesh = column();
      gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
      gl.bufferData(gl.ARRAY_BUFFER, mesh, gl.STATIC_DRAW);
      gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 24, 0);
      gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 24, 12);
      const cells = new Float32Array(N * N * 3);
      for (let i = 0; i < N * N; i++) cells.set([(i % N) - N / 2 + 0.5, Math.floor(i / N) - N / 2 + 0.5, rnd()], i * 3);
      gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
      gl.bufferData(gl.ARRAY_BUFFER, cells, gl.STATIC_DRAW);
      gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 3, gl.FLOAT, false, 12, 0);
      gl.vertexAttribDivisor(2, 1);
      gl.bindVertexArray(null);

      const uni = {};
      for (const name of ['uClip', 'uLight', 'uTime', 'uFloor', 'uEye', 'uGlow', 'uGround']) uni[name] = gl.getUniformLocation(prog, name);
      return {
        prog, vao, uni, dur, verts: mesh.length / 6, count: N * N,
        proj: M4.persp(FOV, BOX[0] / BOX[1], 0.5, 160),
        focal: BOX[1] / 2 / Math.tan(FOV / 2),                // px in the box per unit, at depth 1
        radius: props.radius || 0.34,                         // the light's size in the scene
        glow: srgb(props.glow || '#ff5b2e').map(v => v ** 2.2),
        ground: srgb(this.bg),
      };
    },

    /** The light in the scene: it crosses the plain in a long S and climbs at the end. */
    light(s, u) {
      const k = ease.ioSine(clamp(u / s.dur)), climb = ease.io3(span(s.dur - 1.4, s.dur, u));
      return [mix(-7, 7.5, k), 4.3 + 0.35 * Math.sin(k * TAU) + 1.3 * climb, 3.2 * Math.sin(k * Math.PI * 1.5) - 1];
    },

    /** The act's own camera: it swings round the plain and closes in, keeping the light loosely in view. */
    camera(s, u) {
      const k = ease.ioSine(clamp(u / s.dur)), b = this.light(s, u);
      const yaw = mix(-0.62, 0.42, k), back = mix(19, 15.5, k);
      const at = [b[0] * 0.6, 2.3 + 0.5 * (b[1] - 4.3), b[2] * 0.6], eye = [at[0] + back * Math.sin(yaw), 8.6, at[2] + back * Math.cos(yaw)];
      return { eye, clip: M4.mul(s.proj, M4.look(eye, at)) };
    },

    thread(s, u) {
      const p = M4.toBox(this.camera(s, u).clip, this.light(s, u), BOX), size = 2 * s.radius * s.focal / p.depth;
      return { x: p.x, y: p.y, w: size, h: size };
    },

    /** How far the picture moves between two instants: a ring of points on the plain, seen through both cameras. */
    motion(s, u0, u1) {
      const a = this.camera(s, u0).clip, b = this.camera(s, u1).clip;
      let far = 0;
      for (let i = 0; i < 8; i++) {
        const p = [9 * Math.cos(i * TAU / 8), 1.5, 9 * Math.sin(i * TAU / 8)], p0 = M4.toBox(a, p, BOX), p1 = M4.toBox(b, p, BOX);
        if (p0.depth > 0 && p1.depth > 0) far = Math.max(far, Math.hypot(p1.x - p0.x, p1.y - p0.y));
      }
      return far;
    },

    draw(gl, s, u, env) {
      const cam = this.camera(s, u), u_ = s.uni;
      gl.clearColor(s.ground[0], s.ground[1], s.ground[2], 1);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.enable(gl.DEPTH_TEST);
      gl.useProgram(s.prog);
      gl.bindVertexArray(s.vao);
      gl.uniformMatrix4fv(u_.uClip, false, M4.mul(env.lens, cam.clip));   // the film's camera, after the act's own
      gl.uniform3fv(u_.uLight, this.light(s, u));
      gl.uniform3fv(u_.uEye, cam.eye);
      gl.uniform3fv(u_.uGlow, s.glow);
      gl.uniform3fv(u_.uGround, s.ground);
      gl.uniform1f(u_.uTime, u);
      gl.uniform1f(u_.uFloor, 1);
      gl.drawArrays(gl.TRIANGLES, 0, 6);                                   // the first face of the column, spread out as the floor
      gl.uniform1f(u_.uFloor, 0);
      gl.drawArraysInstanced(gl.TRIANGLES, 0, s.verts, s.count);
      gl.bindVertexArray(null);
    },
  });
})();

// clay — matte shapes on an endless sheet of paper, made with Three.js: a scene graph, stock geometries and
// materials, a light that casts shadows, fog. The thread is a ball that rolls an S between the shapes and comes
// to rest in a ring. Each shape hops and turns as the ball goes by, and takes some of its colour.
//
// This act shows what an act written with Three.js has to do. It is not much:
//   · threeStage(info) puts a THREE.WebGLRenderer on the act's canvas and gives back a camera
//   · draw() sets every object and the camera from u, then stage.render(scene, env) — never renderer.render()
//   · thread() says where the ball is with stage.toBox(), the same camera without the film's lens
//   · nothing reads a clock: no THREE.Clock, no AnimationMixer.update(delta), no Math.random()
// The film draws the thread itself, flat and on top. So the ball is in the scene only as what it does there: it
// casts a shadow and carries a light. setup() checks that no shape ever stands between the ball and the camera.
//
// An ES module: load it with <script type="module" src="…/acts/clay.js">, and mount the film from a module too.
import { THREE, threeStage } from '../lib/throughline-three.js';

const { mix, span, ease, clamp, TAU } = TL;
const BOX = [1600, 900], PAPER = '#e9e2d3', R = 0.42;                    // R: the ball's radius in the scene

// The ball's way across the table (x, z), ending in the middle of the ring.
const WAY = [[-7.2, -2.3], [-4.3, 0.9], [-1.4, -1.6], [1.7, 1.1], [4.1, -0.9], [5.5, 1.7]];

// What stands on the table. Tall things stand behind the ball's way and low things in front, seen from the camera.
const SHAPES = [
  { name: 'capsule', geo: () => new THREE.CapsuleGeometry(0.62, 1.5, 8, 28), at: [-5.9, -4.5], color: '#8fa6c9', turn: 0.5 },
  { name: 'cube', geo: () => new THREE.BoxGeometry(1.5, 1.5, 1.5), at: [-2.8, -3.6], color: '#22252c', turn: 0.25, face: 0.5 },
  { name: 'knot', geo: () => new THREE.TorusKnotGeometry(0.74, 0.27, 120, 16), at: [0.5, -4.7], color: '#f7f3ea', turn: 1 / 3, stand: Math.PI / 2 },
  { name: 'cone', geo: () => new THREE.ConeGeometry(0.95, 2.1, 48), at: [3.3, -3.2], color: '#9db5a0', turn: 0.5 },
  { name: 'gem', geo: () => new THREE.IcosahedronGeometry(0.98, 0), at: [6.6, -2.6], color: '#b9a8d6', turn: 0.4 },
  { name: 'drum', geo: () => new THREE.CylinderGeometry(0.85, 0.85, 0.5, 48), at: [-1.5, 3.1], color: '#d8c39a', turn: 0.25 },
  { name: 'pearl', geo: () => new THREE.SphereGeometry(0.55, 40, 20), at: [-6.7, 2.2], color: '#f7f3ea', turn: 0 },
  { name: 'stone', geo: () => new THREE.DodecahedronGeometry(0.6, 0), at: [2.4, 4.0], color: '#22252c', turn: 0.6 },
];

/** 0 → 1 with a short run-up, a long stretch at one speed, and a longer slowing down: how a rolled ball moves. */
function roll(k, up = 0.16, down = 0.34) {
  const all = 1 - (up + down) / 2;
  if (k < up) return k * k / (2 * up) / all;
  if (k < 1 - down) return (k - up / 2) / all;
  return (all - (1 - k) * (1 - k) / (2 * down)) / all;
}

/** Where the ball is at u. */
function ballAt(s, u, out = s.ball.position) {
  return s.way.getPointAt(roll(span(s.go[0], s.go[1], u)), out);
}

/** One shape's answer to the ball going by: how high it is off the table, how far round, how stretched. */
function hop(o, u) {
  const j = span(o.cue - 0.12, o.cue + 0.8, u), q = Math.sin(j * TAU) * (1 - j);
  return { lift: o.reach * 4 * j * (1 - j), turn: o.turn * TAU * ease.io3(j), tall: 1 + 0.2 * q * o.reach, wide: 1 - 0.09 * q * o.reach };
}

/** Put everything in the scene where it is at u — everything but the camera. */
function pose(s, u) {
  ballAt(s, u);
  s.glow.position.copy(s.ball.position).y += 0.3;               // a little above its middle: no burnt spot on the paper under it
  for (const o of s.shapes) {
    const h = hop(o, u);
    o.mesh.position.y = o.rest * h.tall + h.lift;              // squashed against the table, not about its middle
    o.mesh.rotation.y = o.face + h.turn;
    o.mesh.scale.set(h.wide, h.tall, h.wide);
  }
  // the ring opens a little to take the ball and closes round it
  const a = span(s.go[1] - 0.7, s.go[1] - 0.25, u), b = ease.outBack(span(s.go[1] - 0.25, s.go[1] + 0.3, u), 2.4);
  s.ring.scale.setScalar(1 + 0.28 * ease.io2(a) * (1 - b));
}

/** Point the camera for u: it swings a little round the table, keeps the ball loosely in view and closes in at the end. */
function aim(s, u) {
  const cam = s.stage.camera, k = ease.ioSine(clamp(u / s.dur)), close = ease.io3(span(s.dur - 2.3, s.dur - 0.15, u));
  const b = ballAt(s, u, s.tmp), follow = mix(0.22, 0.7, close);     // the whole table first, then the ring
  const yaw = mix(-0.33, 0.25, k), tilt = TL.rad(mix(41, 37, close)), back = mix(19, 16, close);
  s.at.set(0.3 + b.x * follow, 0.45, b.z * follow * 0.6 - 0.35 - 1.1 * close);
  cam.position.set(s.at.x + back * Math.sin(yaw) * Math.cos(tilt), s.at.y + back * Math.sin(tilt), s.at.z + back * Math.cos(yaw) * Math.cos(tilt));
  cam.lookAt(s.at);
  cam.updateMatrixWorld();
  return cam;
}

/** The film draws the thread over everything, so the scene must never put anything in front of the ball. Look. */
function audit(s) {
  const ray = new THREE.Raycaster(), right = new THREE.Vector3(), up = new THREE.Vector3(), to = new THREE.Vector3();
  const solids = s.shapes.map(o => o.mesh);
  for (let i = 0; i <= 80; i++) {
    const u = s.dur * i / 80, cam = aim(s, u);
    pose(s, u);
    s.scene.updateMatrixWorld();
    right.setFromMatrixColumn(cam.matrixWorld, 0); up.setFromMatrixColumn(cam.matrixWorld, 1);
    for (const [x, y] of [[0, 0], [0.85, 0], [-0.85, 0], [0, 0.85], [0, -0.85]]) {        // its middle and four points near its edge
      to.copy(s.ball.position).addScaledVector(right, x * R).addScaledVector(up, y * R);
      ray.far = cam.position.distanceTo(to);
      ray.set(cam.position, to.sub(cam.position).normalize());
      const hit = ray.intersectObjects(solids, false)[0];
      if (hit) throw new Error(`clay: at ${u.toFixed(2)} s the ${hit.object.name} is in front of the ball, and the film would draw the thread over it`);
    }
  }
}

TL.act('clay', {
  kind: 'gl', box: BOX, dur: 5.2, bg: PAPER,
  about: 'Matte shapes on a sheet of paper, in Three.js. The thread is a ball that rolls between them and comes to rest in a ring.',
  props: {
    glow: { default: '#ff5b2e', note: 'the colour of the light the ball carries: give it the colour of the thread' },
    power: { default: 6.5, note: 'how bright that light is' },
    ring: { default: '#22252c', note: 'the colour of the ring the ball stops in' },
  },
  // each shape hops as the ball goes by (nearer ones harder), and the ball comes to rest
  cues: s => [...s.shapes.map(o => ({ u: o.cue, kind: 'hop', strength: +o.reach.toFixed(2) })), { u: s.go[1], kind: 'rest', strength: 0.8 }],

  setup(props, kit, info) {
    const stage = threeStage(info, { fov: 32, near: 0.5, far: 400 });
    stage.renderer.shadowMap.enabled = true;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(PAPER);
    scene.fog = new THREE.Fog(PAPER, 17, 64);                  // far things pale into the paper

    // light: a soft sky and one sun. The sun casts the shadows.
    const SKY = 1.55, SUN = 1.95;
    const sky = new THREE.HemisphereLight('#f1f4ff', '#d9cdb6', SKY);
    const sun = new THREE.DirectionalLight('#fff3de', SUN);
    sun.position.set(-7, 13, 6);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    Object.assign(sun.shadow.camera, { left: -17, right: 17, top: 17, bottom: -17, near: 1, far: 48 });
    sun.shadow.camera.updateProjectionMatrix();
    sun.shadow.bias = -0.0006; sun.shadow.normalBias = 0.03; sun.shadow.radius = 2.5;
    scene.add(sky, sun);

    // the table: its colour is chosen so that, lit, it is exactly the paper — it has no edge and no horizon
    const lit = new THREE.Color(sky.color).multiplyScalar(SKY).add(new THREE.Color(sun.color).multiplyScalar(SUN * sun.position.y / sun.position.length())).multiplyScalar(1 / Math.PI);
    const paper = new THREE.Color(PAPER);
    const table = new THREE.Mesh(new THREE.PlaneGeometry(900, 900, 60, 60), new THREE.MeshLambertMaterial({ color: new THREE.Color(paper.r / lit.r, paper.g / lit.g, paper.b / lit.b) }));
    table.rotation.x = -Math.PI / 2;
    table.receiveShadow = true;
    table.renderOrder = -2;                                     // first the table, then what is drawn on it, then what stands on it
    scene.add(table);

    // the ball: the film draws it. Here it only casts its shadow and carries its light.
    const ball = new THREE.Mesh(new THREE.SphereGeometry(R, 32, 16), new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false }));
    ball.castShadow = true;
    const power = props.power ?? 6.5, glow = new THREE.PointLight(props.glow || '#ff5b2e', power, 7, 2);
    scene.add(ball, glow);

    const way = new THREE.CatmullRomCurve3(WAY.map(([x, z]) => new THREE.Vector3(x, R, z)), false, 'centripetal');
    const end = WAY[WAY.length - 1];
    // The ring is drawn on the paper, flat: a raised one would hide the foot of the ball as it rolls in over it.
    // It lies in the table's own plane, where a depth test cannot tell the two apart (seen from far off the ring
    // came and went from frame to frame). So it takes no part in depth: it is painted straight after the table,
    // and whatever stands in front is painted after it.
    const ring = new THREE.Mesh(new THREE.RingGeometry(1.0, 1.17, 96), new THREE.MeshLambertMaterial({ color: props.ring || '#22252c', depthTest: false, depthWrite: false }));
    ring.rotation.x = -Math.PI / 2;
    ring.position.set(end[0], 0, end[1]);
    ring.receiveShadow = true;
    ring.renderOrder = -1;
    scene.add(ring);

    const s = {
      stage, scene, ball, glow, power, ring, way, dur: info.dur,
      go: [0.3, info.dur - 0.85],                              // the ball sets off, the ball is at rest
      at: new THREE.Vector3(), tmp: new THREE.Vector3(),
    };

    s.shapes = SHAPES.map(d => {
      const geo = d.geo();
      if (d.stand) geo.rotateX(d.stand);
      geo.computeBoundingBox();
      const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color: d.color, roughness: 0.82, metalness: 0 }));
      mesh.name = d.name;
      mesh.castShadow = mesh.receiveShadow = true;
      const rest = -geo.boundingBox.min.y;                     // how high its middle is when it stands on the table
      mesh.position.set(d.at[0], rest, d.at[1]);
      scene.add(mesh);
      // when the ball comes nearest, and how near: nearer shapes jump higher
      let cue = 0, near = Infinity;
      for (let i = 0; i <= 400; i++) {
        const u = s.dur * i / 400, b = ballAt(s, u, s.tmp), dist = Math.hypot(b.x - d.at[0], b.z - d.at[1]);
        if (dist < near) { near = dist; cue = u; }
      }
      return { mesh, rest, cue, x: d.at[0], z: d.at[1], size: geo.boundingBox.max.distanceTo(geo.boundingBox.min) / 2, reach: clamp(1.25 - near / 5.5, 0.35, 1), turn: d.turn, face: d.face || 0 };
    });

    audit(s);
    return s;
  },

  thread(s, u) {
    aim(s, u);
    const p = s.stage.toBox(ballAt(s, u, s.tmp)), size = 2 * R * s.stage.focal / p.depth;
    return { x: p.x, y: p.y, w: size, h: size };
  },

  /** How far the picture moves between two instants: points of the table through both cameras, and every shape. */
  motion(s, u0, u1) {
    const seen = u => {
      aim(s, u);
      const out = [];
      for (let i = 0; i < 8; i++) out.push(s.stage.toBox(s.tmp.set(8 * Math.cos(i * TAU / 8), 0.8, 6 * Math.sin(i * TAU / 8))));
      for (const o of s.shapes) {
        const h = hop(o, u), p = s.stage.toBox(s.tmp.set(o.x, o.rest * h.tall + h.lift, o.z));
        out.push(Object.assign(p, { turn: h.turn, size: o.size }));
      }
      return out;
    };
    const a = seen(u0), b = seen(u1);
    let far = 0;
    for (let i = 0; i < a.length; i++) {
      if (a[i].depth <= 0 || b[i].depth <= 0) continue;
      const spin = a[i].size ? Math.abs(b[i].turn - a[i].turn) * a[i].size * s.stage.focal / b[i].depth : 0;   // an edge going round
      far = Math.max(far, Math.hypot(b[i].x - a[i].x, b[i].y - a[i].y) + spin);
    }
    return far;
  },

  draw(gl, s, u, env) {
    pose(s, u);
    aim(s, u);
    // While the thread is still turning into the ball, or already into something else, it is thinner than the ball
    // and would show the ball's shadow and light lying there on their own. They come and go with its shape.
    const here = ease.io2(span(0.3, 1, env.enter)) * (1 - ease.io2(span(0, 0.7, env.exit)));
    s.ball.scale.setScalar(Math.max(here, 1e-3));
    s.glow.intensity = s.power * here;
    s.stage.render(s.scene, env);
  },
});

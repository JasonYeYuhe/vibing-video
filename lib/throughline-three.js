// throughline-three — what an act written with Three.js needs, and nothing else.
//
// The core knows nothing about Three.js. An act of kind 'gl' is handed a WebGL 2 canvas the size of the screen and a
// matrix, env.lens, that turns "a picture in my box" into "that picture where the film's camera puts it". This file
// gives Three.js that canvas and that matrix, in one place, so that acts do not each write it again.
//
// It is an ES module. A film that uses it loads its acts and mounts itself from <script type="module">, and has to
// be opened over http (node tools/serve.mjs): browsers do not load modules from file://. The tools need no server.
import * as THREE from '../vendor/three/three.module.js';

export { THREE };

/**
 * A Three.js renderer on the act's canvas, and a camera whose picture lands in the act's box.
 *
 *   setup(props, kit, info) { const stage = threeStage(info, { fov: 34, near: 0.5, far: 200 }); … }
 *   draw(gl, s, u, env)     { pose everything at u; s.stage.camera.position.set(…); s.stage.render(s.scene, env); }
 *   thread(s, u)            { pose the camera at u; const p = s.stage.toBox(ball.position); return { x: p.x, y: p.y, … }; }
 *
 * Move and aim the camera as usual. Do not call camera.updateProjectionMatrix() yourself after this: render() sets
 * the projection every time, to the act's own projection seen through the film's camera.
 * Anything else in `options` goes to THREE.WebGLRenderer.
 */
export function threeStage(info, { fov = 36, near = 0.1, far = 1000, ...options } = {}) {
  if (!info.gl) throw new Error('throughline-three: threeStage() is for acts of kind "gl"');
  const [w, h] = info.box;
  const renderer = new THREE.WebGLRenderer({ canvas: info.canvas, context: info.gl, ...options });
  if (info.release) info.release(() => renderer.dispose());    // the film gives a context back when the act has been off stage a while
  renderer.setPixelRatio(1);                                   // the canvas already has the screen's real pixels
  renderer.setSize(info.pixels[0], info.pixels[1], false);     // false: its place on the page belongs to the film
  const camera = new THREE.PerspectiveCamera(fov, w / h, near, far);
  const base = camera.projectionMatrix.clone();                // scene → the act's box
  const lens = new THREE.Matrix4(), v = new THREE.Vector3();

  return {
    renderer, camera,
    /** How many px of the box one unit of the scene covers at depth 1. Divide by a depth to size something. */
    focal: h / 2 / Math.tan(THREE.MathUtils.degToRad(fov) / 2),

    /** Draw the scene as the film's camera sees it at this instant. */
    render(scene, env) {
      camera.projectionMatrix.multiplyMatrices(lens.fromArray(env.lens), base);
      camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
      renderer.render(scene, camera);
    },

    /** A point of the scene → where it is in the act's box, and how far in front of the camera as it is posed now. */
    toBox(point) {
      camera.updateMatrixWorld();
      v.copy(point).applyMatrix4(camera.matrixWorldInverse);
      const depth = -v.z;
      v.applyMatrix4(base);
      return { x: (v.x + 1) / 2 * w, y: (1 - v.y) / 2 * h, depth };
    },
  };
}

// Soft renderer. Software WebGL can't afford real-time ambient occlusion or area lights, so this
// accumulates N frames instead, each with:
//   - the key light moved inside a disc (soft penumbras),
//   - one "sky" light from a direction over the hemisphere, with its own shadow map (summed over
//     frames this is sky occlusion: corners, contact shadows and the slab's shadow on the page),
//   - a sub-pixel camera offset (anti-aliasing).
// The sum is tone-mapped once and laid over the exact background colour.
import * as THREE from 'three';
import { P, halton } from './base.js';
import type { BuiltScene } from './scene.js';

const QUAD_VS = `varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;

const ACCUM_FS = `
uniform sampler2D tSample; uniform float weight; varying vec2 vUv;
void main(){ gl_FragColor = texture2D(tSample, vUv) * weight; }`;

const OUT_FS = `
uniform sampler2D tAccum; uniform vec3 bg; uniform float exposure; uniform float aspect; varying vec2 vUv;
// Linear up to 0.85, then a soft shoulder to 1.0: colours below stay exact
// (the palette is calibrated through this), highlights roll off instead of clipping.
vec3 shoulder(vec3 x){
  const float k = 0.85;
  vec3 over = max(x - k, 0.0);
  return min(x, vec3(k)) + (1.0 - k) * (1.0 - exp(-over / (1.0 - k)));
}
vec3 toSRGB(vec3 c){
  c = clamp(c, 0.0, 1.0);
  return mix(c * 12.92, pow(c, vec3(1.0/2.4)) * 1.055 - 0.055, step(0.0031308, c));
}
void main(){
  vec4 c = texture2D(tAccum, vUv);
  float a = clamp(c.a, 0.0, 1.0);
  vec3 lin = a > 1e-4 ? c.rgb / a : vec3(0.0);
  // shadow-only pixels (the slab's drop shadow on the page) fade out at the frame
  // edge, so a card's border is exactly the page colour
  float edge = min(min(vUv.x, 1.0 - vUv.x) * aspect, min(vUv.y, 1.0 - vUv.y));
  if (a < 0.995) a *= smoothstep(0.0, 0.1, edge);
  vec3 s = toSRGB(shoulder(lin * exposure));
  gl_FragColor = vec4(mix(bg, s, a), 1.0);
}`;

function dirLight(
  color: string,
  intensity: number,
  mapSize: number,
  extent: number,
): THREE.DirectionalLight {
  const l = new THREE.DirectionalLight(color, intensity);
  l.castShadow = true;
  l.shadow.mapSize.set(mapSize, mapSize);
  const c = l.shadow.camera;
  c.left = -extent;
  c.right = extent;
  c.top = extent;
  c.bottom = -extent;
  c.near = 0.5;
  c.far = 40;
  l.shadow.bias = -0.0004;
  l.shadow.normalBias = 0.012;
  return l;
}

/** Draw a built scene into `renderer`'s canvas, accumulating `samples` frames. */
export function renderSoft(
  renderer: THREE.WebGLRenderer,
  built: BuiltScene,
  { width, height, samples }: { width: number; height: number; samples: number },
): void {
  const { scene, camera, target, rig } = built;
  renderer.setSize(width, height, false);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;

  const extent = rig.radius * 1.15;
  const key = dirLight(rig.key, rig.keyI, 2048, extent);
  const sky = dirLight(rig.sky, rig.skyI, 1024, extent);
  sky.shadow.normalBias = 0.02;
  const hemi = new THREE.HemisphereLight(rig.sky, rig.ground, rig.ambient);
  scene.add(key, key.target, sky, sky.target, hemi);
  key.target.position.copy(target);
  sky.target.position.copy(target);

  // key from the upper left of the frame (screen-left is world -x/+z), tipped toward the camera
  const keyDir = new THREE.Vector3(-0.45, 1.9, 1.0).normalize();
  // the sky dome is tipped toward the camera, like a big soft window behind the viewer, so the
  // inside faces of the walls get light too
  const tilt = THREE.MathUtils.degToRad(35);
  const pole = new THREE.Vector3(0, Math.cos(tilt), 0)
    .addScaledVector(rig.camFlat, Math.sin(tilt))
    .normalize();
  const t1 = new THREE.Vector3().crossVectors(pole, new THREE.Vector3(0, 0, 1)).normalize();
  const t2 = new THREE.Vector3().crossVectors(pole, t1).normalize();
  const e1 = new THREE.Vector3().crossVectors(keyDir, new THREE.Vector3(0, 1, 0)).normalize();
  const e2 = new THREE.Vector3().crossVectors(e1, keyDir).normalize();

  const rtOpts = {
    type: THREE.HalfFloatType,
    format: THREE.RGBAFormat,
    minFilter: THREE.NearestFilter,
    magFilter: THREE.NearestFilter,
  } as const;
  const rtSample = new THREE.WebGLRenderTarget(width, height, { ...rtOpts, depthBuffer: true });
  const rtAccum = new THREE.WebGLRenderTarget(width, height, { ...rtOpts, depthBuffer: false });
  const accMat = new THREE.ShaderMaterial({
    uniforms: { tSample: { value: rtSample.texture }, weight: { value: 1 / samples } },
    vertexShader: QUAD_VS,
    fragmentShader: ACCUM_FS,
    blending: THREE.CustomBlending,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneFactor,
    blendSrcAlpha: THREE.OneFactor,
    blendDstAlpha: THREE.OneFactor,
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
  });
  const bgSRGB = { r: 0, g: 0, b: 0 }; // keep sRGB values: the output shader mixes in sRGB
  new THREE.Color(P.bg).getRGB(bgSRGB, THREE.SRGBColorSpace);
  const outMat = new THREE.ShaderMaterial({
    uniforms: {
      tAccum: { value: rtAccum.texture },
      bg: { value: new THREE.Vector3(bgSRGB.r, bgSRGB.g, bgSRGB.b) },
      exposure: { value: rig.exposure },
      aspect: { value: width / height },
    },
    vertexShader: QUAD_VS,
    fragmentShader: OUT_FS,
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
  });
  const quadGeo = new THREE.PlaneGeometry(2, 2);
  const quad = (material: THREE.Material) => {
    const s = new THREE.Scene();
    const m = new THREE.Mesh(quadGeo, material);
    m.frustumCulled = false;
    s.add(m);
    return s;
  };
  const accScene = quad(accMat);
  const outScene = quad(outMat);
  const qcam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

  scene.background = null;
  renderer.autoClear = false;
  renderer.setClearColor(0x000000, 0);
  renderer.setRenderTarget(rtAccum);
  renderer.clear(true, true, true);

  const baseProj = camera.projectionMatrix.clone();
  for (let i = 0; i < samples; i++) {
    // key light inside a disc
    const r = Math.sqrt(halton(i + 1, 2)) * 0.16;
    const a = halton(i + 1, 3) * Math.PI * 2;
    const kd = keyDir
      .clone()
      .addScaledVector(e1, Math.cos(a) * r)
      .addScaledVector(e2, Math.sin(a) * r)
      .normalize();
    key.position.copy(target).addScaledVector(kd, 15);
    // sky light: cosine-weighted over the hemisphere
    const u = halton(i + 1, 5);
    const v = halton(i + 1, 7);
    const sr = Math.sqrt(u) * 0.97;
    const sa = v * Math.PI * 2;
    const sd = pole
      .clone()
      .multiplyScalar(Math.sqrt(1 - sr * sr))
      .addScaledVector(t1, Math.cos(sa) * sr)
      .addScaledVector(t2, Math.sin(sa) * sr);
    if (sd.y < 0.12) {
      sd.y = 0.12;
      sd.normalize();
    }
    sky.position.copy(target).addScaledVector(sd, 15);
    // sub-pixel jitter
    const jx = halton(i + 1, 11) - 0.5;
    const jy = halton(i + 1, 13) - 0.5;
    camera.projectionMatrix.copy(baseProj);
    camera.projectionMatrix.elements[12] += (jx * 2) / width;
    camera.projectionMatrix.elements[13] += (jy * 2) / height;
    camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();

    renderer.setRenderTarget(rtSample);
    renderer.clear(true, true, true);
    renderer.render(scene, camera);
    renderer.setRenderTarget(rtAccum);
    renderer.render(accScene, qcam);
  }
  camera.projectionMatrix.copy(baseProj);
  camera.projectionMatrixInverse.copy(baseProj).invert();
  renderer.setRenderTarget(null);
  renderer.render(outScene, qcam);
  renderer.getContext().finish();

  scene.remove(key, key.target, sky, sky.target, hemi);
  rtSample.dispose();
  rtAccum.dispose();
  key.dispose(); // and its shadow map
  sky.dispose();
  hemi.dispose();
  accMat.dispose();
  outMat.dispose();
  quadGeo.dispose();
}

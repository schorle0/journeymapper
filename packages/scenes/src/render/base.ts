// Shared basics for the scene kit: palette, calibrated matte materials, rounded geometry helpers
// and a seeded random source. Materials and geometry are shared within one scene and made afresh
// for the next (`resetShared`), so a drawing never depends on what was drawn before it. Nothing
// depends on time or Math.random, so the same recipe always gives the same picture.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { CALIB } from './calib.js';
import type { CalibrationTable } from './calib.js';

/** The design system's palette. */
export const P = {
  bg: '#FFFFFF',
  navy: '#0E1233',
  light: '#FFFDFD',
  lavender: '#A2A2FA',
  green: '#9BEBA4',
  yellow: '#FAD384',
  coral: '#F89482',
  blue: '#8AB4FB',
  pink: '#FEE7E2',
  cream: '#FEF4E0',
  paleBlue: '#EAF1FE',
  paleGreen: '#EBFBED',
  paleLav: '#EFEFFE',
  wood: '#E8C9A0',
  woodDark: '#D9B48A',
  grey: '#E6E6E6',
} as const;

export type Vec3Tuple = readonly [number, number, number];

const norm = (hex: string): string => '#' + new THREE.Color(hex).getHexString().toUpperCase();

/** Mix two colours (sRGB hex) and return hex. */
export function shade(hex: string, amount: number, toward: string = P.navy): string {
  const a = new THREE.Color(hex);
  const b = new THREE.Color(toward);
  return '#' + a.lerp(b, amount).getHexString().toUpperCase();
}

/** No pure black: anything about as dark as navy or darker is drawn as navy. */
export function lifted(hex: string): string {
  const c = new THREE.Color(hex); // linear
  const luma = 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
  return luma < 0.009 ? P.navy : norm(hex);
}

/** An sRGB colour's lightness (0 to 1). */
export function lightness(hex: string): number {
  return new THREE.Color(hex).getHSL({ h: 0, s: 0, l: 0 }, THREE.SRGBColorSpace).l;
}

// ---- colour calibration ---------------------------------------------------
// calib.ts holds, per surface class ('flat' for up-facing and everything else, 'wall' for
// vertical walls), the linear albedo that renders as each target sRGB colour under the reference
// light, plus a measured grey ramp for colours not in the table.

export type Surface = 'flat' | 'wall';

function rampInvert(ramp: CalibrationTable['ramp'], channel: 0 | 1 | 2, target: number): number {
  const first = ramp[0];
  if (!first) return target;
  if (target <= first[1][channel]) return first[0] * (target / Math.max(1e-4, first[1][channel]));
  for (let i = 1; i < ramp.length; i++) {
    const lo = ramp[i - 1];
    const hi = ramp[i];
    if (!lo || !hi) break;
    const [a0, v0] = lo;
    const [a1, v1] = hi;
    if (target <= v1[channel]) {
      const t = (target - v0[channel]) / Math.max(1e-5, v1[channel] - v0[channel]);
      return a0 + (a1 - a0) * t;
    }
  }
  return ramp[ramp.length - 1]?.[0] ?? target;
}

/** Linear albedo [r, g, b] that renders as `hex` on a lit face of this surface class. */
export function albedo(hex: string, surface: Surface = 'flat'): Vec3Tuple {
  const h = lifted(hex);
  const table = CALIB[surface];
  const known = Object.hasOwn(table.albedo, h) ? table.albedo[h] : undefined;
  if (known) return known;
  const plain = new THREE.Color(h); // linear, from sRGB hex
  if (!table.ramp.length) return [plain.r, plain.g, plain.b];
  const t = { r: 0, g: 0, b: 0 };
  new THREE.Color(h).getRGB(t, THREE.SRGBColorSpace);
  return [
    rampInvert(table.ramp, 0, t.r),
    rampInvert(table.ramp, 1, t.g),
    rampInvert(table.ramp, 2, t.b),
  ];
}

/** A finish: 'matte' (fabric, walls), 'soft' (skin, wood), 'satin' (ceramic, paint), 'gloss' (eyes). */
export type Finish = 'matte' | 'soft' | 'satin' | 'gloss';

const ROUGH: Record<Finish, number> = { matte: 0.9, soft: 0.72, satin: 0.45, gloss: 0.18 };
const SPEC: Record<Finish, number> = { matte: 0.5, soft: 0.5, satin: 0.7, gloss: 1.0 };

// The scene's materials, by colour, finish and surface; `resetShared` (below) starts them afresh.
let materials = new Map<string, THREE.MeshPhysicalMaterial>();

// How much the materials made now glow in their own colour on top of their own glow: the people
// at night, so their faces read as they do by day while the room is dark (B106). 0 otherwise.
let lift = 0;

/**
 * The lift is light the people catch from the viewer's side, like a soft fill by the camera: full
 * on what faces the camera, a third of it on what turns away, so faces keep their shape. A
 * material's own glow stays as it is. (In view space, the orthographic camera looks along -z.)
 */
function liftToCamera(m: THREE.MeshPhysicalMaterial, own: number, amount: number): void {
  const total = own + amount;
  const facing = new THREE.Vector2((own + amount / 3) / total, (amount * 2) / 3 / total);
  m.onBeforeCompile = (shader) => {
    shader.uniforms['liftFacing'] = { value: facing };
    shader.fragmentShader = shader.fragmentShader
      .replace('void main() {', 'uniform vec2 liftFacing;\nvoid main() {')
      .replace(
        '#include <emissivemap_fragment>',
        '#include <emissivemap_fragment>\n totalEmissiveRadiance *= liftFacing.x + liftFacing.y * max(normal.z, 0.0);',
      );
  };
}

/** Make things whose materials all glow `amount` more (the people at night); 0 changes nothing. */
export function withLift<T>(amount: number, make: () => T): T {
  const before = lift;
  lift = amount;
  try {
    return make();
  } finally {
    lift = before;
  }
}

/** The one material constructor. */
function makeMaterial(rgb: Vec3Tuple, kind: Finish): THREE.MeshPhysicalMaterial {
  // The specular reflection doesn't depend on albedo, so it sets a floor on how dark a colour can
  // render. Keep it small on dark colours so navy stays navy.
  const luma = 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
  const spec = kind === 'gloss' ? 1 : luma < 0.03 ? 0.1 : SPEC[kind];
  const m = new THREE.MeshPhysicalMaterial({
    roughness: ROUGH[kind],
    metalness: 0,
    specularIntensity: spec,
  });
  m.color.setRGB(rgb[0], rgb[1], rgb[2], THREE.LinearSRGBColorSpace);
  return m;
}

/**
 * A calibrated material. `kind` picks a finish; `surface` picks the calibration table. `glow` is
 * a self-glow in the material's own colour (lamp shades, bounce light on walls).
 */
export function mat(
  hex: string,
  kind: Finish = 'matte',
  extra: { glow?: number } = {},
  surface: Surface = 'flat',
): THREE.MeshPhysicalMaterial {
  const key = `${hex}|${kind}|${surface}|${JSON.stringify(extra)}${lift ? `|lift ${lift}` : ''}`;
  let m = materials.get(key);
  if (!m) {
    const [r, g, b] = albedo(hex, surface);
    m = makeMaterial([r, g, b], kind);
    const own = extra.glow ?? 0;
    const glow = own + lift;
    if (glow) {
      m.emissive.setRGB(r, g, b, THREE.LinearSRGBColorSpace);
      m.emissiveIntensity = glow;
    }
    if (lift) liftToCamera(m, own, lift);
    materials.set(key, m);
  }
  return m;
}

// ---- geometry -------------------------------------------------------------

// A key rounds its sizes to the millimetre, and a few leave out what the shape hardly changes with,
// so the first geometry made for a key stands for every near-identical one after it. That is part
// of how a scene looks, but only within the scene: kept from one drawing to the next, the first one
// could come from an earlier scene, and the same recipe would draw a few pixels differently
// depending on what was drawn before it.
let geometries = new Map<string, THREE.BufferGeometry>();
const r3 = (v: number): number => Math.round(v * 1000) / 1000;

/**
 * Dispose the materials and geometry made so far, so the next scene makes its own from nothing, as
 * in a fresh page: its materials' ids (which set three's draw order) start afresh, and each
 * geometry key stands for what this scene first made for it.
 */
export function resetShared(): void {
  for (const m of materials.values()) m.dispose();
  materials = new Map();
  for (const g of geometries.values()) g.dispose();
  geometries = new Map();
}

/** A geometry made once for its key and shared for the rest of the scene. */
export function cachedGeo<T extends THREE.BufferGeometry>(key: string, make: () => T): T {
  let g = geometries.get(key);
  if (!g) {
    g = make();
    geometries.set(key, g);
  }
  return g as T;
}

/** Rounded box, centred on the origin. */
export function rboxGeo(w: number, h: number, d: number, r = 0.03, seg = 5): THREE.BufferGeometry {
  const rr = Math.max(0.002, Math.min(r, w / 2 - 0.001, h / 2 - 0.001, d / 2 - 0.001));
  return cachedGeo(
    `rbox|${r3(w)}|${r3(h)}|${r3(d)}|${r3(rr)}|${seg}`,
    () => new RoundedBoxGeometry(w, h, d, seg, rr),
  );
}

/** Capsule with different end radii: sphere r0 at y=0, sphere r1 at y=len, tangent cone between. */
export function taperGeo(
  r0In: number,
  r1In: number,
  lenIn: number,
  radial = 20,
): THREE.BufferGeometry {
  const r0 = r3(r0In);
  const r1 = r3(r1In);
  const len = Math.max(0.001, r3(lenIn));
  return cachedGeo(`taper|${r0}|${r1}|${len}|${radial}`, () => {
    const s = Math.max(-0.95, Math.min(0.95, (r0 - r1) / len));
    const a = Math.asin(s);
    const pts: THREE.Vector2[] = [];
    const n = 9;
    for (let i = 0; i <= n; i++) {
      const t = -Math.PI / 2 + ((a + Math.PI / 2) * i) / n;
      pts.push(new THREE.Vector2(Math.max(0, r0 * Math.cos(t)), r0 * Math.sin(t)));
    }
    for (let i = 0; i <= n; i++) {
      const t = a + ((Math.PI / 2 - a) * i) / n;
      pts.push(new THREE.Vector2(Math.max(0, r1 * Math.cos(t)), len + r1 * Math.sin(t)));
    }
    return new THREE.LatheGeometry(pts, radial);
  });
}

/** A lathe from (radius, y) pairs, bottom to top. */
export function latheGeo(
  key: string,
  profile: readonly (readonly [number, number])[],
  radial = 36,
): THREE.BufferGeometry {
  return cachedGeo(
    `lathe|${key}|${radial}`,
    () =>
      new THREE.LatheGeometry(
        profile.map(([r, y]) => new THREE.Vector2(r, y)),
        radial,
      ),
  );
}

export function sphereGeo(r: number, w = 28, h = 18): THREE.BufferGeometry {
  return cachedGeo(`sphere|${r3(r)}|${w}|${h}`, () => new THREE.SphereGeometry(r, w, h));
}

export function torusGeo(
  r: number,
  tube: number,
  arc = Math.PI * 2,
  tubSeg = 32,
): THREE.BufferGeometry {
  return cachedGeo(
    `torus|${r3(r)}|${r3(tube)}|${r3(arc)}|${tubSeg}`,
    () => new THREE.TorusGeometry(r, tube, 12, tubSeg, arc),
  );
}

/** A rounded "puck": a cylinder with soft top and bottom edges. */
export function puckGeo(r: number, h: number, edge = 0.02, radial = 40): THREE.BufferGeometry {
  const e = Math.min(edge, h / 2, r);
  return cachedGeo(`puck|${r3(r)}|${r3(h)}|${r3(e)}|${radial}`, () => {
    const pts: [number, number][] = [[0, 0]];
    const n = 6;
    for (let i = 0; i <= n; i++) {
      const t = -Math.PI / 2 + (Math.PI / 2) * (i / n);
      pts.push([r - e + e * Math.cos(t), e + e * Math.sin(t)]);
    }
    for (let i = 0; i <= n; i++) {
      const t = (Math.PI / 2) * (i / n);
      pts.push([r - e + e * Math.cos(t), h - e + e * Math.sin(t)]);
    }
    pts.push([0, h]);
    return new THREE.LatheGeometry(
      pts.map(([x, y]) => new THREE.Vector2(x, y)),
      radial,
    );
  });
}

/** A soft extruded shape (hearts, symbols). */
export function shapeGeo(
  key: string,
  makeShape: () => THREE.Shape,
  depth = 0.02,
  bevel = 0.012,
): THREE.BufferGeometry {
  return cachedGeo(`shape|${key}|${depth}|${bevel}`, () => {
    const g = new THREE.ExtrudeGeometry(makeShape(), {
      depth,
      bevelEnabled: true,
      bevelThickness: bevel,
      bevelSize: bevel,
      bevelSegments: 4,
      curveSegments: 24,
    });
    g.center();
    return g;
  });
}

// ---- mesh helpers -----------------------------------------------------------

export function mesh(
  geo: THREE.BufferGeometry,
  material: THREE.Material,
  pos: Vec3Tuple = [0, 0, 0],
  rot: Vec3Tuple | null = null,
  scale: Vec3Tuple | null = null,
): THREE.Mesh {
  const m = new THREE.Mesh(geo, material);
  m.position.set(pos[0], pos[1], pos[2]);
  if (rot) m.rotation.set(rot[0], rot[1], rot[2]);
  if (scale) m.scale.set(scale[0], scale[1], scale[2]);
  return m;
}

/** Rounded box whose base sits at y. */
export function block(
  w: number,
  h: number,
  d: number,
  r: number,
  material: THREE.Material,
  x = 0,
  y = 0,
  z = 0,
): THREE.Mesh {
  return mesh(rboxGeo(w, h, d, r), material, [x, y + h / 2, z]);
}

const UP = new THREE.Vector3(0, 1, 0);

/** A tapered capsule from point a (radius r0) to point b (radius r1). */
export function limb(
  a: THREE.Vector3,
  b: THREE.Vector3,
  r0: number,
  r1: number,
  material: THREE.Material,
): THREE.Mesh {
  const dir = new THREE.Vector3().subVectors(b, a);
  const len = dir.length();
  const m = new THREE.Mesh(taperGeo(r0, r1, len), material);
  m.position.copy(a);
  if (len > 1e-6) m.quaternion.setFromUnitVectors(UP, dir.normalize());
  return m;
}

export const v3 = (x: number, y: number, z: number): THREE.Vector3 => new THREE.Vector3(x, y, z);

// ---- determinism ------------------------------------------------------------

/** Small seeded PRNG (mulberry32). */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Low-discrepancy sequence for light and pixel jitter. */
export function halton(index: number, base: number): number {
  let i = index;
  let f = 1;
  let r = 0;
  while (i > 0) {
    f /= base;
    r += f * (i % base);
    i = Math.floor(i / base);
  }
  return r;
}

/** FNV-1a, for seeds. */
export function hashString(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** Throw a clear error for an unknown kind, listing what the kit knows. */
export function unknown(what: string, kind: string, known: object): never {
  throw new Error(
    `Unknown ${what} "${kind}". The kit knows: ${Object.keys(known).sort().join(', ')}.`,
  );
}

export function shadowAll<T extends THREE.Object3D>(obj: T): T {
  obj.traverse((o) => {
    if (o instanceof THREE.Mesh) {
      o.castShadow = true;
      o.receiveShadow = true;
    }
  });
  return obj;
}

// Props. Each kind has a builder (a group in its own frame, origin at its base or grip); how it
// may relate to a place (on, against, at) and whether it can be held are in the vocabulary.
import * as THREE from 'three';
import { TeapotGeometry } from 'three/addons/geometries/TeapotGeometry.js';
import { PROPS as PROP_META } from '../recipe/vocabulary.js';
import type { SceneProp } from '../recipe/types.js';
import {
  P,
  cachedGeo,
  latheGeo,
  limb,
  mat,
  mesh,
  puckGeo,
  rboxGeo,
  rng,
  shade,
  shapeGeo,
  sphereGeo,
  torusGeo,
  unknown,
  v3,
  withLift,
} from './base.js';
import { COT, LAMPLIGHT, cot, floorLamp, glowLight, laptop } from './furniture.js';
import type { FloorSpot, SeatSpot, Spot, SurfaceSpot } from './settings.js';

/** A built prop: the object, plus how far its grip is above its base and a stick's length. */
export interface PropObject {
  readonly obj: THREE.Group;
  readonly hang?: number;
  readonly length?: number;
}

export interface PropContext {
  readonly seed: number;
  /** The setting's time, for clocks without their own. */
  readonly time?: string;
  /** The scene's light: at night, lamps and screens are on. */
  readonly light?: string;
  /** The camera's direction, flat, in world space: a baby's face turns to it. */
  readonly camDir?: THREE.Vector3;
  /** How much the people glow at night (the light rig's `people`): a baby glows as they do. */
  readonly lift?: number;
}

const night = (ctx: PropContext): boolean => ctx.light === 'night';

// Stroke font for house numbers: polylines in a 0.6 x 1 box.
type Stroke = readonly (readonly [number, number])[];
const arc = (
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  a0: number,
  a1: number,
  n = 10,
): [number, number][] =>
  Array.from({ length: n + 1 }, (_, i) => {
    const a = a0 + ((a1 - a0) * i) / n;
    return [cx + rx * Math.cos(a), cy + ry * Math.sin(a)];
  });
const STROKES: Readonly<Record<string, readonly Stroke[]>> = {
  0: [arc(0.3, 0.5, 0.28, 0.5, 0, Math.PI * 2, 20)],
  1: [
    [
      [0.12, 0.78],
      [0.34, 1],
      [0.34, 0],
    ],
  ],
  2: [[...arc(0.3, 0.72, 0.27, 0.28, Math.PI * 0.95, -Math.PI * 0.25), [0.02, 0], [0.6, 0]]],
  3: [
    [
      ...arc(0.3, 0.75, 0.25, 0.25, Math.PI * 0.85, -Math.PI * 0.5, 8),
      ...arc(0.3, 0.27, 0.28, 0.27, Math.PI * 0.5, -Math.PI * 0.85, 8),
    ],
  ],
  4: [
    [
      [0.45, 0],
      [0.45, 1],
      [0.0, 0.3],
      [0.6, 0.3],
    ],
  ],
  5: [
    [
      [0.55, 1],
      [0.08, 1],
      [0.04, 0.55],
      ...arc(0.3, 0.32, 0.28, 0.32, Math.PI * 0.75, -Math.PI * 0.85, 10),
    ],
  ],
  6: [
    [
      ...arc(0.3, 0.5, 0.26, 0.5, Math.PI * 0.35, Math.PI, 6),
      ...arc(0.3, 0.3, 0.27, 0.3, Math.PI, Math.PI * 3, 14),
    ],
  ],
  7: [
    [
      [0.0, 1],
      [0.6, 1],
      [0.2, 0],
    ],
  ],
  8: [
    arc(0.3, 0.76, 0.22, 0.24, -Math.PI / 2, Math.PI * 1.5, 14),
    arc(0.3, 0.27, 0.28, 0.27, Math.PI / 2, Math.PI * 2.5, 14),
  ],
  9: [
    [
      ...arc(0.3, 0.7, 0.27, 0.3, 0, Math.PI * 2, 14),
      ...arc(0.3, 0.5, 0.26, 0.5, 0, -Math.PI * 0.65, 6),
    ],
  ],
};

function strokeText(
  text: string,
  size: number,
  material: THREE.Material,
  radius: number,
): THREE.Group {
  const g = new THREE.Group();
  const adv = 0.78 * size;
  const total = adv * text.length - 0.18 * size;
  for (let i = 0; i < text.length; i++) {
    const ch = text.charAt(i); // digits only (checked)
    const strokes = Object.hasOwn(STROKES, ch) ? STROKES[ch] : undefined;
    if (!strokes) unknown('house-number character', ch, STROKES);
    const ox = -total / 2 + i * adv;
    for (const line of strokes) {
      for (let k = 0; k < line.length - 1; k++) {
        const p = line[k];
        const q = line[k + 1];
        if (!p || !q) continue;
        const a = v3(ox + p[0] * size, (p[1] - 0.5) * size, 0);
        const b = v3(ox + q[0] * size, (q[1] - 0.5) * size, 0);
        g.add(limb(a, b, radius, radius, material));
      }
    }
  }
  return g;
}

function bush(g: THREE.Group, r: number, y: number, seed: number): void {
  const rand = rng(seed);
  const cols = [P.green, shade(P.green, 0.16, '#2E7D4F')] as const;
  g.add(mesh(sphereGeo(r, 24, 16), mat(cols[1]), [0, y, 0]));
  for (let i = 0; i < 7; i++) {
    const a = i * 2.4 + rand() * 0.4;
    const up = 0.3 + rand() * 0.6;
    const rr = r * (0.5 + rand() * 0.18);
    g.add(
      mesh(sphereGeo(rr, 18, 12), mat(i % 3 === 0 ? cols[1] : cols[0]), [
        Math.cos(a) * r * 0.62,
        y + up * r * 0.55,
        Math.sin(a) * r * 0.62,
      ]),
    );
  }
}

function pot(g: THREE.Group, r: number, h: number, colour: string): void {
  const profile = [
    [0, 0],
    [r * 0.72, 0],
    [r * 0.78, 0.01],
    [r * 0.95, h * 0.82],
    [r, h * 0.84],
    [r * 1.05, h * 0.9],
    [r * 1.04, h],
    [r * 0.9, h],
    [0, h * 0.94],
  ] as const;
  g.add(mesh(latheGeo(`pot|${r}|${h}`, profile, 36), mat(colour, 'soft')));
}

function bag(colour: string, band: string): PropObject {
  // origin at the handle grip; the bag hangs below with its length along z
  const g = new THREE.Group();
  g.add(mesh(rboxGeo(0.18, 0.21, 0.34, 0.075), mat(colour), [0, -0.18, 0]));
  g.add(mesh(rboxGeo(0.185, 0.04, 0.345, 0.018), mat(band), [0, -0.13, 0]));
  for (const sz of [-1, 1])
    g.add(
      limb(v3(0, -0.08, sz * 0.09), v3(0, -0.005, sz * 0.03), 0.013, 0.013, mat(P.navy, 'soft')),
    );
  g.add(limb(v3(0, -0.005, -0.03), v3(0, -0.005, 0.03), 0.013, 0.013, mat(P.navy, 'soft')));
  return { obj: g, hang: 0.29 }; // grip to bottom
}

function heartShape(): THREE.Shape {
  const sh = new THREE.Shape();
  sh.moveTo(0, -0.07);
  sh.bezierCurveTo(-0.02, -0.05, -0.09, -0.01, -0.09, 0.03);
  sh.bezierCurveTo(-0.09, 0.07, -0.05, 0.085, -0.025, 0.08);
  sh.bezierCurveTo(-0.01, 0.077, 0, 0.065, 0, 0.055);
  sh.bezierCurveTo(0, 0.065, 0.01, 0.077, 0.025, 0.08);
  sh.bezierCurveTo(0.05, 0.085, 0.09, 0.07, 0.09, 0.03);
  sh.bezierCurveTo(0.09, -0.01, 0.02, -0.05, 0, -0.07);
  return sh;
}

const TIME = /^([01]?\d|2[0-3]):([0-5]\d)$/;

interface PropDraw {
  /** On a floor, lies down (dropped). */
  readonly lies?: boolean;
  /**
   * On a surface, rolls a little toward the camera about its own middle, this high above what it
   * lies on, so its face shows (a baby lying down).
   */
  readonly faceUp?: number;
  /** Drawn like the people: at night it glows as they do, so its face reads (a baby). */
  readonly person?: boolean;
  build(prop: SceneProp, ctx: PropContext): PropObject;
}

// ---- the baby ------------------------------------------------------------------------------------
// A swaddled newborn, built upright (head +y, face +z) and laid down: in its own frame it lies
// along +x with its face up (+y), its back on y = 0, its middle at x = 0.

const BABY = {
  skin: '#E0AC69',
  blanket: P.pink,
  hat: P.blue,
  head: 0.072,
  /** Half the bundle's depth: how high the middle of a lying baby is above what it lies on. */
  middle: 0.072,
} as const;

/** The baby upright: the bundle's middle below the origin, its head above, its face toward +z. */
function babyUpright(): THREE.Group {
  const g = new THREE.Group();
  const blanket = mat(BABY.blanket, 'matte');
  const fold = mat(shade(BABY.blanket, 0.06), 'matte');
  const skin = mat(BABY.skin, 'soft');
  const R = BABY.head;
  // the bundle, a wrapped flap across its front and the blanket's edge round the face
  g.add(mesh(sphereGeo(1, 32, 20), blanket, [0, -0.07, 0], null, [0.082, 0.13, 0.07]));
  g.add(
    mesh(sphereGeo(1, 28, 18), fold, [0.012, -0.075, 0.022], [0, 0, -0.45], [0.07, 0.115, 0.052]),
  );
  g.add(mesh(torusGeo(0.06, 0.026, Math.PI * 2, 28), blanket, [0, 0.05, -0.004], [1.3, 0, 0]));
  // the head, a little round face
  const head = new THREE.Group();
  head.position.set(0, 0.112, 0.004);
  head.add(mesh(sphereGeo(R, 32, 22), skin, [0, 0, 0], null, [1, 0.97, 0.96]));
  const navy = mat(P.navy, 'satin');
  for (const s of [1, -1]) {
    // sleeping eyes: small lids, curved down
    const dir = v3(s * 0.36, -0.06, 0.93).normalize();
    const eye = mesh(torusGeo(0.015, 0.0052, Math.PI, 12), navy);
    eye.position.copy(dir.clone().multiplyScalar(R * 0.975));
    eye.lookAt(eye.position.clone().add(dir));
    eye.rotateZ(Math.PI);
    head.add(eye);
    const cheekDir = v3(s * 0.52, -0.36, 0.78).normalize();
    head.add(
      mesh(
        sphereGeo(0.018, 12, 10),
        mat(shade(BABY.skin, 0.45, P.coral), 'soft'),
        cheekDir
          .clone()
          .multiplyScalar(R * 0.93)
          .toArray(),
        null,
        [1, 0.75, 0.5],
      ),
    );
  }
  const mouthDir = v3(0, -0.42, 0.91).normalize();
  head.add(
    mesh(
      sphereGeo(0.008, 10, 8),
      mat(shade(BABY.skin, 0.55, P.coral), 'satin'),
      mouthDir
        .clone()
        .multiplyScalar(R * 0.99)
        .toArray(),
      null,
      [1.3, 0.8, 0.6],
    ),
  );
  // a knitted hat: a cap over the crown and the back, a ribbed brim and a bobble
  const hat = mat(BABY.hat, 'matte');
  const cap = new THREE.Group();
  cap.rotation.x = -0.5;
  cap.add(
    mesh(
      cachedGeo(
        'babyhat',
        () => new THREE.SphereGeometry(R * 1.08, 32, 14, 0, Math.PI * 2, 0, Math.PI * 0.5),
      ),
      hat,
      [0, 0.004, 0],
    ),
  );
  cap.add(
    mesh(torusGeo(R * 1.07, 0.014, Math.PI * 2, 32), hat, [0, 0.006, 0], [Math.PI / 2, 0, 0]),
  );
  cap.add(mesh(sphereGeo(0.022, 14, 10), hat, [0, R * 1.08 + 0.012, 0]));
  head.add(cap);
  g.add(head);
  return g;
}

/** Where the baby's head is, in its lying frame (see `babyLying`). */
const BABY_HEAD = v3(0.092, BABY.middle + 0.004, 0);

/** The baby lying down, in its own frame (see above). */
function babyLying(): THREE.Group {
  const g = new THREE.Group();
  const upright = babyUpright();
  // upright x (side) -> z, y (head) -> x, z (face) -> y
  upright.quaternion.setFromRotationMatrix(
    new THREE.Matrix4().makeBasis(v3(0, 0, 1), v3(1, 0, 0), v3(0, 1, 0)),
  );
  upright.position.set(-0.02, BABY.middle, 0);
  g.add(upright);
  return g;
}

/** A spot a prop brings with it, wherever it stands (a cot's mattress). */
const OFFERS: Readonly<Record<string, (at: FloorSpot) => SurfaceSpot>> = {
  cot: (at) => {
    const c = Math.cos(at.yaw);
    const s = Math.sin(at.yaw);
    const slots = [
      [0, 0, 0],
      [-0.2, 0.06, 0.4],
    ] as const;
    return {
      type: 'surface',
      pos: at.pos.clone(),
      y: at.pos.y + COT.mattress,
      yaw: at.yaw,
      slots: slots.map(([dx, dz, sy]) => [dx * c + dz * s, -dx * s + dz * c, sy + at.yaw] as const),
    };
  },
};

/**
 * The setting's spots, with those the recipe's props bring (a cot brings `cot.top`, its mattress,
 * wherever it stands). The same object when no prop brings one.
 */
export function withOfferedSpots(
  spots: Readonly<Record<string, Spot>>,
  props: readonly SceneProp[],
): Readonly<Record<string, Spot>> {
  let out: Record<string, Spot> | null = null;
  for (const prop of props) {
    const offers = PROP_META[prop.kind]?.offers;
    const make = Object.hasOwn(OFFERS, prop.kind) ? OFFERS[prop.kind] : undefined;
    if (!offers || !make || prop.at === undefined) continue;
    if (out && Object.hasOwn(out, offers.spot)) continue; // the first one brings it (checked)
    const at = Object.hasOwn(spots, prop.at) ? spots[prop.at] : undefined;
    if (at?.type !== 'floor') continue;
    out ??= { ...spots };
    out[offers.spot] = make(at);
  }
  return out ?? spots;
}

export const PROP_DRAW: Readonly<Record<string, PropDraw>> = {
  'walking-stick': {
    lies: true,
    build() {
      const g = new THREE.Group();
      const m = mat(P.navy, 'soft');
      const L = 0.6;
      g.add(limb(v3(0, 0.02, 0), v3(0, L, 0), 0.018, 0.019, m));
      g.add(mesh(torusGeo(0.048, 0.02, Math.PI, 16), m, [0, L, 0.048], [0, Math.PI / 2, 0]));
      g.add(mesh(puckGeo(0.024, 0.03, 0.008, 12), mat(P.grey, 'soft'), [0, 0, 0]));
      return { obj: g, length: L };
    },
  },
  mug: {
    build() {
      const g = new THREE.Group();
      const m = mat(P.yellow, 'satin');
      g.add(
        mesh(
          latheGeo(
            'mug',
            [
              [0, 0],
              [0.046, 0],
              [0.05, 0.007],
              [0.051, 0.105],
              [0.044, 0.107],
              [0.043, 0.094],
              [0, 0.094],
            ],
            32,
          ),
          m,
        ),
      );
      g.add(mesh(puckGeo(0.044, 0.006, 0.002, 24), mat(P.woodDark, 'soft'), [0, 0.086, 0]));
      g.add(
        mesh(
          torusGeo(0.03, 0.011, Math.PI * 1.15, 16),
          m,
          [0.049, 0.055, 0],
          [0, 0, -Math.PI * 0.57],
        ),
      );
      return { obj: g };
    },
  },
  'pill-organiser': {
    build() {
      const g = new THREE.Group();
      const lids = [P.lavender, P.blue, P.green, P.yellow, P.coral, P.lavender, P.blue];
      g.add(mesh(rboxGeo(0.32, 0.04, 0.08, 0.015), mat(P.light), [0, 0.02, 0]));
      lids.forEach((c, i) =>
        g.add(
          mesh(rboxGeo(0.038, 0.018, 0.068, 0.008), mat(c, 'satin'), [
            -0.138 + i * 0.046,
            0.045,
            0,
          ]),
        ),
      );
      return { obj: g };
    },
  },
  plant: {
    build(_prop, ctx) {
      const g = new THREE.Group();
      pot(g, 0.065, 0.1, P.coral);
      bush(g, 0.07, 0.155, ctx.seed + 7);
      return { obj: g };
    },
  },
  'plant-pot': {
    build(_prop, ctx) {
      const g = new THREE.Group();
      pot(g, 0.14, 0.23, P.coral);
      bush(g, 0.17, 0.36, ctx.seed + 11);
      return { obj: g };
    },
  },
  'tea-set': {
    build() {
      const g = new THREE.Group();
      const china = mat(P.light, 'satin');
      const accent = mat(P.blue, 'satin');
      const teapot = new THREE.Mesh(
        cachedGeo('teapot|0.06|8', () => new TeapotGeometry(0.06, 8)),
        china,
      );
      teapot.position.set(-0.06, 0.06 * 0.78, -0.03);
      teapot.rotation.y = -0.6;
      g.add(teapot);
      g.add(mesh(sphereGeo(0.015, 10, 8), accent, [-0.06, 0.13, -0.03]));
      for (const [x, z] of [
        [0.12, 0.06],
        [0.04, 0.14],
      ] as const) {
        g.add(mesh(puckGeo(0.048, 0.009, 0.003, 24), accent, [x, 0, z]));
        g.add(
          mesh(
            latheGeo(
              'cup',
              [
                [0, 0],
                [0.024, 0],
                [0.036, 0.037],
                [0.038, 0.047],
                [0.033, 0.047],
                [0, 0.042],
              ],
              24,
            ),
            china,
            [x, 0.009, z],
          ),
        );
        g.add(mesh(puckGeo(0.031, 0.004, 0.002, 20), mat(P.woodDark, 'soft'), [x, 0.042, z]));
      }
      return { obj: g };
    },
  },
  'photo-frame': {
    build() {
      const g = new THREE.Group();
      const inner = new THREE.Group();
      inner.add(mesh(rboxGeo(0.16, 0.2, 0.03, 0.012), mat(P.yellow, 'soft'), [0, 0.1, 0]));
      inner.add(mesh(rboxGeo(0.12, 0.16, 0.006, 0.003), mat(P.paleBlue), [0, 0.1, 0.014]));
      inner.add(
        mesh(sphereGeo(0.024, 14, 10), mat(P.lavender), [-0.024, 0.105, 0.016], null, [1, 1, 0.3]),
      );
      inner.add(
        mesh(sphereGeo(0.022, 14, 10), mat(P.green), [0.028, 0.098, 0.016], null, [1, 1, 0.3]),
      );
      inner.add(mesh(rboxGeo(0.11, 0.038, 0.004, 0.002), mat(P.blue), [0, 0.042, 0.017]));
      inner.rotation.x = -0.14;
      g.add(inner);
      return { obj: g };
    },
  },
  lamp: {
    build(_prop, ctx) {
      return { obj: night(ctx) ? floorLamp({ lit: true }) : floorLamp() };
    },
  },
  rug: {
    build() {
      const g = new THREE.Group();
      g.add(mesh(puckGeo(1, 0.014, 0.007, 64), mat(P.coral), [0, 0, 0], null, [0.8, 1, 0.6]));
      g.add(mesh(puckGeo(1, 0.018, 0.007, 64), mat(P.cream), [0, 0, 0], null, [0.64, 1, 0.45]));
      return { obj: g };
    },
  },
  'overnight-bag': {
    build() {
      return bag(P.coral, P.light);
    },
  },
  'nurse-bag': {
    build() {
      return bag(P.navy, P.blue);
    },
  },
  'watering-can': {
    build() {
      const g = new THREE.Group();
      const c = mat(P.green, 'satin');
      g.add(mesh(rboxGeo(0.13, 0.13, 0.17, 0.05), c, [0, -0.12, 0]));
      g.add(limb(v3(0, -0.13, 0.07), v3(0, -0.04, 0.24), 0.025, 0.016, c));
      g.add(mesh(torusGeo(0.055, 0.014, Math.PI, 16), c, [0, -0.06, 0], [0, Math.PI / 2, 0]));
      return { obj: g, hang: 0.19 };
    },
  },
  'care-plan': {
    build() {
      const g = new THREE.Group();
      const cover = mat(P.lavender, 'soft');
      for (const s of [-1, 1]) {
        const half = new THREE.Group();
        half.add(mesh(rboxGeo(0.2, 0.012, 0.27, 0.006), cover, [s * 0.1, 0.006, 0]));
        half.add(mesh(rboxGeo(0.18, 0.01, 0.25, 0.004), mat(P.light), [s * 0.1, 0.015, 0]));
        for (let i = 0; i < 4; i++) {
          half.add(
            mesh(rboxGeo(0.12 - (i % 2) * 0.03, 0.004, 0.012, 0.002), mat(i ? P.blue : P.navy), [
              s * 0.1 - 0.012,
              0.021,
              -0.07 + i * 0.045 + (s < 0 ? 0.03 : 0),
            ]),
          );
        }
        half.rotation.z = s * -0.05;
        g.add(half);
      }
      g.add(
        mesh(
          shapeGeo('heart-small', heartShape, 0.01, 0.006),
          mat(P.coral, 'satin'),
          [-0.1, 0.026, -0.08],
          [-Math.PI / 2, 0, 0],
          [0.45, 0.45, 0.45],
        ),
      );
      for (let i = 0; i < 3; i++)
        g.add(
          mesh(
            torusGeo(0.012, 0.004, Math.PI * 2, 12),
            mat(P.grey, 'satin'),
            [0, 0.02, -0.08 + i * 0.08],
            [0, Math.PI / 2, 0],
          ),
        );
      return { obj: g };
    },
  },
  laptop: {
    build(_prop, ctx) {
      return { obj: night(ctx) ? laptop({ lit: true }) : laptop() };
    },
  },
  'wall-clock': {
    build(prop, ctx) {
      const time = prop.time ?? ctx.time ?? '10:10';
      const m = TIME.exec(time);
      if (!m) throw new Error(`A wall clock's time must be "HH:MM", not "${time}".`);
      const hh = Number(m[1]) % 12;
      const mm = Number(m[2]);
      const g = new THREE.Group();
      const r = 0.13;
      const navy = mat(P.navy, 'satin');
      g.add(
        mesh(puckGeo(r, 0.035, 0.014, 40), mat(P.light, 'soft'), [0, 0, 0], [Math.PI / 2, 0, 0]),
      );
      g.add(mesh(torusGeo(r - 0.006, 0.015, Math.PI * 2, 40), navy, [0, 0, 0.032]));
      for (let i = 0; i < 12; i++) {
        const a = (i / 12) * Math.PI * 2;
        g.add(
          mesh(sphereGeo(i % 3 ? 0.006 : 0.01, 8, 6), navy, [
            Math.sin(a) * r * 0.74,
            Math.cos(a) * r * 0.74,
            0.04,
          ]),
        );
      }
      const hand = (a: number, len: number, rad: number) =>
        g.add(
          limb(
            v3(0, 0, 0.045),
            v3(Math.sin(a) * len, Math.cos(a) * len, 0.045),
            rad,
            rad * 0.8,
            navy,
          ),
        );
      hand(((hh + mm / 60) / 12) * Math.PI * 2, 0.058, 0.011);
      hand((mm / 60) * Math.PI * 2, 0.092, 0.008);
      g.add(mesh(sphereGeo(0.014, 10, 8), mat(P.coral, 'satin'), [0, 0, 0.05]));
      return { obj: g };
    },
  },
  'pendant-alarm': {
    build() {
      // a little larger than when worn, so it reads from across the room
      const g = new THREE.Group();
      g.add(
        mesh(
          torusGeo(0.075, 0.008, Math.PI * 2, 32),
          mat(P.grey, 'satin'),
          [0.03, 0.008, 0],
          [Math.PI / 2, 0, 0],
          [1, 0.75, 1],
        ),
      );
      g.add(mesh(puckGeo(0.048, 0.022, 0.008, 24), mat(P.light, 'satin'), [-0.06, 0, 0.02]));
      g.add(
        mesh(
          sphereGeo(0.028, 14, 10),
          mat(P.coral, 'satin'),
          [-0.06, 0.024, 0.02],
          null,
          [1, 0.55, 1],
        ),
      );
      return { obj: g };
    },
  },
  'table-lamp': {
    build(_prop, ctx) {
      const g = new THREE.Group();
      const lit = night(ctx);
      g.add(mesh(puckGeo(0.06, 0.025, 0.01, 24), mat(P.navy, 'soft')));
      g.add(limb(v3(0, 0.02, 0), v3(0, 0.17, 0), 0.012, 0.012, mat(P.navy, 'soft')));
      g.add(
        mesh(
          latheGeo(
            'tablelampshade',
            [
              [0, 0],
              [0.09, 0],
              [0.098, 0.005],
              [0.065, 0.12],
              [0.06, 0.124],
              [0, 0.124],
            ],
            32,
          ),
          mat(P.yellow, 'matte', { glow: lit ? 0.9 : 0.25 }),
          [0, 0.13, 0],
        ),
      );
      if (lit) {
        const light = glowLight(LAMPLIGHT, 0.5, 'light:table-lamp');
        light.position.set(0, 0.2, 0);
        g.add(light);
      }
      return { obj: g };
    },
  },
  'house-number': {
    build(prop) {
      const g = new THREE.Group();
      const text = prop.text ?? '1';
      const wdt = 0.09 + 0.09 * text.length;
      g.add(mesh(rboxGeo(wdt, 0.19, 0.03, 0.014), mat(P.light, 'soft'), [0, 0, 0.015]));
      const t = strokeText(text, 0.11, mat(P.navy, 'satin'), 0.013);
      t.position.set(0, 0, 0.035);
      g.add(t);
      return { obj: g };
    },
  },
  baby: {
    faceUp: BABY.middle,
    person: true,
    build() {
      return { obj: babyLying() };
    },
  },
  cot: {
    build() {
      return { obj: cot() };
    },
  },
};

function draw(kind: string): PropDraw {
  return (
    (Object.hasOwn(PROP_DRAW, kind) ? PROP_DRAW[kind] : undefined) ??
    unknown('prop', kind, PROP_DRAW)
  );
}

const tmpQ = new THREE.Quaternion();

/** Point the object's +y along `axis`, then spin it about that axis so its +z leans toward `want`. */
function alignAxis(obj: THREE.Object3D, axis: THREE.Vector3, want: THREE.Vector3): void {
  const a = axis.clone().normalize();
  obj.quaternion.setFromUnitVectors(v3(0, 1, 0), a);
  const z0 = v3(0, 0, 1).applyQuaternion(obj.quaternion);
  const w = want.clone().addScaledVector(a, -want.dot(a)).normalize();
  const z = z0.addScaledVector(a, -z0.dot(a)).normalize();
  const ang = Math.atan2(z.clone().cross(w).dot(a), z.dot(w));
  obj.quaternion.premultiply(tmpQ.setFromAxisAngle(a, ang));
}

/** Which slot a prop takes on a surface (props fill a surface's slots in recipe order). */
export function slotPosition(
  spot: SurfaceSpot,
  index: number,
): { pos: THREE.Vector3; yaw: number } {
  const slot = spot.slots[index % spot.slots.length] ?? [0, 0, 0];
  return { pos: v3(spot.pos.x + slot[0], spot.y, spot.pos.z + slot[1]), yaw: slot[2] };
}

export interface PlaceContext extends PropContext {
  readonly spots: Readonly<Record<string, Spot>>;
  readonly camDir: THREE.Vector3;
  /** How many props each surface holds so far. */
  readonly used: Record<string, number>;
}

/** Place one recipe prop with its relation (checked beforehand). Returns the object added to `root`. */
export function placeProp(prop: SceneProp, root: THREE.Object3D, ctx: PlaceContext): THREE.Group {
  const def = draw(prop.kind);
  const meta = PROP_META[prop.kind];
  const relation = (['on', 'against', 'at'] as const).find((r) => prop[r] !== undefined);
  const spotName = relation ? prop[relation] : undefined;
  const spot =
    spotName !== undefined && Object.hasOwn(ctx.spots, spotName) ? ctx.spots[spotName] : undefined;
  if (
    !meta ||
    !relation ||
    spotName === undefined ||
    !spot ||
    !meta[relation].includes(spot.type)
  ) {
    throw new Error(`Prop "${prop.kind}" can't be placed there; check the recipe first.`);
  }
  const built = def.person
    ? withLift(ctx.lift ?? 0, () => def.build(prop, ctx))
    : def.build(prop, ctx);
  const obj = built.obj;
  obj.name = `prop:${prop.kind}`;
  root.add(obj);
  const hang = built.hang ?? 0;

  if (relation === 'on' && spot.type === 'surface') {
    const i = ctx.used[spotName] ?? 0;
    ctx.used[spotName] = i + 1;
    const s = slotPosition(spot, i);
    obj.position.copy(s.pos);
    obj.rotation.y = s.yaw;
    if (hang) obj.position.y += hang; // bags stand on their base
    if (def.faceUp !== undefined) {
      // lying face up, rolled a little toward the camera about its middle so the face shows
      const side = v3(Math.sin(s.yaw), 0, Math.cos(s.yaw)).dot(ctx.camDir) >= 0 ? 1 : -1;
      obj.rotateX(side * 0.55);
      const middle = v3(0, def.faceUp, 0);
      obj.position.add(middle.clone().sub(middle.clone().applyQuaternion(obj.quaternion)));
    }
  } else if (spot.type === 'floor') {
    obj.position.copy(spot.pos);
    obj.rotation.y = spot.yaw;
    if (hang) obj.position.y += hang;
    if (def.lies && relation === 'on') {
      // dropped: lying on its side, pointing round the spot
      obj.rotation.set(0, spot.yaw + 0.6, Math.PI / 2);
      obj.position.y += 0.022;
    }
  } else if (spot.type === 'wall' && relation === 'on') {
    obj.position.copy(spot.pos);
    obj.rotation.y = Math.atan2(spot.normal.x, spot.normal.z);
  } else if (relation === 'against' && spot.type === 'wall') {
    const base = spot.pos.clone().setY(0).addScaledVector(spot.normal, 0.2);
    const top = spot.pos.clone().setY(0.62).addScaledVector(spot.normal, 0.03);
    obj.position.copy(base);
    alignAxis(obj, top.clone().sub(base), spot.normal.clone().negate());
  } else if (relation === 'against' && spot.type === 'seat') {
    leanOnSeat(obj, spot, ctx.camDir, built.length ?? 1);
  }
  return obj;
}

/** Lean a stick against the side of the seat nearer the camera. */
function leanOnSeat(
  obj: THREE.Object3D,
  spot: SeatSpot,
  camDir: THREE.Vector3,
  length: number,
): void {
  const L = spot.lean;
  if (!L) throw new Error('This seat has nothing to lean on.');
  const yaw = spot.yaw;
  const right = v3(Math.cos(yaw), 0, -Math.sin(yaw));
  const side = right.dot(camDir) >= 0 ? 1 : -1;
  const fwd = v3(Math.sin(yaw), 0, Math.cos(yaw));
  const top = spot.pos
    .clone()
    .addScaledVector(right, side * (L.side + 0.025))
    .addScaledVector(fwd, L.z)
    .setY(L.topY + 0.12);
  const tip = spot.pos
    .clone()
    .addScaledVector(right, side * (L.side + 0.16))
    .addScaledVector(fwd, L.z + 0.1);
  const dir = top.clone().sub(tip);
  obj.position.copy(tip);
  obj.scale.setScalar(Math.min(1.2, dir.length() / length));
  alignAxis(obj, dir, right.clone().multiplyScalar(-side));
}

/**
 * Lay a cradled baby across the chest: its head at `head`, its bottom on the hand at `hand` (both in
 * world space), its back to the arm and its face up and turned to the camera.
 */
function cradle(
  obj: THREE.Object3D,
  hand: THREE.Vector3,
  head: THREE.Vector3,
  yaw: number,
  camDir: THREE.Vector3 | undefined,
): void {
  const along = head.clone().sub(hand).normalize();
  const forward = camDir ?? v3(Math.sin(yaw), 0, Math.cos(yaw));
  const want = v3(0, 0.8, 0).addScaledVector(forward, 0.6);
  const up = want.addScaledVector(along, -want.dot(along)).normalize();
  const side = along.clone().cross(up);
  obj.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(along, up, side));
  // the head's centre is BABY_HEAD in the baby's own frame
  obj.position.copy(head).sub(BABY_HEAD.clone().applyQuaternion(obj.quaternion));
}

/** A person's hand, in their body frame, for placing what they hold. */
export interface HandAnchor {
  readonly hand: THREE.Vector3;
  readonly dir: THREE.Vector3;
  readonly tip: THREE.Vector3 | null;
}

/** Put a held prop into a person's hand. */
export function placeHeld(
  kind: string,
  anchor: HandAnchor,
  person: { readonly group: THREE.Object3D; readonly yaw: number },
  root: THREE.Object3D,
  ctx: PropContext,
): THREE.Group {
  const def = draw(kind);
  const grip = PROP_META[kind]?.grip;
  if (!grip) throw new Error(`"${kind}" can't be held.`);
  const built = def.person
    ? withLift(ctx.lift ?? 0, () => def.build({ kind }, ctx))
    : def.build({ kind }, ctx);
  const obj = built.obj;
  obj.name = `held:${kind}`;
  root.add(obj);
  const toWorld = (p: THREE.Vector3) => p.clone().applyMatrix4(person.group.matrixWorld);
  const H = toWorld(anchor.hand);
  if (grip === 'stick') {
    const tip = toWorld(anchor.tip ?? anchor.hand.clone().setY(0));
    const top = H.clone().add(v3(0, -0.035, 0));
    const dir = top.clone().sub(tip);
    obj.position.copy(tip);
    obj.scale.setScalar(dir.length() / (built.length ?? 1));
    alignAxis(obj, dir, v3(Math.sin(person.yaw), 0, Math.cos(person.yaw)));
  } else if (grip === 'small') {
    obj.position.copy(H).add(v3(0, -0.05, 0));
    obj.rotation.y = person.yaw;
  } else if (grip === 'cradle') {
    const head = toWorld(anchor.tip ?? anchor.hand.clone().sub(anchor.dir));
    cradle(obj, H, head, person.yaw, ctx.camDir);
  } else {
    obj.position.copy(H);
    obj.rotation.y = person.yaw;
  }
  return obj;
}

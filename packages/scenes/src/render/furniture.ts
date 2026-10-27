// Furniture. Every piece is a THREE.Group with its origin on the floor at its centre and its front
// facing +z. Seats also carry `seat`: seat height, where the hands rest, where a stick leans (all
// piece-local). Forms are chunky with generous bevels, like toys.
import * as THREE from 'three';
import {
  P,
  block,
  latheGeo,
  limb,
  mat,
  mesh,
  puckGeo,
  rboxGeo,
  shade,
  sphereGeo,
  v3,
} from './base.js';

/** Where a seated person's hands rest. */
export type Rest =
  | { readonly kind: 'lap' }
  | { readonly kind: 'table'; readonly y: number; readonly z: number }
  | { readonly kind: 'armrest'; readonly x: number; readonly y: number; readonly z?: number };

/** Where a stick leans against a seat. */
export interface Lean {
  readonly side: number;
  readonly z: number;
  readonly topY: number;
}

export interface SeatInfo {
  readonly seatY: number;
  readonly rest: Rest;
  readonly lean: Lean;
  readonly recline: number;
}

export type SeatPiece = THREE.Group & { seat: SeatInfo };

function legs4(
  g: THREE.Group,
  w: number,
  d: number,
  h: number,
  r: number,
  material: THREE.Material,
  inset = 0.05,
): void {
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      g.add(
        limb(
          v3(sx * (w / 2 - inset), 0.02, sz * (d / 2 - inset)),
          v3(sx * (w / 2 - inset), h, sz * (d / 2 - inset)),
          r,
          r * 1.1,
          material,
        ),
      );
    }
  }
}

/** A chunky wooden chair with a cushion. Seat top at 0.27. */
export function chair({
  cushion = P.yellow,
  wood = P.wood,
}: { cushion?: string; wood?: string } = {}): SeatPiece {
  const g = new THREE.Group();
  const wm = mat(wood, 'soft');
  legs4(g, 0.38, 0.36, 0.19, 0.032, wm, 0.05);
  g.add(block(0.42, 0.06, 0.4, 0.028, wm, 0, 0.17, 0));
  g.add(block(0.37, 0.05, 0.35, 0.024, mat(cushion), 0, 0.22, 0.008));
  for (const sx of [-1, 1])
    g.add(limb(v3(sx * 0.165, 0.2, -0.175), v3(sx * 0.165, 0.6, -0.19), 0.03, 0.028, wm));
  g.add(mesh(rboxGeo(0.42, 0.15, 0.065, 0.032), wm, [0, 0.57, -0.19]));
  return Object.assign(g, {
    seat: {
      seatY: 0.27,
      rest: { kind: 'lap' },
      lean: { side: 0.25, z: 0.06, topY: 0.42 },
      recline: 0,
    } as const,
  });
}

/** A rounded upholstered armchair. Seat top at 0.27, arm tops at 0.45. */
export function armchair({ colour = P.coral }: { colour?: string } = {}): SeatPiece {
  const g = new THREE.Group();
  const c = mat(colour);
  const seam = mat(shade(colour, 0.07));
  const W = 0.76;
  const D = 0.68;
  g.add(block(W - 0.04, 0.17, D - 0.06, 0.07, c, 0, 0.05, 0.01));
  g.add(block(W - 0.3, 0.08, D - 0.16, 0.04, seam, 0, 0.19, 0.06));
  for (const sx of [-1, 1]) {
    g.add(block(0.16, 0.38, D, 0.075, c, sx * (W / 2 - 0.08), 0.04, 0));
    g.add(mesh(rboxGeo(0.17, 0.09, D + 0.01, 0.045), c, [sx * (W / 2 - 0.08), 0.42, 0.0]));
  }
  g.add(block(W, 0.68, 0.18, 0.085, c, 0, 0.04, -D / 2 + 0.09));
  g.add(block(W - 0.34, 0.36, 0.09, 0.045, seam, 0, 0.26, -D / 2 + 0.21));
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      g.add(
        mesh(puckGeo(0.032, 0.05, 0.014, 16), mat(P.woodDark, 'soft'), [
          sx * (W / 2 - 0.08),
          0,
          sz * (D / 2 - 0.08),
        ]),
      );
    }
  }
  return Object.assign(g, {
    seat: {
      seatY: 0.27,
      rest: { kind: 'armrest', x: W / 2 - 0.1, y: 0.47, z: 0.06 },
      lean: { side: W / 2 + 0.03, z: 0.2, topY: 0.46 },
      recline: -0.05,
    } as const,
  });
}

/** A soft round pouffe. Seat top at 0.27. */
export function pouffe({ colour = P.blue }: { colour?: string } = {}): SeatPiece {
  const g = new THREE.Group();
  g.add(mesh(puckGeo(0.22, 0.27, 0.09, 40), mat(colour)));
  g.add(mesh(sphereGeo(0.03, 12, 8), mat(shade(colour, 0.15)), [0, 0.27, 0], null, [1, 0.4, 1]));
  return Object.assign(g, {
    seat: {
      seatY: 0.27,
      rest: { kind: 'lap' },
      lean: { side: 0.24, z: 0, topY: 0.27 },
      recline: 0.04,
    } as const,
  });
}

/** A round pedestal table. Top at 0.5. */
export function roundTable({
  r = 0.42,
  wood = P.wood,
}: { r?: number; wood?: string } = {}): THREE.Group {
  const g = new THREE.Group();
  const wm = mat(wood, 'soft');
  g.add(mesh(puckGeo(0.18, 0.045, 0.02), mat(P.woodDark, 'soft'), [0, 0, 0]));
  g.add(limb(v3(0, 0.03, 0), v3(0, 0.45, 0), 0.055, 0.045, mat(P.woodDark, 'soft')));
  g.add(mesh(puckGeo(r, 0.06, 0.028, 56), wm, [0, 0.44, 0]));
  return g;
}

/** A small round plant stand. Top at 0.55. */
export function plantStand({
  r = 0.2,
  wood = P.wood,
}: { r?: number; wood?: string } = {}): THREE.Group {
  const g = new THREE.Group();
  g.add(mesh(puckGeo(0.14, 0.04, 0.018), mat(P.woodDark, 'soft'), [0, 0, 0]));
  g.add(limb(v3(0, 0.03, 0), v3(0, 0.5, 0), 0.035, 0.03, mat(P.woodDark, 'soft')));
  g.add(mesh(puckGeo(r, 0.055, 0.026, 44), mat(wood, 'soft'), [0, 0.495, 0]));
  return g;
}

/** A low round coffee table. Top at 0.27. */
export function coffeeTable({
  r = 0.27,
  wood = P.wood,
}: { r?: number; wood?: string } = {}): THREE.Group {
  const g = new THREE.Group();
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2 + 0.5;
    g.add(
      limb(
        v3(Math.cos(a) * r * 0.62, 0.015, Math.sin(a) * r * 0.62),
        v3(Math.cos(a) * r * 0.55, 0.23, Math.sin(a) * r * 0.55),
        0.026,
        0.03,
        mat(P.woodDark, 'soft'),
      ),
    );
  }
  g.add(mesh(puckGeo(r, 0.055, 0.026, 48), mat(wood, 'soft'), [0, 0.215, 0]));
  return g;
}

/** A sideboard with two doors. Top at 0.5. */
export function sideboard({
  w = 0.86,
  colour = P.light,
}: { w?: number; colour?: string } = {}): THREE.Group {
  const g = new THREE.Group();
  const D = 0.36;
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      g.add(
        limb(
          v3(sx * (w / 2 - 0.07), 0.0, sz * (D / 2 - 0.07)),
          v3(sx * (w / 2 - 0.07), 0.09, sz * (D / 2 - 0.07)),
          0.025,
          0.02,
          mat(P.woodDark, 'soft'),
        ),
      );
    }
  }
  g.add(block(w, 0.36, D, 0.05, mat(colour), 0, 0.085, 0));
  g.add(block(w + 0.03, 0.06, D + 0.03, 0.028, mat(P.wood, 'soft'), 0, 0.44, 0));
  for (const sx of [-1, 1]) {
    g.add(
      block(
        w / 2 - 0.06,
        0.27,
        0.024,
        0.016,
        mat(shade(colour, 0.04)),
        sx * (w / 4 - 0.005),
        0.13,
        D / 2,
      ),
    );
    g.add(mesh(sphereGeo(0.02, 12, 8), mat(P.navy, 'satin'), [sx * 0.05, 0.27, D / 2 + 0.02]));
  }
  return g;
}

/** Base cabinets (blue) with a light worktop and a two-ring hob. Top at 0.58. */
export function counter({
  length = 1.3,
  colour = P.blue,
}: { length?: number; colour?: string } = {}): THREE.Group {
  const g = new THREE.Group();
  const D = 0.44;
  g.add(block(length - 0.04, 0.06, D - 0.06, 0.025, mat(P.navy, 'soft'), 0, 0, -0.02));
  g.add(block(length, 0.47, D - 0.02, 0.04, mat(colour), 0, 0.05, -0.01));
  g.add(block(length + 0.04, 0.07, D + 0.03, 0.03, mat(P.light, 'soft'), 0, 0.51, 0));
  const doors = Math.max(2, Math.round(length / 0.42));
  const dw = length / doors;
  for (let i = 0; i < doors; i++) {
    const x = -length / 2 + dw * (i + 0.5);
    g.add(
      block(dw - 0.05, 0.37, 0.024, 0.018, mat(shade(colour, 0.06, P.light)), x, 0.1, D / 2 - 0.01),
    );
    g.add(mesh(rboxGeo(0.07, 0.022, 0.02, 0.01), mat(P.navy, 'satin'), [x, 0.4, D / 2 + 0.014]));
  }
  const hx = length / 2 - 0.3;
  for (const dx of [-0.09, 0.09])
    g.add(mesh(puckGeo(0.06, 0.014, 0.006, 24), mat(P.navy, 'satin'), [hx + dx, 0.578, 0.0]));
  return g;
}

/** A small desk with a drawer block. Top at 0.5. */
export function desk({
  w = 0.95,
  d = 0.52,
  colour = P.light,
}: { w?: number; d?: number; colour?: string } = {}): THREE.Group {
  const g = new THREE.Group();
  const wm = mat(P.wood, 'soft');
  g.add(block(0.3, 0.42, d - 0.06, 0.04, mat(colour), w / 2 - 0.18, 0.0, 0));
  for (let i = 0; i < 2; i++) {
    g.add(
      block(
        0.25,
        0.16,
        0.024,
        0.014,
        mat(shade(colour, 0.05)),
        w / 2 - 0.18,
        0.04 + i * 0.19,
        d / 2 - 0.03,
      ),
    );
    g.add(
      mesh(rboxGeo(0.06, 0.02, 0.02, 0.009), mat(P.navy, 'satin'), [
        w / 2 - 0.18,
        0.15 + i * 0.19,
        d / 2 - 0.005,
      ]),
    );
  }
  for (const sz of [-1, 1])
    g.add(
      limb(
        v3(-w / 2 + 0.06, 0.0, sz * (d / 2 - 0.06)),
        v3(-w / 2 + 0.06, 0.44, sz * (d / 2 - 0.06)),
        0.03,
        0.03,
        wm,
      ),
    );
  g.add(block(w, 0.06, d, 0.028, wm, 0, 0.44, 0));
  return g;
}

/** Warm lamplight, for lamps that are on at night (VISUAL-CONTRACT 3, B106). */
export const LAMPLIGHT = '#FFC98A';
/** A laptop screen's cool light at night. */
export const SCREENLIGHT = '#CFE0FF';

/** A light with no shadow (lamps and screens at night), named so tests can find it. */
export function glowLight(colour: string, intensity: number, name: string): THREE.PointLight {
  // a gentler falloff than the physical one, so a lamp by a wall warms it without a white blaze
  const l = new THREE.PointLight(colour, intensity, 0, 1.2);
  l.name = name;
  return l;
}

/**
 * An open laptop, screen toward -z (its back to whoever faces the desk from the front). `lit` (at
 * night) makes the screen brighter and lets it light whoever sits at it.
 */
export function laptop({ lit = false }: { lit?: boolean } = {}): THREE.Group {
  const g = new THREE.Group();
  const shell = mat(P.grey, 'satin');
  g.add(mesh(rboxGeo(0.32, 0.018, 0.22, 0.008), shell, [0, 0.009, 0]));
  const lid = new THREE.Group();
  lid.add(mesh(rboxGeo(0.32, 0.21, 0.016, 0.008), shell, [0, 0.105, 0]));
  lid.add(
    mesh(
      rboxGeo(0.28, 0.17, 0.004, 0.002),
      mat(P.paleBlue, 'satin', { glow: lit ? 1.1 : 0.5 }),
      [0, 0.105, -0.01],
    ),
  );
  if (lit) {
    const light = glowLight(SCREENLIGHT, 0.45, 'light:screen');
    light.position.set(0, 0.11, -0.2);
    lid.add(light);
  }
  lid.position.set(0, 0.018, 0.105);
  lid.rotation.x = 0.28;
  g.add(lid);
  return g;
}

/** A floor lamp: puck base, thin pole, yellow shade with a warm glow; `lit` at night. */
export function floorLamp({
  h = 1.2,
  shadeCol = P.yellow,
  lit = false,
}: { h?: number; shadeCol?: string; lit?: boolean } = {}): THREE.Group {
  const g = new THREE.Group();
  g.add(mesh(puckGeo(0.14, 0.04, 0.018), mat(P.navy, 'soft'), [0, 0, 0]));
  g.add(limb(v3(0, 0.03, 0), v3(0, h - 0.12, 0), 0.018, 0.016, mat(P.navy, 'soft')));
  g.add(
    mesh(
      latheGeo(
        'lampshade',
        [
          [0.0, 0],
          [0.2, 0],
          [0.215, 0.008],
          [0.15, 0.25],
          [0.138, 0.256],
          [0.0, 0.256],
        ],
        44,
      ),
      mat(shadeCol, 'matte', { glow: lit ? 0.9 : 0.25 }),
      [0, h - 0.2, 0],
    ),
  );
  if (lit) {
    const light = glowLight(LAMPLIGHT, 0.9, 'light:lamp');
    light.position.set(0, h - 0.1, 0);
    g.add(light);
  }
  return g;
}

/**
 * A white wooden baby cot with bars, long axis along x, front +z, origin on the floor at its
 * centre. Its mattress top is at `COT.mattress`.
 */
export const COT = { length: 0.8, width: 0.44, rail: 0.6, mattress: 0.33 } as const;

export function cot(): THREE.Group {
  const g = new THREE.Group();
  const wood = mat(P.light, 'soft');
  const { length: L, width: W, rail: H, mattress: M } = COT;
  const x = L / 2;
  const z = W / 2;
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      g.add(limb(v3(sx * x, 0.0, sz * z), v3(sx * x, H + 0.02, sz * z), 0.026, 0.024, wood));
      g.add(mesh(sphereGeo(0.034, 16, 12), wood, [sx * x, H + 0.045, sz * z]));
    }
  }
  // rails along both sides and both ends, at the top and under the mattress
  for (const y of [M - 0.09, H]) {
    for (const sz of [-1, 1]) g.add(mesh(rboxGeo(L, 0.04, 0.034, 0.016), wood, [0, y, sz * z]));
    for (const sx of [-1, 1]) g.add(mesh(rboxGeo(0.034, 0.04, W, 0.016), wood, [sx * x, y, 0]));
  }
  // bars
  const sideBars = 9;
  for (let i = 1; i <= sideBars; i++) {
    const bx = -x + (L * i) / (sideBars + 1);
    for (const sz of [-1, 1])
      g.add(limb(v3(bx, M - 0.09, sz * z), v3(bx, H, sz * z), 0.012, 0.012, wood));
  }
  const endBars = 4;
  for (let i = 1; i <= endBars; i++) {
    const bz = -z + (W * i) / (endBars + 1);
    for (const sx of [-1, 1])
      g.add(limb(v3(sx * x, M - 0.09, bz), v3(sx * x, H, bz), 0.012, 0.012, wood));
  }
  // the mattress, in a pale sheet
  g.add(block(L - 0.05, 0.08, W - 0.05, 0.03, mat(P.paleBlue, 'soft'), 0, M - 0.08, 0));
  return g;
}

/** A single bed, long axis along z, head at -z. Mattress and duvet top at 0.3. */
export function bed({
  duvet = P.yellow,
  wood = P.wood,
}: { duvet?: string; wood?: string } = {}): THREE.Group {
  const g = new THREE.Group();
  const L = 1.35;
  const W = 0.78;
  const wm = mat(wood, 'soft');
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1])
      g.add(
        mesh(puckGeo(0.035, 0.06, 0.012, 16), mat(P.woodDark, 'soft'), [
          sx * (W / 2 - 0.06),
          0,
          sz * (L / 2 - 0.08),
        ]),
      );
  }
  g.add(block(W + 0.04, 0.12, L, 0.045, wm, 0, 0.05, 0));
  g.add(block(W - 0.02, 0.1, L - 0.06, 0.045, mat(P.light), 0, 0.165, 0.0));
  g.add(block(W + 0.03, 0.06, L * 0.62, 0.035, mat(duvet), 0, 0.245, L * 0.17));
  g.add(block(W + 0.035, 0.066, 0.1, 0.03, mat(P.light), 0, 0.243, L * 0.17 - L * 0.31 + 0.05));
  g.add(block(W * 0.62, 0.09, 0.26, 0.045, mat(P.light), 0, 0.26, -L / 2 + 0.2));
  g.add(block(W + 0.06, 0.64, 0.07, 0.04, wm, 0, 0.02, -L / 2 - 0.02));
  return g;
}

/** A bedside table with a drawer. Top at 0.45. */
export function bedsideTable({ colour = P.light }: { colour?: string } = {}): THREE.Group {
  const g = new THREE.Group();
  g.add(block(0.36, 0.41, 0.32, 0.04, mat(colour), 0, 0.0, 0));
  g.add(block(0.38, 0.045, 0.34, 0.02, mat(P.wood, 'soft'), 0, 0.405, 0));
  g.add(block(0.3, 0.12, 0.02, 0.012, mat(shade(colour, 0.05)), 0, 0.24, 0.16));
  g.add(mesh(sphereGeo(0.018, 12, 8), mat(P.navy, 'satin'), [0, 0.3, 0.18]));
  return g;
}

/**
 * A hospital bed on wheels, long axis along z, head at -z, backrest raised. Mattress top at 0.42.
 * The rail is on the bed's -x side.
 */
export function hospitalBed({ blanket = P.blue }: { blanket?: string } = {}): THREE.Group {
  const g = new THREE.Group();
  const L = 1.3;
  const W = 0.7;
  const top = 0.42;
  const hinge = -L / 2 + 0.42;
  const grey = mat(P.grey, 'satin');
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      g.add(
        limb(
          v3(sx * (W / 2 - 0.07), 0.06, sz * (L / 2 - 0.1)),
          v3(sx * (W / 2 - 0.07), 0.27, sz * (L / 2 - 0.1)),
          0.022,
          0.022,
          grey,
        ),
      );
      g.add(
        mesh(
          sphereGeo(0.04, 14, 10),
          mat(P.navy, 'soft'),
          [sx * (W / 2 - 0.07), 0.04, sz * (L / 2 - 0.1)],
          null,
          [0.6, 1, 1],
        ),
      );
    }
  }
  g.add(block(W, 0.06, L, 0.025, grey, 0, 0.26, 0));
  g.add(block(W - 0.04, 0.1, L / 2 - hinge, 0.04, mat(P.light), 0, 0.32, (hinge + L / 2) / 2));
  const back = new THREE.Group();
  back.add(block(W - 0.04, 0.6, 0.1, 0.04, mat(P.light), 0, 0, -0.05));
  back.add(block(W * 0.6, 0.26, 0.09, 0.045, mat(P.light, 'soft'), 0, 0.3, 0.04));
  back.position.set(0, top - 0.05, hinge);
  back.rotation.x = -0.5;
  g.add(back);
  g.add(block(W + 0.04, 0.5, 0.06, 0.03, grey, 0, 0.3, -L / 2));
  g.add(block(W + 0.04, 0.26, 0.06, 0.03, grey, 0, 0.3, L / 2));
  g.add(
    block(
      W + 0.02,
      0.2,
      L / 2 - hinge + 0.04,
      0.08,
      mat(blanket),
      0,
      top - 0.03,
      (hinge + L / 2) / 2 + 0.04,
    ),
  );
  for (const y of [top + 0.1, top + 0.2])
    g.add(
      limb(
        v3(-W / 2 - 0.02, y, hinge - 0.15),
        v3(-W / 2 - 0.02, y, hinge + 0.35),
        0.016,
        0.016,
        grey,
      ),
    );
  for (const z of [hinge - 0.15, hinge + 0.35])
    g.add(limb(v3(-W / 2 - 0.02, top, z), v3(-W / 2 - 0.02, top + 0.2, z), 0.016, 0.016, grey));
  return g;
}

/** A wall strip of bed-head services: a light rail with oxygen and call points. */
export function medicalPanel({ w = 0.95 }: { w?: number } = {}): THREE.Group {
  const g = new THREE.Group();
  g.add(mesh(rboxGeo(w, 0.13, 0.05, 0.022), mat(P.light, 'soft'), [0, 0, 0.025]));
  [P.green, P.blue, P.yellow, P.coral].forEach((c, i) => {
    g.add(
      mesh(
        puckGeo(0.025, 0.02, 0.008, 16),
        mat(c, 'satin'),
        [-w / 2 + 0.16 + i * 0.1, 0, 0.05],
        [Math.PI / 2, 0, 0],
      ),
    );
  });
  return g;
}

/** A gathered privacy curtain hanging from a rail, along z. */
export function curtain({
  length = 0.5,
  h = 1.35,
  colour = P.paleLav,
}: { length?: number; h?: number; colour?: string } = {}): THREE.Group {
  const g = new THREE.Group();
  const cm = mat(shade(colour, 0.12, P.lavender));
  g.add(
    limb(
      v3(0, h + 0.03, -length / 2 - 0.05),
      v3(0, h + 0.03, length / 2 + 0.05),
      0.014,
      0.014,
      mat(P.grey, 'satin'),
    ),
  );
  const n = 6;
  for (let i = 0; i < n; i++) {
    const z = -length / 2 + (length * i) / (n - 1);
    g.add(limb(v3((i % 2) * 0.03, 0.2, z), v3((i % 2) * 0.03, h, z), 0.05, 0.045, cm));
  }
  return g;
}

/** A plain waiting-room chair: grey legs, blue vinyl seat and back. Seat top at 0.27. */
export function plainChair({ colour = P.blue }: { colour?: string } = {}): SeatPiece {
  const g = new THREE.Group();
  const grey = mat(P.grey, 'satin');
  legs4(g, 0.38, 0.36, 0.2, 0.02, grey, 0.05);
  g.add(block(0.42, 0.07, 0.4, 0.03, mat(colour), 0, 0.2, 0));
  for (const sx of [-1, 1])
    g.add(limb(v3(sx * 0.17, 0.22, -0.18), v3(sx * 0.17, 0.5, -0.2), 0.016, 0.016, grey));
  g.add(mesh(rboxGeo(0.42, 0.24, 0.06, 0.03), mat(colour), [0, 0.52, -0.2]));
  return Object.assign(g, {
    seat: {
      seatY: 0.27,
      rest: { kind: 'lap' },
      lean: { side: 0.24, z: 0.06, topY: 0.42 },
      recline: 0,
    } as const,
  });
}

/** A water cooler: a light cabinet with a pale blue bottle. */
export function waterCooler(): THREE.Group {
  const g = new THREE.Group();
  g.add(block(0.3, 0.62, 0.3, 0.04, mat(P.light), 0, 0, 0));
  g.add(mesh(rboxGeo(0.06, 0.04, 0.03, 0.012), mat(P.blue, 'satin'), [0, 0.5, 0.16]));
  g.add(mesh(puckGeo(0.11, 0.3, 0.05, 32), mat(P.paleBlue, 'satin', { glow: 0.25 }), [0, 0.62, 0]));
  return g;
}

/** A bath along x with its open side facing +z: a rim round a pale inside. Rim top at 0.5. */
export function bath({ L = 1.25, D = 0.62 }: { L?: number; D?: number } = {}): THREE.Group {
  const g = new THREE.Group();
  const m = mat(P.light, 'soft');
  const t = 0.09;
  const H = 0.5;
  g.add(block(L, H, t, 0.04, m, 0, 0, D / 2 - t / 2));
  g.add(block(L, H, t, 0.04, m, 0, 0, -D / 2 + t / 2));
  for (const sx of [-1, 1]) g.add(block(t, H, D, 0.04, m, sx * (L / 2 - t / 2), 0, 0));
  g.add(block(L - 0.1, 0.16, D - 0.1, 0.05, mat(P.paleBlue), 0, 0, 0));
  g.add(
    limb(
      v3(-L / 2 + 0.12, H, -D / 2 + 0.06),
      v3(-L / 2 + 0.12, H + 0.14, -D / 2 + 0.06),
      0.018,
      0.018,
      mat(P.grey, 'satin'),
    ),
  );
  g.add(
    limb(
      v3(-L / 2 + 0.12, H + 0.14, -D / 2 + 0.06),
      v3(-L / 2 + 0.12, H + 0.12, -D / 2 + 0.16),
      0.016,
      0.014,
      mat(P.grey, 'satin'),
    ),
  );
  for (const dx of [-0.07, 0.07])
    g.add(
      mesh(sphereGeo(0.024, 12, 8), mat(P.yellow, 'satin'), [
        -L / 2 + 0.12 + dx,
        H + 0.02,
        -D / 2 + 0.06,
      ]),
    );
  return g;
}

/** A pedestal basin. Top at 0.66. */
export function sink(): THREE.Group {
  const g = new THREE.Group();
  const m = mat(P.light, 'soft');
  g.add(limb(v3(0, 0, -0.04), v3(0, 0.55, -0.04), 0.075, 0.06, m));
  g.add(block(0.44, 0.12, 0.32, 0.055, m, 0, 0.54, 0));
  g.add(mesh(rboxGeo(0.32, 0.02, 0.2, 0.01), mat(P.paleBlue), [0, 0.655, 0.02]));
  g.add(limb(v3(0, 0.66, -0.13), v3(0, 0.74, -0.13), 0.014, 0.014, mat(P.grey, 'satin')));
  g.add(limb(v3(0, 0.74, -0.13), v3(0, 0.72, -0.06), 0.013, 0.012, mat(P.grey, 'satin')));
  return g;
}

/** A towel rail with a towel, for a wall facing +z. */
export function towelRail({ colour = P.coral }: { colour?: string } = {}): THREE.Group {
  const g = new THREE.Group();
  g.add(limb(v3(-0.22, 0, 0.06), v3(0.22, 0, 0.06), 0.014, 0.014, mat(P.grey, 'satin')));
  g.add(mesh(rboxGeo(0.34, 0.5, 0.035, 0.016), mat(colour), [0, -0.22, 0.075]));
  g.add(mesh(rboxGeo(0.34, 0.05, 0.04, 0.016), mat(P.light), [0, -0.38, 0.078]));
  return g;
}

/** An interior door on a wall facing +z, closed. */
export function interiorDoor({
  w = 0.62,
  h = 1.32,
  colour = P.light,
}: { w?: number; h?: number; colour?: string } = {}): THREE.Group {
  const g = new THREE.Group();
  const fm = mat(P.light, 'soft');
  for (const sx of [-1, 1])
    g.add(
      mesh(rboxGeo(0.05, h + 0.03, 0.04, 0.016), fm, [sx * (w / 2 + 0.01), (h + 0.03) / 2, 0.02]),
    );
  g.add(mesh(rboxGeo(w + 0.12, 0.05, 0.045, 0.02), fm, [0, h + 0.03, 0.022]));
  g.add(mesh(rboxGeo(w - 0.02, h - 0.01, 0.035, 0.016), mat(colour), [0, h / 2, 0.018]));
  for (const [y, hh] of [
    [h * 0.7, h * 0.36],
    [h * 0.27, h * 0.36],
  ] as const) {
    g.add(mesh(rboxGeo(w - 0.16, hh, 0.012, 0.01), mat(shade(colour, 0.06)), [0, y, 0.038]));
  }
  g.add(mesh(sphereGeo(0.026, 12, 8), mat(P.yellow, 'satin'), [w / 2 - 0.08, h * 0.48, 0.05]));
  return g;
}

/** A cork pinboard with a few notes, for walls. */
export function pinboard({ w = 0.5, h = 0.34 }: { w?: number; h?: number } = {}): THREE.Group {
  const g = new THREE.Group();
  g.add(mesh(rboxGeo(w, h, 0.03, 0.014), mat(P.woodDark, 'soft'), [0, 0, 0.015]));
  const notes = [
    [-0.14, 0.06, P.yellow, 0.1],
    [0.0, 0.08, P.green, -0.08],
    [0.14, 0.04, P.coral, 0.12],
    [-0.06, -0.08, P.light, -0.05],
    [0.12, -0.08, P.blue, 0.06],
  ] as const;
  for (const [x, y, c, r] of notes)
    g.add(mesh(rboxGeo(0.1, 0.09, 0.008, 0.004), mat(c, 'soft'), [x, y, 0.034], [0, 0, r]));
  return g;
}

// Settings. Each setting kind is a function of the recipe's setting block that returns
// { spots, bounds, size, build(ctx) }. Spots are the named places a recipe can use, in world
// space; their names, types and descriptions are in the vocabulary. build() adds the shell and
// the fixed furniture, and builds seat furniture turned to whoever sits there.
//
// World frame: y up, floor top at y=0, the camera looks from +x/+z, so the back wall (z = -d/2)
// is upper right on screen and the left wall (x = -w/2) upper left.
import * as THREE from 'three';
import { ACCENT_NAMES, WALL_NAMES } from '../recipe/vocabulary.js';
import {
  P,
  block,
  limb,
  mat,
  mesh,
  puckGeo,
  rboxGeo,
  shade,
  sphereGeo,
  unknown,
  v3,
} from './base.js';
import {
  armchair,
  bath,
  bed,
  bedsideTable,
  chair,
  coffeeTable,
  counter,
  curtain,
  desk,
  glowLight,
  hospitalBed,
  interiorDoor,
  LAMPLIGHT,
  medicalPanel,
  pinboard,
  plainChair,
  plantStand,
  pouffe,
  roundTable,
  sideboard,
  sink,
  towelRail,
  waterCooler,
} from './furniture.js';
import type { Lean, Rest, SeatPiece } from './furniture.js';

const SLAB = 0.15;

/** A place to sit: a chair or sofa the setting builds turned toward its sitter, or part of a bed. */
export interface SeatSpot {
  readonly type: 'seat';
  readonly pos: THREE.Vector3;
  /** Set when the seat is built, turned toward its sitter within `turn`. */
  yaw: number;
  /** How far (radians) the seat may turn toward its sitter. */
  readonly turn: number;
  /** Built only when used. */
  readonly optional?: boolean;
  /** Part of a piece the setting builds itself (a bed): seatY, rest and lean are given here. */
  readonly fixed?: boolean;
  /** A bed: the place for `sit-up`. */
  readonly bed?: boolean;
  readonly furniture?: () => SeatPiece;
  seatY?: number;
  recline?: number;
  rest?: Rest;
  lean?: Lean;
}

export interface SurfaceSpot {
  readonly type: 'surface';
  readonly pos: THREE.Vector3;
  readonly y: number;
  readonly yaw: number;
  /** Slot offsets and yaws, in world space. */
  readonly slots: readonly (readonly [number, number, number])[];
  readonly optional?: boolean;
}

export interface FloorSpot {
  readonly type: 'floor';
  readonly pos: THREE.Vector3;
  readonly yaw: number;
}

export interface WallSpot {
  readonly type: 'wall';
  readonly pos: THREE.Vector3;
  readonly normal: THREE.Vector3;
}

export interface TargetSpot {
  readonly type: 'target';
  readonly pos: THREE.Vector3;
}

export type Spot = SeatSpot | SurfaceSpot | FloorSpot | WallSpot | TargetSpot;

export interface BuildContext {
  /** The yaw each seat's sitter wants. */
  readonly seatYaw: Readonly<Record<string, number>>;
  /** The spots people and props use. */
  readonly used: ReadonlySet<string>;
  readonly seed: number;
  readonly light: string;
}

export interface BuiltSetting {
  readonly spots: Record<string, Spot>;
  readonly bounds: THREE.Box3;
  readonly size: { readonly w: number; readonly d: number; readonly h: number };
  build(ctx: BuildContext): THREE.Group;
}

type SettingOptions = Readonly<Record<string, string | undefined>>;

// Named colour choices for options, so one setting can be different homes.
export const WALLS: Readonly<Record<(typeof WALL_NAMES)[number], string>> = {
  cream: P.cream,
  pink: P.pink,
  blue: P.paleBlue,
  green: P.paleGreen,
  lavender: P.paleLav,
  white: P.light,
};
export const ACCENTS: Readonly<Record<(typeof ACCENT_NAMES)[number], string>> = {
  coral: P.coral,
  yellow: P.yellow,
  blue: P.blue,
  green: P.green,
  lavender: P.lavender,
};

const wallColour = (name: string | undefined, fallback: keyof typeof WALLS): string =>
  name !== undefined && Object.hasOwn(WALLS, name)
    ? WALLS[name as keyof typeof WALLS]
    : WALLS[fallback];
const accentColour = (name: string | undefined, fallback: keyof typeof ACCENTS): string =>
  name !== undefined && Object.hasOwn(ACCENTS, name)
    ? ACCENTS[name as keyof typeof ACCENTS]
    : ACCENTS[fallback];

/** Wall and floor material: calibrated as walls, with a faint self-glow standing in for bounce light. */
const wallMat = (c: string, k = 0.22) => mat(c, 'matte', { glow: k }, 'wall');
const floorMat = (c: string) => mat(c, 'soft');

/** At night there is little bounce light, so walls glow less and the room's lamps show. */
const NIGHT_WALL_GLOW = 0.07;
const isNight = (ctx: BuildContext): boolean => ctx.light === 'night';
/** The walls' glow for this light: the daytime default (undefined), or the night's (B106). */
const wallGlow = (ctx: BuildContext): number | undefined =>
  isNight(ctx) ? NIGHT_WALL_GLOW : undefined;

function roomShell({
  w,
  d,
  h,
  t = 0.12,
  floor,
  wall,
  slabSide,
  skirting = P.light,
  glow,
}: {
  w: number;
  d: number;
  h: number;
  t?: number;
  floor: string;
  wall: string;
  slabSide: string;
  skirting?: string;
  /** The walls' self-glow, when not the daytime default (at night). */
  glow?: number | undefined;
}): THREE.Group {
  const g = new THREE.Group();
  g.add(block(w + t, SLAB - 0.035, d + t, 0.045, mat(slabSide, 'soft'), -t / 2, -SLAB, -t / 2));
  g.add(block(w + t, 0.04, d + t, 0.02, floorMat(floor), -t / 2, -0.04, -t / 2));
  const wm = glow === undefined ? wallMat(wall) : wallMat(wall, glow);
  g.add(block(w + t, h, t, 0.035, wm, -t / 2, -0.005, -d / 2 - t / 2));
  g.add(block(t, h, d, 0.035, wm, -w / 2 - t / 2, -0.005, 0));
  const sk = mat(skirting, 'soft');
  g.add(block(w, 0.08, 0.022, 0.01, sk, 0, 0, -d / 2 + 0.011));
  g.add(block(0.022, 0.08, d, 0.01, sk, -w / 2 + 0.011, 0, 0));
  return g;
}

function windowPane({
  ww = 0.62,
  wh = 0.6,
  light = 'afternoon',
}: {
  ww?: number;
  wh?: number;
  light?: string;
}): THREE.Group {
  // a window centred at its own origin, facing +z; at evening the sky outside is dusk
  if (light === 'night') return nightWindow(ww, wh);
  const g = new THREE.Group();
  const fm = mat(P.light, 'soft');
  const dusk = light === 'evening';
  const sky = dusk
    ? mat(shade(P.lavender, 0.45, P.navy), 'satin', { glow: 0.25 })
    : mat(shade(P.blue, 0.45, P.light), 'satin', { glow: 0.35 });
  g.add(mesh(rboxGeo(ww, wh, 0.05, 0.025), fm, [0, 0, 0.015]));
  g.add(mesh(rboxGeo(ww - 0.09, wh - 0.09, 0.02, 0.008), sky, [0, 0, 0.03]));
  if (dusk)
    g.add(
      mesh(
        sphereGeo(0.035, 16, 12),
        mat(P.yellow, 'satin', { glow: 0.9 }),
        [ww * 0.22, wh * 0.24, 0.04],
        null,
        [1, 1, 0.3],
      ),
    );
  g.add(mesh(rboxGeo(0.032, wh - 0.09, 0.03, 0.012), fm, [0, 0, 0.04]));
  g.add(mesh(rboxGeo(ww - 0.09, 0.032, 0.03, 0.012), fm, [0, wh * 0.06, 0.04]));
  g.add(mesh(rboxGeo(ww + 0.14, 0.05, 0.14, 0.022), fm, [0, -wh / 2 - 0.01, 0.07]));
  return g;
}

/** The window at night: a dark sky with a moon and a few stars. */
function nightWindow(ww: number, wh: number): THREE.Group {
  const g = new THREE.Group();
  const fm = mat(P.light, 'soft');
  g.add(mesh(rboxGeo(ww, wh, 0.05, 0.025), fm, [0, 0, 0.015]));
  g.add(
    mesh(
      rboxGeo(ww - 0.09, wh - 0.09, 0.02, 0.008),
      mat(shade(P.navy, 0.22, P.blue), 'satin', { glow: 0.12 }),
      [0, 0, 0.03],
    ),
  );
  const moon = mat(P.cream, 'satin', { glow: 1.1 });
  g.add(mesh(sphereGeo(0.042, 16, 12), moon, [-ww * 0.2, wh * 0.24, 0.04], null, [1, 1, 0.3]));
  const star = mat(P.yellow, 'satin', { glow: 1.2 });
  for (const [x, y] of [
    [0.2, 0.3],
    [0.3, -0.14],
    [-0.28, -0.24],
  ] as const) {
    g.add(mesh(sphereGeo(0.011, 8, 6), star, [ww * x, wh * y, 0.04], null, [1, 1, 0.4]));
  }
  g.add(mesh(rboxGeo(0.032, wh - 0.09, 0.03, 0.012), fm, [0, 0, 0.04]));
  g.add(mesh(rboxGeo(ww - 0.09, 0.032, 0.03, 0.012), fm, [0, wh * 0.06, 0.04]));
  g.add(mesh(rboxGeo(ww + 0.14, 0.05, 0.14, 0.022), fm, [0, -wh / 2 - 0.01, 0.07]));
  return g;
}

function wallPicture({ w = 0.42, h = 0.3 } = {}): THREE.Group {
  const g = new THREE.Group();
  g.add(mesh(rboxGeo(w, h, 0.035, 0.015), mat(P.wood, 'soft'), [0, 0, 0.018]));
  g.add(mesh(rboxGeo(w - 0.07, h - 0.07, 0.012, 0.005), mat(P.light), [0, 0, 0.036]));
  g.add(
    mesh(sphereGeo(0.045, 20, 14), mat(P.yellow, 'soft'), [0.08, 0.04, 0.04], null, [1, 1, 0.25]),
  );
  g.add(
    mesh(
      sphereGeo(0.13, 28, 16),
      mat(P.green, 'soft'),
      [-0.04, -0.11, 0.04],
      null,
      [1, 0.45, 0.12],
    ),
  );
  return g;
}

/** Build seat furniture, turned toward the sitter within the seat's turn limit. */
function buildSeats(
  g: THREE.Group,
  spots: Readonly<Record<string, Spot>>,
  ctx: BuildContext,
): void {
  for (const [name, s] of Object.entries(spots)) {
    if (s.type !== 'seat') continue;
    if (s.optional && !ctx.used.has(name)) continue;
    if (s.fixed || !s.furniture) continue; // part of a piece the setting builds itself (a bed)
    const f = s.furniture();
    let yaw = s.yaw;
    const want = ctx.seatYaw[name];
    if (want !== undefined) {
      let dlt = want - s.yaw;
      while (dlt > Math.PI) dlt -= Math.PI * 2;
      while (dlt < -Math.PI) dlt += Math.PI * 2;
      yaw = s.yaw + THREE.MathUtils.clamp(dlt, -s.turn, s.turn);
    }
    f.position.copy(s.pos);
    f.rotation.y = yaw;
    s.yaw = yaw;
    s.seatY = f.seat.seatY;
    s.lean = f.seat.lean;
    s.recline = f.seat.recline;
    s.rest ??= f.seat.rest;
    g.add(f);
  }
}

/** Surface slot offsets are in the surface's own frame; turn them into world offsets. */
function surface(
  pos: THREE.Vector3,
  y: number,
  slots: readonly (readonly [number, number, number?])[],
  yaw = 0,
): SurfaceSpot {
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  return {
    type: 'surface',
    pos,
    y,
    yaw,
    slots: slots.map(([dx, dz, sy = 0]) => [dx * c + dz * s, -dx * s + dz * c, sy + yaw] as const),
  };
}

const seat = (spot: Omit<SeatSpot, 'type'>): SeatSpot => ({ type: 'seat', ...spot });
const floor = (pos: THREE.Vector3, yaw: number): FloorSpot => ({ type: 'floor', pos, yaw });
const wall = (pos: THREE.Vector3, normal: THREE.Vector3): WallSpot => ({
  type: 'wall',
  pos,
  normal,
});

const room = (w: number, d: number, h: number) => ({
  bounds: new THREE.Box3(v3(-w / 2 - 0.12, -SLAB, -d / 2 - 0.12), v3(w / 2, h, d / 2)),
  size: { w, d, h },
});

export const SETTING_DRAW: Readonly<Record<string, (opts: SettingOptions) => BuiltSetting>> = {
  kitchen(opts) {
    const w = 2.4;
    const d = 2.0;
    const h = 1.5;
    const table = v3(-0.05, 0, 0.35);
    const tableR = 0.42;
    const chairL = v3(table.x - 0.6, 0, table.z);
    const chairR = v3(table.x, 0, table.z - 0.6);
    const win = { x: 0.68, y: 0.88 }; // a low sill, so watering happens at chest height
    const stand = v3(0.62, 0, -0.16);
    const spots: Record<string, Spot> = {
      'table.top': surface(
        table,
        0.5,
        [
          [0.0, 0.0, 0.3],
          [-0.04, 0.26, 0.5],
          [0.2, 0.06, 0.6],
          [0.12, -0.2, 0.2],
          [-0.2, -0.08, 0],
        ],
        0,
      ),
      'table.chair-left': seat({
        pos: chairL,
        yaw: Math.PI / 2,
        turn: 0.45,
        furniture: () => chair({ cushion: P.yellow }),
        rest: { kind: 'table', y: 0.5, z: table.x - tableR - chairL.x },
      }),
      'table.chair-right': seat({
        pos: chairR,
        yaw: 0,
        turn: 0.45,
        furniture: () => chair({ cushion: P.yellow }),
        rest: { kind: 'table', y: 0.5, z: table.z - tableR - chairR.z },
      }),
      'window.sill': surface(
        v3(win.x, 0, -d / 2),
        win.y - 0.285,
        [
          [-0.12, 0.075, 0],
          [0.14, 0.075, 0],
        ],
        0,
      ),
      window: floor(v3(win.x - 0.74, 0, -d / 2 + 0.46), Math.PI / 2),
      'side-table.top': {
        ...surface(
          stand,
          0.55,
          [
            [0, 0, 0],
            [0.08, 0.07, 0.4],
          ],
          0,
        ),
        optional: true,
      },
      'side-table.behind': floor(v3(stand.x - 0.42, 0, stand.z - 0.42), Math.PI / 4),
      'counter.top': surface(
        v3(-w / 2 + 0.22, 0, -0.55),
        0.58,
        [
          [0.15, 0, 0],
          [-0.2, 0, 0],
        ],
        Math.PI / 2,
      ),
      'floor.centre': floor(v3(0.35, 0, 0.3), 0),
      corner: floor(v3(-w / 2 + 0.22, 0, -d / 2 + 0.22), 0),
      wall: wall(v3(0.19, 1.1, -d / 2), v3(0, 0, 1)),
    };
    return {
      spots,
      ...room(w, d, h),
      build(ctx) {
        const g = new THREE.Group();
        g.add(
          roomShell({
            w,
            d,
            h,
            floor: P.paleBlue,
            wall: wallColour(opts['walls'], 'cream'),
            slabSide: P.woodDark,
            glow: wallGlow(ctx),
          }),
        );
        if (opts['door'] === 'closed') {
          const dr = interiorDoor();
          dr.position.set(-0.34, 0, -d / 2);
          g.add(dr);
        }
        const wp = windowPane({ light: ctx.light });
        wp.position.set(win.x, win.y, -d / 2);
        g.add(wp);
        const ct = counter({ length: 1.05 });
        ct.position.set(-w / 2 + 0.22, 0, -0.5);
        ct.rotation.y = Math.PI / 2;
        g.add(ct);
        g.add(block(0.15, 0.035, 0.62, 0.012, mat(P.wood, 'soft'), -w / 2 + 0.075, 1.08, -0.55));
        g.add(
          mesh(puckGeo(0.055, 0.13, 0.022, 24), mat(P.coral, 'satin'), [
            -w / 2 + 0.085,
            1.115,
            -0.73,
          ]),
        );
        g.add(
          mesh(puckGeo(0.05, 0.1, 0.022, 24), mat(P.yellow, 'satin'), [
            -w / 2 + 0.085,
            1.115,
            -0.57,
          ]),
        );
        g.add(
          mesh(puckGeo(0.045, 0.15, 0.022, 24), mat(P.green, 'satin'), [
            -w / 2 + 0.085,
            1.115,
            -0.41,
          ]),
        );
        const t = roundTable({ r: tableR });
        t.position.copy(table);
        g.add(t);
        if (ctx.used.has('side-table.top') || ctx.used.has('side-table.behind')) {
          const ps = plantStand();
          ps.position.copy(stand);
          g.add(ps);
        }
        buildSeats(g, spots, ctx);
        return g;
      },
    };
  },

  'living-room'(opts) {
    const w = 2.6;
    const d = 2.2;
    const h = 1.5;
    const centre = v3(0.06, 0, 0.0);
    const spots: Record<string, Spot> = {
      armchair: seat({
        pos: v3(-0.55, 0, 0.4),
        yaw: Math.PI * 0.6,
        turn: Math.PI,
        furniture: () => armchair({ colour: accentColour(opts['armchair'], 'coral') }),
      }),
      chair: seat({
        pos: v3(0.62, 0, -0.4),
        yaw: -Math.PI * 0.1,
        turn: Math.PI,
        furniture: () => chair({ cushion: P.yellow }),
      }),
      pouffe: seat({
        pos: v3(-0.98, 0, 0.8),
        yaw: Math.PI * 0.75,
        turn: Math.PI,
        optional: true,
        furniture: () => pouffe({ colour: P.blue }),
      }),
      'coffee-table.top': surface(
        centre,
        0.27,
        [
          [0, 0, 0.3],
          [0.12, 0.08, 0],
          [-0.12, -0.08, 0],
        ],
        0,
      ),
      'sideboard.top': surface(
        v3(-0.4, 0, -d / 2 + 0.19),
        0.5,
        [
          [-0.2, 0.02, 0.15],
          [0.18, 0.0, -0.1],
          [0, 0, 0],
        ],
        0,
      ),
      corner: floor(v3(-w / 2 + 0.24, 0, -d / 2 + 0.24), 0),
      'floor.centre': floor(centre, 0),
      wall: wall(v3(0.45, 0.95, -d / 2), v3(0, 0, 1)),
    };
    return {
      spots,
      ...room(w, d, h),
      build(ctx) {
        const g = new THREE.Group();
        g.add(
          roomShell({
            w,
            d,
            h,
            floor: P.wood,
            wall: wallColour(opts['walls'], 'pink'),
            slabSide: P.woodDark,
            glow: wallGlow(ctx),
          }),
        );
        const sb = sideboard({ w: 0.82 });
        sb.position.set(-0.4, 0, -d / 2 + 0.19);
        g.add(sb);
        const pic = wallPicture();
        pic.position.set(-0.4, 1.0, -d / 2);
        g.add(pic);
        const ct = coffeeTable();
        ct.position.copy(centre);
        g.add(ct);
        buildSeats(g, spots, ctx);
        return g;
      },
    };
  },

  doorstep(opts) {
    const door = opts['door'] ?? 'closed';
    if (door !== 'open' && door !== 'closed')
      throw new Error(`Doorstep option door must be "open" or "closed", not "${door}".`);
    const w = 2.4;
    const d = 1.7;
    const h = 2.3;
    const t = 0.14;
    const zWall = -d / 2;
    const dr0 = { x: 0.1, width: 0.64, height: 1.8 };
    const dl = dr0.x - dr0.width / 2;
    const dr = dr0.x + dr0.width / 2;
    const pathDir = v3(-1, 0, 1).normalize();
    const pathStart = v3(dr0.x, 0, zWall + 0.44);
    const bellPos = v3(dl - 0.1, 1.06, zWall + 0.02);
    const spots: Record<string, Spot> = {
      path: floor(pathStart.clone().addScaledVector(pathDir, 0.95), 0),
      step: floor(v3(dl - 0.24, 0, zWall + 0.36), 0),
      'step.left': floor(v3(dl - 0.26, 0, zWall + 0.2), 0),
      'step.right': floor(v3(dr + 0.26, 0, zWall + 0.2), 0),
      wall: wall(v3(dr + 0.27, 1.45, zWall), v3(0, 0, 1)),
      bell: wall(bellPos, v3(0, 0, 1)),
      door: { type: 'target', pos: v3(dr0.x, 0, zWall) },
    };
    if (door === 'open') spots['doorway'] = floor(v3(dr0.x + 0.1, 0.06, zWall + 0.17), 0);
    return {
      spots,
      bounds: new THREE.Box3(v3(-w / 2, -SLAB, zWall - t), v3(w / 2, h, d / 2)),
      size: { w, d, h },
      build(ctx) {
        const g = new THREE.Group();
        g.add(block(w, SLAB - 0.035, d + t, 0.045, mat(P.woodDark, 'soft'), 0, -SLAB, -t / 2));
        g.add(block(w, 0.04, d + t, 0.02, floorMat(P.green), 0, -0.04, -t / 2));
        const night = isNight(ctx);
        const wm = night ? wallMat(P.pink, NIGHT_WALL_GLOW) : wallMat(P.pink);
        const wz = zWall - t / 2;
        g.add(mesh(rboxGeo(dl + w / 2, h, t, 0.035), wm, [(-w / 2 + dl) / 2, h / 2 - 0.005, wz]));
        g.add(mesh(rboxGeo(w / 2 - dr, h, t, 0.035), wm, [(dr + w / 2) / 2, h / 2 - 0.005, wz]));
        g.add(
          mesh(rboxGeo(dr0.width + 0.04, h - dr0.height, t, 0.035), wm, [
            dr0.x,
            dr0.height + (h - dr0.height) / 2,
            wz,
          ]),
        );
        const fm = mat(P.light, 'soft');
        for (const sx of [-1, 1]) {
          g.add(
            mesh(rboxGeo(0.07, dr0.height + 0.035, 0.06, 0.025), fm, [
              dr0.x + sx * (dr0.width / 2 + 0.012),
              (dr0.height + 0.035) / 2,
              zWall + 0.014,
            ]),
          );
        }
        g.add(
          mesh(rboxGeo(dr0.width + 0.15, 0.08, 0.07, 0.03), fm, [
            dr0.x,
            dr0.height + 0.035,
            zWall + 0.018,
          ]),
        );
        // canopy on two brackets
        g.add(
          mesh(rboxGeo(dr0.width + 0.38, 0.08, 0.36, 0.035), fm, [
            dr0.x,
            dr0.height + 0.21,
            zWall + 0.17,
          ]),
        );
        for (const sx of [-1, 1]) {
          g.add(
            mesh(rboxGeo(0.045, 0.15, 0.22, 0.018), fm, [
              dr0.x + sx * (dr0.width / 2 + 0.1),
              dr0.height + 0.11,
              zWall + 0.1,
            ]),
          );
        }
        // doorbell
        g.add(mesh(rboxGeo(0.07, 0.1, 0.03, 0.012), fm, [bellPos.x, bellPos.y, zWall + 0.015]));
        g.add(
          mesh(
            sphereGeo(0.022, 12, 8),
            mat(P.yellow, 'satin'),
            [bellPos.x, bellPos.y, zWall + 0.032],
            null,
            [1, 1, 0.6],
          ),
        );
        // the hall seen through an open door, kept below the sight line over the wall
        const hallD = 0.47;
        const hallH = 1.62;
        const back = zWall - t;
        const hl = dl - 0.64;
        const hr = dr + 0.05;
        g.add(
          block(
            hr - hl,
            0.02,
            hallD,
            0.008,
            mat(P.wood, 'soft'),
            (hl + hr) / 2,
            -0.005,
            back - hallD / 2,
          ),
        );
        g.add(
          block(
            hr - hl,
            hallH,
            0.05,
            0.01,
            mat(P.yellow, 'matte', { glow: night ? 0.8 : 0.3 }),
            (hl + hr) / 2,
            0,
            back - hallD,
          ),
        );
        g.add(
          block(
            0.05,
            hallH,
            hallD,
            0.01,
            mat(P.cream, 'matte', { glow: night ? 0.6 : 0.2 }),
            hl,
            0,
            back - hallD / 2,
          ),
        );
        g.add(
          block(
            0.05,
            hallH,
            hallD,
            0.01,
            mat(P.cream, 'matte', { glow: night ? 0.6 : 0.2 }),
            hr,
            0,
            back - hallD / 2,
          ),
        );
        if (night) {
          // the hall light and a porch light over the door, on at night
          if (door === 'open') {
            const hall = glowLight(LAMPLIGHT, 0.5, 'light:hall');
            hall.position.set(dr0.x, 1.3, back - hallD / 2);
            g.add(hall);
          }
          g.add(
            limb(
              v3(dr0.x, dr0.height + 0.17, zWall + 0.2),
              v3(dr0.x, dr0.height + 0.1, zWall + 0.2),
              0.008,
              0.008,
              mat(P.navy, 'soft'),
            ),
          );
          g.add(
            mesh(sphereGeo(0.045, 16, 12), mat(P.cream, 'satin', { glow: 1.3 }), [
              dr0.x,
              dr0.height + 0.07,
              zWall + 0.2,
            ]),
          );
          const porch = glowLight(LAMPLIGHT, 0.8, 'light:porch');
          porch.position.set(dr0.x, dr0.height - 0.05, zWall + 0.32);
          g.add(porch);
        }
        // the front door: a blue leaf hinged on the left, open inward or closed
        const leaf = new THREE.Group();
        const lw = dr0.width - 0.03;
        const dc = mat(P.blue, 'satin');
        leaf.add(
          mesh(rboxGeo(lw, dr0.height - 0.02, 0.06, 0.025), dc, [lw / 2, dr0.height / 2, 0]),
        );
        for (const [y, hh] of [
          [dr0.height * 0.68, dr0.height * 0.4],
          [dr0.height * 0.25, dr0.height * 0.3],
        ] as const) {
          for (const face of [1, -1])
            leaf.add(
              mesh(
                rboxGeo(lw - 0.16, hh, 0.02, 0.014),
                mat(shade(P.blue, 0.12, P.light), 'satin'),
                [lw / 2, y, face * 0.032],
              ),
            );
        }
        for (const face of [1, -1])
          leaf.add(
            mesh(sphereGeo(0.03, 14, 10), mat(P.yellow, 'satin'), [
              lw - 0.07,
              dr0.height * 0.5,
              face * 0.055,
            ]),
          );
        leaf.add(
          mesh(rboxGeo(0.16, 0.035, 0.02, 0.01), mat(P.yellow, 'satin'), [
            lw / 2,
            dr0.height * 0.47,
            0.04,
          ]),
        );
        leaf.position.set(dl + 0.015, 0, door === 'open' ? zWall - t / 2 : zWall - 0.03);
        leaf.rotation.y = door === 'open' ? 1.0 : 0;
        g.add(leaf);
        // doorstep
        g.add(
          block(
            dr0.width + 0.36,
            0.07,
            0.38,
            0.03,
            mat(P.grey, 'soft'),
            dr0.x,
            -0.01,
            zWall + 0.19,
          ),
        );
        // a window to the left of the door
        const wp = windowPane({ ww: 0.5, wh: 0.6, light: ctx.light });
        wp.position.set(-0.68, 1.16, zWall);
        g.add(wp);
        // paving along the path, kept on the slab
        const pm = mat(P.grey, 'soft');
        const yaw = Math.atan2(pathDir.x, pathDir.z);
        for (let i = 0; i < 6; i++) {
          const p = pathStart.clone().addScaledVector(pathDir, 0.06 + i * 0.4);
          if (Math.abs(p.x) + 0.27 > w / 2 || p.z + 0.27 > d / 2) break;
          g.add(mesh(rboxGeo(0.36, 0.045, 0.36, 0.035), pm, [p.x, 0.0, p.z], [0, yaw, 0]));
        }
        return g;
      },
    };
  },

  office(opts) {
    const w = 2.2;
    const d = 1.9;
    const h = 1.5;
    const deskYaw = Math.PI / 4;
    const deskPos = v3(0.12, 0, 0.12);
    const back = v3(-Math.sin(deskYaw), 0, -Math.cos(deskYaw));
    const spots: Record<string, Spot> = {
      'desk.top': surface(
        deskPos,
        0.5,
        [
          [0.27, 0.06, 0.4],
          [-0.02, -0.06, 0],
          [-0.33, 0.04, 0],
        ],
        deskYaw,
      ),
      'desk.chair': seat({
        pos: deskPos.clone().addScaledVector(back, 0.5),
        yaw: deskYaw,
        turn: 0.3,
        furniture: () => chair({ cushion: P.blue }),
        rest: { kind: 'table', y: 0.5, z: 0.5 - 0.26 },
      }),
      corner: floor(v3(-w / 2 + 0.24, 0, -d / 2 + 0.24), 0),
      'floor.centre': floor(v3(0.3, 0, 0.45), 0),
      wall: wall(v3(0.55, 1.0, -d / 2), v3(0, 0, 1)),
    };
    return {
      spots,
      ...room(w, d, h),
      build(ctx) {
        const g = new THREE.Group();
        g.add(
          roomShell({
            w,
            d,
            h,
            floor: P.cream,
            wall: wallColour(opts['walls'], 'blue'),
            slabSide: P.woodDark,
            glow: wallGlow(ctx),
          }),
        );
        const dk = desk();
        dk.position.copy(deskPos);
        dk.rotation.y = deskYaw;
        g.add(dk);
        const pb = pinboard();
        pb.position.set(-0.15, 1.0, -d / 2);
        g.add(pb);
        buildSeats(g, spots, ctx);
        return g;
      },
    };
  },

  bedroom(opts) {
    const w = 2.4;
    const d = 2.0;
    const h = 1.5;
    const bedPos = v3(-w / 2 + 0.71, 0, -0.22); // head at -x
    const spots: Record<string, Spot> = {
      'bed.edge': seat({
        fixed: true,
        pos: v3(-0.3, 0, 0.09),
        yaw: 0,
        turn: 0.25,
        seatY: 0.3,
        recline: 0.02,
        rest: { kind: 'lap' },
        lean: { side: 0.3, z: 0.05, topY: 0.3 },
      }),
      // on the duvet toward the foot, beside whoever sits on the edge; a baby's head to the pillow
      'bed.top': surface(
        v3(bedPos.x, 0, bedPos.z),
        0.305,
        [
          [0.44, -0.04, Math.PI],
          [0.12, -0.22, 0.3],
        ],
        0,
      ),
      'bedside.top': surface(
        v3(-0.95, 0, -0.8),
        0.45,
        [
          [0.04, 0.02, 0.3],
          [-0.09, 0.0, 0],
        ],
        0,
      ),
      'floor.by-bed': floor(v3(0.35, 0, 0.25), -Math.PI / 4),
      // past the foot of the bed, under the window: a cot here runs from the window toward the room
      cot: floor(v3(0.47, 0, -0.42), Math.PI / 2),
      'floor.centre': floor(v3(0.2, 0, 0.5), 0),
      corner: floor(v3(w / 2 - 0.3, 0, -d / 2 + 0.25), 0),
      wall: wall(v3(-0.2, 1.08, -d / 2), v3(0, 0, 1)),
    };
    return {
      spots,
      ...room(w, d, h),
      build(ctx) {
        const g = new THREE.Group();
        g.add(
          roomShell({
            w,
            d,
            h,
            floor: P.wood,
            wall: wallColour(opts['walls'], 'lavender'),
            slabSide: P.woodDark,
            glow: wallGlow(ctx),
          }),
        );
        const b = bed({ duvet: accentColour(opts['duvet'], 'yellow') });
        b.position.copy(bedPos);
        b.rotation.y = Math.PI / 2;
        g.add(b);
        const t = bedsideTable();
        t.position.set(-0.95, 0, -0.8);
        g.add(t);
        const wp = windowPane({ light: ctx.light });
        wp.position.set(0.55, 0.95, -d / 2);
        g.add(wp);
        buildSeats(g, spots, ctx);
        return g;
      },
    };
  },

  bathroom(opts) {
    const w = 2.2;
    const d = 1.9;
    const h = 1.5;
    const bathPos = v3(-w / 2 + 0.645, 0, -d / 2 + 0.33);
    const sinkPos = v3(0.6, 0, -d / 2 + 0.2);
    const spots: Record<string, Spot> = {
      'floor.by-bath': floor(v3(-0.35, 0, bathPos.z + 0.48), 0),
      'sink.top': surface(
        v3(sinkPos.x, 0, sinkPos.z),
        0.66,
        [
          [0.13, 0.08, 0.4],
          [-0.13, 0.08, 0],
        ],
        0,
      ),
      'floor.centre': floor(v3(0.3, 0, 0.35), 0),
      corner: floor(v3(w / 2 - 0.25, 0, -d / 2 + 0.25), 0),
      wall: wall(v3(-w / 2, 1.0, -0.15), v3(1, 0, 0)),
    };
    return {
      spots,
      ...room(w, d, h),
      build(ctx) {
        const g = new THREE.Group();
        g.add(
          roomShell({
            w,
            d,
            h,
            floor: P.grey,
            wall: wallColour(opts['walls'], 'blue'),
            slabSide: P.woodDark,
            glow: wallGlow(ctx),
          }),
        );
        const tile = mat(P.light, 'soft');
        g.add(block(w, 0.6, 0.02, 0.008, tile, 0, 0, -d / 2 + 0.01));
        g.add(block(0.02, 0.6, d, 0.008, tile, -w / 2 + 0.01, 0, 0));
        g.add(block(w, 0.03, 0.035, 0.012, mat(P.blue, 'soft'), 0, 0.6, -d / 2 + 0.017));
        g.add(block(0.035, 0.03, d, 0.012, mat(P.blue, 'soft'), -w / 2 + 0.017, 0.6, 0));
        const b = bath();
        b.position.copy(bathPos);
        g.add(b);
        const sk = sink();
        sk.position.copy(sinkPos);
        g.add(sk);
        const mirror = new THREE.Group();
        mirror.add(mesh(rboxGeo(0.4, 0.42, 0.03, 0.06), mat(P.light, 'soft'), [0, 0, 0.015]));
        mirror.add(
          mesh(
            rboxGeo(0.33, 0.35, 0.01, 0.045),
            mat(shade(P.blue, 0.55, P.light), 'satin', { glow: isNight(ctx) ? 0.1 : 0.3 }),
            [0, 0, 0.03],
          ),
        );
        mirror.position.set(sinkPos.x, 1.05, -d / 2);
        g.add(mirror);
        const tr = towelRail();
        tr.position.set(-w / 2, 1.0, 0.45);
        tr.rotation.y = Math.PI / 2;
        g.add(tr);
        g.add(block(0.62, 0.014, 0.4, 0.01, mat(P.green), -0.38, 0, bathPos.z + 0.55));
        return g;
      },
    };
  },

  ward(opts) {
    const w = 2.5;
    const d = 2.1;
    const h = 1.5;
    const L = 1.3;
    const bedPos = v3(-0.25, 0, -d / 2 + L / 2 + 0.03);
    const seatZ = -L / 2 + 0.42 + 0.06;
    const spots: Record<string, Spot> = {
      bed: seat({
        fixed: true,
        bed: true,
        pos: v3(bedPos.x, 0, bedPos.z + seatZ),
        yaw: 0,
        turn: 0,
        seatY: 0.42,
        recline: -0.4,
        rest: { kind: 'lap' },
        lean: { side: 0.42, z: 0.25, topY: 0.45 },
      }),
      // on the blanket over the bed's foot half, clear of a visitor's chair; a baby's head to the foot
      'bed.top': surface(
        v3(bedPos.x, 0, bedPos.z + 0.2),
        0.59,
        [
          [-0.22, 0.3, -Math.PI / 2],
          [-0.12, -0.12, 0.3],
        ],
        0,
      ),
      bedside: floor(v3(bedPos.x + 0.66, 0, bedPos.z - 0.32), -Math.PI / 2),
      'bedside.chair': seat({
        pos: v3(bedPos.x + 0.75, 0, bedPos.z + 0.62),
        yaw: -Math.PI * 0.6,
        turn: Math.PI,
        optional: true,
        furniture: () => plainChair({ colour: P.blue }),
      }),
      'cabinet.top': surface(
        v3(bedPos.x - 0.62, 0, -d / 2 + 0.22),
        0.45,
        [
          [0.04, 0.03, 0.3],
          [-0.09, 0, 0],
        ],
        0,
      ),
      'floor.centre': floor(v3(0.45, 0, 0.55), 0),
      wall: wall(v3(0.7, 1.05, -d / 2), v3(0, 0, 1)),
    };
    return {
      spots,
      ...room(w, d, h),
      build(ctx) {
        const g = new THREE.Group();
        g.add(
          roomShell({
            w,
            d,
            h,
            floor: P.grey,
            wall: wallColour(opts['walls'], 'green'),
            slabSide: P.woodDark,
            glow: wallGlow(ctx),
          }),
        );
        const b = hospitalBed();
        b.position.copy(bedPos);
        g.add(b);
        const panel = medicalPanel();
        panel.position.set(bedPos.x, 1.18, -d / 2);
        g.add(panel);
        if (isNight(ctx)) {
          // the bed-head light, on at night
          g.add(
            mesh(rboxGeo(0.5, 0.035, 0.05, 0.015), mat(P.cream, 'satin', { glow: 1.2 }), [
              bedPos.x,
              1.08,
              -d / 2 + 0.04,
            ]),
          );
          const lamp = glowLight(LAMPLIGHT, 0.7, 'light:bed-head');
          lamp.position.set(bedPos.x + 0.1, 1.0, -d / 2 + 0.3);
          g.add(lamp);
        }
        const cab = bedsideTable();
        cab.position.set(bedPos.x - 0.62, 0, -d / 2 + 0.22);
        g.add(cab);
        const cur = curtain({ length: 0.55 });
        cur.position.set(-w / 2 + 0.08, 0, -0.55);
        g.add(cur);
        buildSeats(g, spots, ctx);
        return g;
      },
    };
  },

  'discharge-lounge'(opts) {
    const w = 2.4;
    const d = 2.0;
    const h = 1.5;
    const zc = -d / 2 + 0.32;
    const xs = [-0.62, -0.06, 0.5];
    const spots: Record<string, Spot> = {
      'floor.by-chairs': floor(v3(0.27, 0, zc + 0.34), Math.PI / 2),
      'floor.centre': floor(v3(0.2, 0, 0.45), 0),
      corner: floor(v3(w / 2 - 0.3, 0, -d / 2 + 0.3), 0),
      wall: wall(v3(0.5, 1.1, -d / 2), v3(0, 0, 1)),
    };
    xs.forEach((x, i) => {
      spots[`chair.${i + 1}`] = seat({
        pos: v3(x, 0, zc),
        yaw: 0,
        turn: 0.35,
        furniture: () => plainChair({ colour: P.blue }),
      });
    });
    return {
      spots,
      ...room(w, d, h),
      build(ctx) {
        const g = new THREE.Group();
        g.add(
          roomShell({
            w,
            d,
            h,
            floor: P.paleBlue,
            wall: wallColour(opts['walls'], 'cream'),
            slabSide: P.woodDark,
            glow: wallGlow(ctx),
          }),
        );
        const wc = waterCooler();
        wc.position.set(-w / 2 + 0.2, 0, 0.25);
        wc.rotation.y = Math.PI / 2;
        g.add(wc);
        const pb = pinboard();
        pb.position.set(-w / 2, 0.98, -0.45);
        pb.rotation.y = Math.PI / 2;
        g.add(pb);
        buildSeats(g, spots, ctx);
        return g;
      },
    };
  },

  stage() {
    const r = 0.8;
    const spots: Record<string, Spot> = {
      centre: floor(v3(0, 0, 0), 0),
      left: floor(v3(-0.35, 0, 0.35), 0),
      right: floor(v3(0.35, 0, -0.35), 0),
    };
    return {
      spots,
      bounds: new THREE.Box3(v3(-r, -SLAB, -r), v3(r, 1.5, r)),
      size: { w: 2 * r, d: 2 * r, h: 1.5 },
      build() {
        const g = new THREE.Group();
        g.add(mesh(puckGeo(r, SLAB - 0.035, 0.04, 64), mat(P.woodDark, 'soft'), [0, -SLAB, 0]));
        g.add(mesh(puckGeo(r, 0.04, 0.02, 64), floorMat(P.cream), [0, -0.04, 0]));
        return g;
      },
    };
  },
};

/** The setting a recipe's setting block describes (checked beforehand). */
export function setting(kind: string, opts: SettingOptions): BuiltSetting {
  const make =
    (Object.hasOwn(SETTING_DRAW, kind) ? SETTING_DRAW[kind] : undefined) ??
    unknown('setting', kind, SETTING_DRAW);
  return make(opts);
}

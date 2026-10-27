// Person builder. A cast member's look plus a pose, an action and what the person holds gives a
// stylised toy figure about 3.5 heads tall, built from rounded primitives. Arms are placed by
// two-bone IK to hand targets, so actions say where the hands go rather than joint angles.
//
// Body-local frame: origin on the floor under the pelvis, +z forward, +y up, +x is the person's
// LEFT (the right hand is at -x).
import * as THREE from 'three';
import { GRIPS as GRIP_META } from '../recipe/vocabulary.js';
import type { GripKind } from '../recipe/vocabulary.js';
import {
  P,
  latheGeo,
  lightness,
  limb,
  mat,
  mesh,
  puckGeo,
  rboxGeo,
  rng,
  hashString,
  shade,
  shapeGeo,
  sphereGeo,
  torusGeo,
  unknown,
  v3,
} from './base.js';
import type { Rest } from './furniture.js';
import type { SeatSpot } from './settings.js';

/** A cast member's look, as `validateRecipe` has checked it. */
export interface Look {
  readonly height?: number;
  readonly build?: string;
  readonly stoop?: number;
  readonly skin?: string;
  readonly hair?: { readonly style?: string; readonly colour?: string };
  readonly beard?: { readonly colour?: string };
  readonly glasses?: false | { readonly colour?: string };
  readonly top?: { readonly kind?: string; readonly colour?: string; readonly trim?: string };
  readonly bottom?: { readonly kind?: string; readonly colour?: string };
  readonly shoes?: string;
  readonly coat?: { readonly colour?: string };
  readonly accessories?: readonly string[];
}

type Side = 'left' | 'right';
const SIDE: Readonly<Record<Side, 1 | -1>> = { left: 1, right: -1 };
const other = (s: Side): Side => (s === 'left' ? 'right' : 'left');

const BUILD_WIDTH: Readonly<Record<string, number>> = { slight: 0.9, medium: 1.0, broad: 1.13 };

interface Dims {
  readonly w: number;
  readonly h: number;
  readonly headR: number;
  readonly torso: number;
  readonly neck: number;
  readonly shoulderX: number;
  readonly hipX: number;
  readonly upperArm: number;
  readonly foreArm: number;
  readonly thigh: number;
  readonly shin: number;
  readonly ankle: number;
  readonly armR: number;
  readonly wristR: number;
  readonly handR: number;
  readonly thighR: number;
  readonly kneeR: number;
  readonly ankleR: number;
}

function dims(look: Look): Dims {
  const build = look.build ?? 'medium';
  const w =
    (Object.hasOwn(BUILD_WIDTH, build) ? BUILD_WIDTH[build] : undefined) ??
    unknown('build', build, BUILD_WIDTH);
  const h = THREE.MathUtils.clamp(look.height ?? 1, 0.8, 1.2);
  return {
    w,
    h,
    headR: 0.2,
    torso: 0.3 * h, // hip joint to shoulder joints
    neck: 0.34 * h, // hip joint to neck base
    shoulderX: 0.168 * w,
    hipX: 0.085 * w,
    upperArm: 0.2 * h,
    foreArm: 0.19 * h,
    thigh: 0.26 * h,
    shin: 0.27 * h,
    ankle: 0.075,
    armR: 0.064 * w,
    wristR: 0.052 * w,
    handR: 0.062,
    thighR: 0.088 * w,
    kneeR: 0.072 * w,
    ankleR: 0.056 * w,
  };
}

// ---- poses: where the pelvis and legs go -------------------------------------

interface Leg {
  readonly side: 1 | -1;
  readonly hip: THREE.Vector3;
  readonly knee: THREE.Vector3;
  readonly ankle: THREE.Vector3;
}

interface Pose {
  readonly seated: boolean;
  readonly inBed?: boolean;
  readonly onFloor?: boolean;
  readonly hipY: number;
  readonly legs: readonly Leg[];
  readonly lean: number;
  readonly rest?: 'knees';
}

const SIDES = [1, -1] as const;

export const POSE_DRAW: Readonly<Record<string, (d: Dims, seat: SeatSpot | null) => Pose>> = {
  stand(d) {
    const hipY = d.ankle + d.shin + d.thigh - 0.005;
    const legs = SIDES.map((s) => ({
      side: s,
      hip: v3(s * d.hipX, hipY, 0),
      knee: v3(s * (d.hipX + 0.004), d.ankle + d.shin, 0.012),
      ankle: v3(s * (d.hipX + 0.01), d.ankle, 0),
    }));
    return { seated: false, hipY, legs, lean: 0 };
  },
  sit(d, seat) {
    if (seat?.seatY === undefined)
      throw new Error('Pose "sit" needs a seat spot (a chair, armchair or pouffe).');
    const hipY = seat.seatY + 0.07;
    const legs = SIDES.map((s) => {
      const hip = v3(s * d.hipX, hipY, 0);
      const knee = v3(s * (d.hipX + 0.014), hipY + 0.012, d.thigh);
      const drop = knee.y - d.ankle;
      const ankle =
        drop < d.shin
          ? v3(knee.x, d.ankle, knee.z + Math.sqrt(d.shin * d.shin - drop * drop))
          : v3(knee.x, knee.y - d.shin, knee.z + 0.02);
      return { side: s, hip, knee, ankle };
    });
    return { seated: true, hipY, legs, lean: seat.recline ?? 0 };
  },
  'sit-up'(d, seat) {
    if (!seat?.bed || seat.seatY === undefined)
      throw new Error('Pose "sit-up" needs a bed spot (a bed or a hospital bed).');
    const hipY = seat.seatY + 0.07;
    const legs = SIDES.map((s) => ({
      side: s,
      hip: v3(s * d.hipX, hipY, 0),
      knee: v3(s * (d.hipX + 0.01), hipY + 0.02, d.thigh),
      ankle: v3(s * (d.hipX + 0.015), hipY + 0.005, d.thigh + d.shin),
    }));
    return { seated: true, inBed: true, hipY, legs, lean: seat.recline ?? -0.35 };
  },
  'sit-floor'(d) {
    const hipY = 0.1;
    const legs = SIDES.map((s) => {
      const hip = v3(s * d.hipX, hipY, 0);
      const knee = hip.clone().add(v3(s * 0.03, d.thigh * 0.72, d.thigh * 0.69));
      const drop = knee.y - d.ankle;
      const ankle = v3(
        knee.x + s * 0.01,
        d.ankle,
        knee.z + Math.sqrt(Math.max(0, d.shin * d.shin - drop * drop)),
      );
      return { side: s, hip, knee, ankle };
    });
    return { seated: true, onFloor: true, hipY, legs, lean: -0.2, rest: 'knees' };
  },
};

// ---- the arm solver ------------------------------------------------------------

function ik(S: THREE.Vector3, T: THREE.Vector3, a: number, b: number, pole: THREE.Vector3) {
  const dvec = T.clone().sub(S);
  const len = THREE.MathUtils.clamp(dvec.length(), Math.abs(a - b) + 0.02, (a + b) * 0.995);
  const u = dvec.normalize();
  const cosA = (a * a + len * len - b * b) / (2 * a * len);
  const sinA = Math.sqrt(Math.max(0, 1 - cosA * cosA));
  const p = pole.clone().normalize();
  const vv = p.sub(u.clone().multiplyScalar(p.dot(u)));
  if (vv.lengthSq() < 1e-8) vv.set(0, -1, 0);
  vv.normalize();
  const E = S.clone()
    .addScaledVector(u, a * cosA)
    .addScaledVector(vv, a * sinA);
  const W = S.clone().addScaledVector(u, len);
  return { E, W };
}

/** Solve so the hand centre (not the wrist) lands on `hand`. */
function reach(
  S: THREE.Vector3,
  hand: THREE.Vector3,
  d: Dims,
  pole: THREE.Vector3,
  handOffset = 0.045,
) {
  let W = hand.clone();
  let sol = ik(S, W, d.upperArm, d.foreArm, pole);
  for (let i = 0; i < 3; i++) {
    sol = ik(S, W, d.upperArm, d.foreArm, pole);
    const fdir = sol.W.clone().sub(sol.E).normalize();
    W = hand.clone().addScaledVector(fdir, -handOffset);
  }
  const fdir = sol.W.clone().sub(sol.E).normalize();
  return { E: sol.E, W: sol.W, H: sol.W.clone().addScaledVector(fdir, handOffset), dir: fdir };
}

/** Clamp a hand target to what the arm can reach from the shoulder. */
function within(S: THREE.Vector3, T: THREE.Vector3, d: Dims, frac = 0.95): THREE.Vector3 {
  const v = T.clone().sub(S);
  const max = (d.upperArm + d.foreArm + 0.045) * frac;
  return v.length() > max ? S.clone().addScaledVector(v.normalize(), max) : T;
}

// ---- hands -----------------------------------------------------------------------

/** Where a hand goes, in the body frame. */
interface HandSpec {
  readonly hand: THREE.Vector3;
  readonly pole: THREE.Vector3;
  readonly open?: boolean;
  readonly point?: boolean;
  readonly tip?: THREE.Vector3;
}

/** The body as actions and grips see it. */
interface Body {
  readonly d: Dims;
  readonly pose: Pose;
  readonly seat: SeatSpot | null;
  readonly near: Side;
  readonly far: Side;
  readonly target: THREE.Vector3 | null;
  readonly targetBody: THREE.Vector3 | null;
  readonly spotLocal: (name: string) => THREE.Vector3 | null;
  readonly sideToward: (p: THREE.Vector3) => Side;
  readonly pitch: number;
  readonly chest: THREE.Matrix4;
  readonly C: (x: number, y: number, z: number) => THREE.Vector3;
  readonly shoulders: Readonly<Record<Side, THREE.Vector3>>;
  readonly shoulderY: number;
  readonly neckBase: THREE.Vector3;
  readonly headLocal: (p: THREE.Vector3) => THREE.Vector3;
  readonly headQuat: THREE.Quaternion;
}

function restHand(b: Body, side: Side): HandSpec {
  const s = SIDE[side];
  const { d } = b;
  if (!b.pose.seated) {
    return {
      hand: v3(s * (d.shoulderX + 0.06), b.pose.hipY - 0.04, 0.04),
      pole: v3(s * 0.4, 0, -1),
    };
  }
  if (b.pose.rest === 'knees') {
    const L = b.pose.legs.find((l) => l.side === s);
    if (L) return { hand: L.knee.clone().add(v3(-s * 0.01, 0.075, 0.02)), pole: v3(s, -0.3, -0.6) };
  }
  const rest: Rest = b.seat?.rest ?? { kind: 'lap' };
  if (rest.kind === 'table') {
    return { hand: v3(s * 0.12, rest.y + d.handR * 0.75, rest.z + 0.07), pole: v3(s, -0.7, -0.3) };
  }
  if (rest.kind === 'armrest') {
    return {
      hand: v3(s * rest.x, rest.y + d.handR * 0.7, rest.z ?? 0.1),
      pole: v3(s * 0.4, -1, -0.6),
    };
  }
  return { hand: v3(s * 0.1, b.pose.hipY + 0.1, d.thigh * 0.62), pole: v3(s, -0.4, -0.6) };
}

// ---- action items -----------------------------------------------------------------

function phoneMesh(): THREE.Group {
  const g = new THREE.Group();
  g.add(mesh(rboxGeo(0.05, 0.24, 0.095, 0.024), mat(P.coral, 'satin')));
  g.add(mesh(rboxGeo(0.012, 0.06, 0.055, 0.005), mat(P.light, 'satin'), [0, 0.08, 0]));
  return g;
}

function clipboardMesh(): THREE.Group {
  const g = new THREE.Group();
  g.add(mesh(rboxGeo(0.24, 0.018, 0.3, 0.008), mat(P.woodDark, 'soft')));
  g.add(mesh(rboxGeo(0.205, 0.008, 0.25, 0.003), mat(P.light), [0, 0.011, 0.016]));
  g.add(mesh(rboxGeo(0.09, 0.022, 0.035, 0.009), mat(P.navy, 'satin'), [0, 0.015, -0.13]));
  for (let i = 0; i < 4; i++) {
    g.add(
      mesh(rboxGeo(0.14 - (i % 2) * 0.04, 0.004, 0.014, 0.002), mat(P.lavender), [
        -0.015,
        0.016,
        -0.05 + i * 0.045,
      ]),
    );
  }
  return g;
}

function wateringCanMesh(): THREE.Group {
  // origin at the handle grip, which sits over the back of the can; the body and spout reach
  // forward (+z) toward the plant
  const g = new THREE.Group();
  const c = mat(P.green, 'satin');
  g.add(mesh(rboxGeo(0.15, 0.15, 0.19, 0.055), c, [0, -0.11, 0.11]));
  g.add(mesh(torusGeo(0.07, 0.016, Math.PI, 18), c, [0, -0.04, 0.08], [0, Math.PI / 2, 0]));
  g.add(limb(v3(0, -0.13, 0.19), v3(0, -0.03, 0.37), 0.028, 0.018, c));
  g.add(
    mesh(
      puckGeo(0.034, 0.022, 0.009, 16),
      mat(shade(P.green, 0.2)),
      [0, -0.025, 0.38],
      [1.1, 0, 0],
    ),
  );
  for (const [dz, dy] of [
    [0.4, -0.08],
    [0.43, -0.14],
    [0.39, -0.19],
  ] as const) {
    g.add(mesh(sphereGeo(0.012, 10, 8), mat(P.blue, 'satin'), [0, dy, dz], null, [0.8, 1.3, 0.8]));
  }
  return g;
}

function headsetMesh(R: number, near: Side): THREE.Group {
  // in head frame (centre of the head at the origin)
  const g = new THREE.Group();
  const band = mat(P.navy, 'satin');
  g.add(mesh(torusGeo(R + 0.03, 0.018, Math.PI, 28), band, [0, 0.0, -0.01]));
  for (const s of SIDES) {
    g.add(
      mesh(
        puckGeo(0.055, 0.04, 0.015, 24),
        mat(P.light, 'soft'),
        [s * (R + 0.01), -0.02, -0.01],
        [0, 0, (s * Math.PI) / 2],
      ),
    );
  }
  const ns = near === 'left' ? 1 : -1;
  g.add(limb(v3(ns * (R + 0.03), -0.04, 0.0), v3(ns * 0.11, -0.13, R * 0.88), 0.011, 0.011, band));
  g.add(mesh(sphereGeo(0.024, 14, 10), mat(P.coral, 'satin'), [ns * 0.1, -0.135, R * 0.9]));
  return g;
}

// ---- actions ---------------------------------------------------------------------------
// Each returns where the camera-side (near) and other (far) hands go, a nod and tilt for the
// head, the items it brings, a speech bubble, and whether the head looks at its target.

interface ActionResult {
  readonly near?: HandSpec;
  readonly far?: HandSpec;
  readonly head?: { readonly pitch?: number; readonly roll?: number };
  readonly items?: readonly THREE.Object3D[];
  readonly emote?: string | null;
  readonly lookAtTarget?: boolean;
  readonly lean?: number;
}

interface ActionOptions {
  readonly bubble?: string;
  readonly device?: string;
}

interface ActionDraw {
  /** How the body turns to the camera with `show: face` (actions that handle a thing keep more turn). */
  readonly face?: { readonly keep: number; readonly cap: number };
  build(b: Body, opt: ActionOptions): ActionResult;
}

/** One hand, on whichever side it is. */
const handOn = (b: Body, side: Side, spec: HandSpec): ActionResult =>
  side === b.near ? { near: spec } : { far: spec };

const bubbleOf = (opt: ActionOptions): string | null =>
  opt.bubble && opt.bubble !== 'none' ? opt.bubble : null;

export const ACTION_DRAW: Readonly<Record<string, ActionDraw>> = {
  none: { build: () => ({}) },

  phone: {
    build(b, opt) {
      const s = SIDE[b.near];
      const R = b.d.headR;
      if (opt.device === 'headset') {
        const hs = headsetMesh(R, b.near);
        hs.position.copy(b.headLocal(v3(0, 0, 0)));
        hs.quaternion.copy(b.headQuat);
        return { items: [hs], emote: bubbleOf(opt), head: { pitch: -0.03 } };
      }
      const phone = phoneMesh();
      phone.position.copy(b.headLocal(v3(s * (R + 0.025), -0.075, 0.08)));
      phone.quaternion
        .copy(b.headQuat)
        .multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(0.55, 0, -s * 0.1)));
      return {
        near: { hand: b.headLocal(v3(s * (R + 0.085), -0.11, 0.03)), pole: v3(s * 0.6, -1, 0.4) },
        head: { roll: -s * 0.15, pitch: 0.02 },
        items: [phone],
        emote: bubbleOf(opt),
      };
    },
  },

  talk: {
    build(b, opt) {
      const s = SIDE[b.near];
      return {
        near: {
          hand: v3(s * 0.26, b.shoulderY - 0.02, 0.3),
          pole: v3(s * 0.9, -1, -0.5),
          open: true,
        },
        head: { pitch: -0.06 },
        emote: opt.bubble ?? 'dots',
      };
    },
  },

  write: {
    build(b) {
      const s = SIDE[b.near];
      const { d } = b;
      const y = b.pose.seated ? b.pose.hipY + 0.17 : b.pose.hipY + 0.3;
      const z = b.pose.seated ? d.thigh * 0.75 + 0.02 : 0.27;
      const board = clipboardMesh();
      board.position.set(0, y, z);
      board.rotation.set(-0.45, 0, 0);
      const pen = limb(v3(0, 0, 0), v3(0, 0.14, 0), 0.011, 0.011, mat(P.coral, 'satin'));
      pen.position.set(s * 0.02, y + 0.04, z + 0.03);
      pen.quaternion.setFromUnitVectors(v3(0, 1, 0), v3(s * 0.4, 1, -0.3).normalize());
      return {
        far: { hand: v3(-s * 0.125, y + 0.01, z + 0.02), pole: v3(-s, -0.5, -0.4) },
        near: { hand: v3(s * 0.045, y + 0.075, z + 0.04), pole: v3(s, -0.6, -0.3) },
        head: { pitch: 0.3 },
        items: [board, pen],
        lookAtTarget: false,
      };
    },
  },

  water: {
    face: { keep: 0.92, cap: 1.4 },
    build(b) {
      const tgt = b.target ?? v3(0, b.shoulderY - 0.1, 0.5);
      const side = b.sideToward(tgt);
      const s = SIDE[side];
      const S = b.shoulders[side];
      // the grip sits back from and above the plant so the spout is over it
      const toward = v3(tgt.x, 0, tgt.z).normalize();
      let hand = tgt
        .clone()
        .addScaledVector(toward, -0.42)
        .add(v3(0, 0.22, 0));
      hand = within(S, hand, b.d, 0.97);
      const can = wateringCanMesh();
      can.position.copy(hand);
      can.rotation.set(0.35, Math.atan2(tgt.x - hand.x, tgt.z - hand.z), 0, 'YXZ');
      return {
        ...handOn(b, side, { hand, pole: v3(s * 0.8, -1, -0.3) }),
        head: { pitch: 0.18 },
        items: [can],
      };
    },
  },

  'ring-bell': {
    build(b) {
      const bell = b.spotLocal('bell');
      if (!bell) throw new Error('Action "ring-bell" needs a setting with a bell (the doorstep).');
      const side = b.sideToward(bell);
      const s = SIDE[side];
      const hand = within(b.shoulders[side], bell.clone(), b.d, 0.99);
      return {
        ...handOn(b, side, { hand, pole: v3(s * 0.7, -1, -0.2), point: true }),
        head: { pitch: -0.02 },
      };
    },
  },

  'reach-out': {
    build(b) {
      const s = SIDE[b.near];
      const S = b.shoulders[b.near];
      const tgt = b.targetBody ?? b.target ?? v3(0, b.shoulderY - 0.2, 0.6);
      const hand = within(S, tgt, b.d, 0.97);
      hand.y = Math.max(hand.y, b.pose.hipY + 0.06);
      return {
        near: { hand, pole: v3(s * 0.6, -1, -0.4), open: true },
        head: { pitch: 0.05 },
        lean: 0.12,
      };
    },
  },

  point: {
    build(b) {
      const tgt = b.target ?? v3(0, b.shoulderY, 0.6);
      const side = b.sideToward(tgt);
      const s = SIDE[side];
      const hand = within(b.shoulders[side], tgt.clone().add(v3(0, 0.07, 0)), b.d, 0.93);
      return {
        ...handOn(b, side, { hand, pole: v3(s * 0.8, -1, -0.2), point: true }),
        head: { pitch: 0.12 },
        lean: 0.08,
      };
    },
  },

  'hold-head': {
    build(b) {
      const s = SIDE[b.near];
      return {
        near: {
          hand: b.headLocal(v3(s * 0.2, 0.05, 0.08)),
          pole: v3(s * 0.8, -1, 0.1),
          open: true,
        },
        head: { roll: s * 0.1, pitch: 0.05 },
      };
    },
  },

  welcome: {
    build(b) {
      const sy = b.shoulderY;
      return {
        near: {
          hand: v3(SIDE[b.near] * 0.35, sy - 0.08, 0.27),
          pole: v3(SIDE[b.near] * 0.6, -1, -0.6),
          open: true,
        },
        far: {
          hand: v3(SIDE[b.far] * 0.35, sy - 0.08, 0.27),
          pole: v3(SIDE[b.far] * 0.6, -1, -0.6),
          open: true,
        },
        head: { pitch: -0.05 },
        lean: 0.05,
      };
    },
  },
};

// Hand poses for things a person holds (the props module draws the thing). Which hand the kit
// gives each grip is in the vocabulary.
const GRIP_DRAW: Readonly<Record<GripKind, (b: Body, side: Side) => HandSpec>> = {
  stick(b, side) {
    const s = SIDE[side];
    const { d } = b;
    if (b.pose.seated) {
      return {
        hand: v3(s * 0.2, b.pose.hipY + 0.2, d.thigh + 0.08),
        pole: v3(s, -0.5, -0.5),
        tip: v3(s * 0.24, 0, d.thigh + 0.3),
      };
    }
    return {
      hand: v3(s * (d.shoulderX + 0.09), b.pose.hipY - 0.05, 0.2),
      pole: v3(s * 0.4, -0.2, -1),
      tip: v3(s * (d.shoulderX + 0.13), 0, 0.33),
    };
  },
  carry(b, side) {
    const s = SIDE[side];
    if (b.pose.seated)
      return { hand: v3(s * 0.2, b.pose.hipY + 0.05, 0.1), pole: v3(s, -0.3, -0.5) };
    return {
      hand: v3(s * (b.d.shoulderX + 0.08), b.pose.hipY - 0.1, 0.05),
      pole: v3(s * 0.3, 0, -1),
    };
  },
  small(b, side) {
    const s = SIDE[side];
    return { hand: v3(s * 0.14, b.shoulderY - 0.2, 0.24), pole: v3(s, -1, -0.3) };
  },
  cradle(b, side) {
    // a baby lies across the front of the chest, its head on this side toward the elbow; the hand
    // is under its bottom, past the middle, and `tip` is where its head goes
    const s = SIDE[side];
    const front = 0.8 * b.d.w * 0.172 + 0.07;
    return {
      hand: b.C(-s * 0.05, b.d.torso * 0.34, front + 0.05),
      pole: v3(s, -0.7, -0.15),
      tip: b.C(s * 0.13, b.d.torso * 0.5, front + 0.04),
    };
  },
};

// ---- clothes, hair and faces --------------------------------------------------------------

function torsoProfile(top: string, d: Dims): [number, number][] {
  const t = d.neck;
  const hem =
    (
      { cardigan: -0.11, tunic: -0.14, jumper: -0.08, coat: -0.2 } as Partial<
        Record<string, number>
      >
    )[top] ?? -0.08;
  const flare =
    (
      { cardigan: 0.175, tunic: 0.18, jumper: 0.168, coat: 0.19 } as Partial<Record<string, number>>
    )[top] ?? 0.168;
  return [
    [0, hem - 0.02],
    [flare * 0.7, hem - 0.018],
    [flare, hem + 0.025],
    [0.168, 0.04],
    [0.16, 0.12],
    [0.166, t * 0.6],
    [0.176, t * 0.78],
    [0.172, t * 0.9],
    [0.15, t * 0.98],
    [0.1, t + 0.012],
    [0.05, t + 0.02],
    [0, t + 0.022],
  ];
}

function buildHair(look: Look, d: Dims, who: string): THREE.Group {
  const g = new THREE.Group();
  const style = look.hair?.style ?? 'short';
  const hairMat = mat(look.hair?.colour ?? P.navy, 'matte');
  const R = d.headR;
  const helmet = (r = 1.06, c: readonly [number, number, number] = [0, 0.035, -0.04]) =>
    mesh(sphereGeo(R * r, 40, 26), hairMat, c);
  if (style === 'short-curly') {
    g.add(helmet(0.99, [0, 0.045, -0.035]));
    const rand = rng(hashString(who + ':curls'));
    const rings = [
      [0.7, 6, 0.088],
      [0.38, 10, 0.084],
      [0.05, 11, 0.078],
      [-0.28, 9, 0.068],
    ] as const;
    for (const [y, n, r] of rings) {
      for (let i = 0; i < n; i++) {
        const phi = (i / n) * Math.PI * 2 + y * 3;
        const rad = Math.sqrt(1 - y * y);
        const dir = v3(Math.sin(phi) * rad, y, Math.cos(phi) * rad);
        if (dir.z > 0.2 && dir.y < 0.55) continue; // keep the face clear
        if (dir.y < -0.15 && dir.z > -0.35) continue; // and the jaw and ears
        const cr = r * (0.92 + rand() * 0.16);
        g.add(
          mesh(sphereGeo(cr, 22, 16), hairMat, [
            dir.x * R * 0.98,
            0.045 + dir.y * R * 0.98,
            -0.035 + dir.z * R * 0.98,
          ]),
        );
      }
    }
    g.add(mesh(sphereGeo(0.095, 22, 16), hairMat, [0, 0.05 + R * 0.96, -0.03]));
  } else if (style === 'long-tied') {
    g.add(helmet());
    g.add(mesh(torusGeo(0.042, 0.019), mat(P.coral, 'soft'), [0, 0.0, -0.235], [0.3, 0, 0]));
    g.add(limb(v3(0, -0.01, -0.24), v3(0, -0.29, -0.29), 0.065, 0.038, hairMat));
  } else if (style === 'bun') {
    g.add(helmet());
    g.add(mesh(sphereGeo(0.1, 24, 16), hairMat, [0, 0.13, -0.19]));
  } else if (style === 'short') {
    // a close crop: the cap sits higher on the forehead and tight at the sides
    g.add(mesh(sphereGeo(R * 1.04, 40, 26), hairMat, [0, 0.05, -0.035], null, [1.0, 0.98, 1.0]));
  } else if (style === 'bob') {
    g.add(helmet(1.05, [0, 0.04, -0.03]));
    const n = 15;
    for (let i = 0; i < n; i++) {
      const phi = -2.05 + (4.1 * i) / (n - 1); // round the back, cheek to cheek (0 is the back)
      const top = v3(Math.sin(phi) * R * 0.95, 0.03, -Math.cos(phi) * R * 0.95 - 0.03);
      const bot = v3(Math.sin(phi) * R * 1.0, -0.12, -Math.cos(phi) * R * 1.0 - 0.03);
      g.add(limb(bot, top, 0.05, 0.056, hairMat));
    }
    g.add(limb(v3(0.11, 0.165, 0.11), v3(-0.06, 0.14, 0.152), 0.042, 0.032, hairMat));
  } else if (style === 'bald') {
    const fringe = mesh(
      torusGeo(R * 0.9, 0.045, Math.PI * 1.15, 28),
      hairMat,
      [0, -0.02, -0.02],
      [Math.PI / 2 + 0.25, 0, Math.PI * 0.92],
    );
    g.add(fringe);
  } else {
    unknown('hair style', style, {
      'short-curly': 1,
      'long-tied': 1,
      bun: 1,
      short: 1,
      bald: 1,
      bob: 1,
    });
  }
  if (look.beard) {
    const bm = mat(look.beard.colour ?? look.hair?.colour ?? P.navy, 'matte');
    g.add(mesh(sphereGeo(0.175, 32, 20), bm, [0, -0.105, 0.045], null, [1.06, 0.74, 0.86]));
  }
  return g;
}

// ---- expressions ----------------------------------------------------------------------------
// The five-point feeling scale. Each expression sets the face (brows, eyes, mouth, cheeks, a tear)
// and a little body language (head angle, slump, shoulders, what a free hand does).

type EyeShape = 'open' | 'wide' | 'soft' | 'down' | 'closed';
type MouthShape = 'line' | 'smile' | 'grin' | 'unsure' | 'frown';
type Gesture = 'cheek' | 'clasp' | 'behind' | 'open' | 'chest';

interface Face {
  readonly eyes: EyeShape;
  /** Brow lift: inner, middle, outer. */
  readonly brow: readonly [number, number, number];
  readonly mouth: MouthShape;
  readonly cheek: number;
  readonly head: number;
  readonly roll: number;
  readonly slump: number;
  readonly shrug: number;
  readonly hand?: Gesture;
  readonly tear?: boolean;
}

const FACE: Readonly<Record<string, Face>> = {
  upset: {
    eyes: 'down',
    brow: [0.03, 0.01, -0.008],
    mouth: 'frown',
    cheek: 0.2,
    head: 0.1,
    roll: 0.08,
    slump: 0.2,
    shrug: -0.03,
    hand: 'cheek',
    tear: true,
  },
  worried: {
    eyes: 'wide',
    brow: [0.024, 0.011, -0.003],
    mouth: 'unsure',
    cheek: 0.3,
    head: 0.03,
    roll: -0.12,
    slump: 0.06,
    shrug: 0.045,
    hand: 'clasp',
  },
  neutral: {
    eyes: 'open',
    brow: [0, 0.003, 0],
    mouth: 'line',
    cheek: 0.42,
    head: 0,
    roll: 0,
    slump: 0,
    shrug: 0,
  },
  content: {
    eyes: 'soft',
    brow: [0.006, 0.011, 0.005],
    mouth: 'smile',
    cheek: 0.55,
    head: -0.05,
    roll: 0.13,
    slump: -0.02,
    shrug: 0,
    hand: 'behind',
  },
  happy: {
    eyes: 'closed',
    brow: [0.014, 0.02, 0.012],
    mouth: 'grin',
    cheek: 0.65,
    head: -0.14,
    roll: 0.04,
    slump: -0.06,
    shrug: 0.01,
    hand: 'open',
  },
};

function face(expression: string): Face {
  return (
    (Object.hasOwn(FACE, expression) ? FACE[expression] : undefined) ??
    unknown('expression', expression, FACE)
  );
}

interface SurfacePoint {
  readonly p: THREE.Vector3;
  readonly n: THREE.Vector3;
}

/**
 * The face surface: the scaled head sphere, or the beard where there is one. Returns the point at
 * (x, y) and its outward normal, in head-centre space.
 */
function faceSurface(R: number, beard: boolean): (x: number, y: number) => SurfacePoint {
  const ax = 0.97 * R;
  const ay = R;
  const az = 0.94 * R;
  const head = (x: number, y: number): SurfacePoint | null => {
    const q = 1 - (x / ax) ** 2 - (y / ay) ** 2;
    if (q <= 0) return null;
    const z = az * Math.sqrt(q);
    return { p: v3(x, y, z), n: v3(x / ax ** 2, y / ay ** 2, z / az ** 2).normalize() };
  };
  const B = { c: v3(0, -0.105, 0.045), r: v3(0.175 * 1.06, 0.175 * 0.74, 0.175 * 0.86) };
  const beardAt = (x: number, y: number): SurfacePoint | null => {
    const q = 1 - (x / B.r.x) ** 2 - ((y - B.c.y) / B.r.y) ** 2;
    if (q <= 0) return null;
    const z = B.c.z + B.r.z * Math.sqrt(q);
    return {
      p: v3(x, y, z),
      n: v3(x / B.r.x ** 2, (y - B.c.y) / B.r.y ** 2, (z - B.c.z) / B.r.z ** 2).normalize(),
    };
  };
  return (x, y) => {
    const h = head(x, y);
    const b = beard ? beardAt(x, y) : null;
    const s = b && (!h || b.p.z > h.p.z) ? b : h;
    if (!s) throw new Error(`No face at (${x}, ${y}).`);
    return s;
  };
}

/** A small group placed on the face at (x, y), its +z along the surface normal. */
function onFace(
  surf: (x: number, y: number) => SurfacePoint,
  x: number,
  y: number,
  lift = 0.004,
): THREE.Group {
  const s = surf(x, y);
  const g = new THREE.Group();
  g.position.copy(s.p).addScaledVector(s.n, lift);
  g.lookAt(g.position.clone().add(s.n));
  return g;
}

function mouthMesh(kind: MouthShape, m: THREE.Material): THREE.Group {
  const g = new THREE.Group();
  if (kind === 'line') {
    g.add(limb(v3(-0.021, 0, 0), v3(0.021, 0, 0), 0.0115, 0.0115, m));
  } else if (kind === 'smile') {
    const a = 2.3;
    const r = 0.04;
    g.add(mesh(torusGeo(r, 0.013, a, 18), m, [0, r - 0.01, 0], [0, 0, -Math.PI / 2 - a / 2]));
  } else if (kind === 'grin') {
    const half = () => {
      const sh = new THREE.Shape();
      sh.moveTo(-0.04, 0);
      sh.lineTo(0.04, 0);
      sh.absarc(0, 0, 0.04, 0, -Math.PI, true);
      return sh;
    };
    const geo = shapeGeo('grin', half, 0.004, 0.005);
    g.add(mesh(geo, m, [0, -0.002, 0]));
    // a strip of teeth along the top, so the smile reads on dark skin too
    g.add(mesh(rboxGeo(0.062, 0.013, 0.008, 0.005), mat(P.light, 'satin'), [0, -0.004, 0.006]));
    g.add(
      mesh(
        sphereGeo(0.019, 14, 10),
        mat(P.coral, 'satin'),
        [0, -0.018, 0.004],
        null,
        [1.1, 0.55, 0.35],
      ),
    );
  } else if (kind === 'unsure') {
    const a = 1.0;
    const r = 0.05;
    g.add(
      mesh(
        torusGeo(r, 0.0115, a, 14),
        m,
        [0.002, -r + 0.005, 0],
        [0, 0, Math.PI / 2 - a / 2 + 0.08],
      ),
    );
  } else {
    const a = 2.2;
    const r = 0.031;
    g.add(mesh(torusGeo(r, 0.0125, a, 18), m, [0, -r + 0.01, 0], [0, 0, Math.PI / 2 - a / 2]));
  }
  return g;
}

const EYE_SHAPES: Readonly<
  Record<Exclude<EyeShape, 'closed'>, readonly [number, number, number, number]>
> = {
  open: [0.82, 1.12, 0.6, 0],
  wide: [0.95, 1.28, 0.62, 0.002],
  soft: [0.86, 0.86, 0.6, 0.004],
  down: [0.84, 0.78, 0.6, -0.007],
};

function buildFace(look: Look, d: Dims, expression: string, nearSign: 1 | -1): THREE.Group {
  const g = new THREE.Group();
  const R = d.headR;
  const F = face(expression);
  const surf = faceSurface(R, !!look.beard);
  const eyeMat = mat(P.navy, 'gloss');
  const glintMat = mat(P.light, 'gloss', { glow: 0.8 });
  const eyes: THREE.Vector3[] = [];
  for (const s of SIDES) {
    const dir = v3(s * 0.35, -0.04, 0.94).normalize();
    eyes.push(dir);
    const pos = dir.clone().multiplyScalar(R * 0.975);
    if (F.eyes === 'closed') {
      const arcMesh = mesh(torusGeo(0.024, 0.0085, Math.PI, 16), eyeMat, [
        pos.x,
        pos.y - 0.01,
        pos.z + 0.004,
      ]);
      arcMesh.lookAt(pos.clone().add(dir));
      g.add(arcMesh);
      continue;
    }
    const shape = EYE_SHAPES[F.eyes];
    const e = mesh(sphereGeo(0.03, 18, 14), eyeMat, [pos.x, pos.y + shape[3], pos.z], null, [
      shape[0],
      shape[1],
      shape[2],
    ]);
    e.lookAt(pos.clone().add(dir));
    g.add(e);
    const gl = pos
      .clone()
      .addScaledVector(dir, 0.016)
      .add(v3(0.008, 0.011 * shape[1] + shape[3], 0));
    g.add(mesh(sphereGeo(F.eyes === 'wide' ? 0.011 : 0.0095, 10, 8), glintMat, [gl.x, gl.y, gl.z]));
  }
  // brows: three points, inner / middle / outer, lifted per expression, in the hair colour;
  // light hair gets darker brows so they read on any skin
  const hairCol = look.beard?.colour ?? look.hair?.colour ?? P.navy;
  const browCol = lightness(hairCol) > 0.55 ? shade(hairCol, 0.35) : hairCol;
  const bm = mat(browCol, 'soft');
  for (const s of SIDES) {
    const base = look.glasses ? 0.074 : 0.066;
    const pts = (
      [
        [0.034, F.brow[0]],
        [0.068, F.brow[1]],
        [0.1, F.brow[2]],
      ] as const
    ).map(([x, lift]) => {
      const sp = surf(s * x, base + lift);
      return sp.p.clone().addScaledVector(sp.n, 0.006);
    });
    const [p0, p1, p2] = pts;
    if (p0 && p1 && p2) {
      g.add(limb(p0, p1, 0.0135, 0.0135, bm));
      g.add(limb(p1, p2, 0.0135, 0.0115, bm));
    }
  }
  // mouth
  const mouth = onFace(surf, 0, -0.088, look.beard ? 0.006 : 0.003);
  mouth.add(mouthMesh(F.mouth, mat(P.navy, 'satin')));
  g.add(mouth);
  // cheeks: the skin warmed toward coral (from white when the look gives no skin, as 1.2.0 draws it)
  const cheek = mat(shade(look.skin ?? '#FFFFFF', F.cheek, P.coral), 'soft');
  for (const s of SIDES) {
    const c = onFace(surf, s * 0.105, -0.06, -0.006);
    c.add(mesh(sphereGeo(0.036, 14, 10), cheek, [0, 0, 0], null, [1, 0.72, 0.4]));
    if (!look.beard) g.add(c);
  }
  if (F.tear) {
    // under the far eye: the near side is often behind a phone or a hand
    const t = onFace(surf, -nearSign * 0.082, -0.052, 0.006);
    t.add(
      mesh(
        sphereGeo(0.012, 12, 10),
        mat(P.blue, 'gloss', { glow: 0.25 }),
        [0, 0, 0],
        null,
        [0.8, 1.35, 0.6],
      ),
    );
    g.add(t);
  }
  if (look.glasses) {
    const gm = mat(look.glasses.colour ?? P.navy, 'satin');
    SIDES.forEach((s, i) => {
      const eye = eyes[i];
      if (!eye) return;
      const c = eye.clone().multiplyScalar(R * 1.07);
      const ring = mesh(torusGeo(0.052, 0.011, Math.PI * 2, 36), gm, [c.x, c.y, c.z]);
      ring.lookAt(c.clone().add(eye));
      g.add(ring);
      // a white glint stroke on each lens, so glasses read on dark skin
      g.add(
        limb(
          c.clone().add(v3(-0.03, 0.03, 0.002)),
          c.clone().add(v3(-0.016, 0.04, 0.003)),
          0.0045,
          0.0045,
          mat(P.light, 'gloss', { glow: 0.3 }),
        ),
      );
      g.add(limb(v3(s * 0.122, -0.01, 0.16), v3(s * 0.19, 0.0, 0.0), 0.008, 0.008, gm));
    });
    g.add(limb(v3(0.026, -0.005, 0.207), v3(-0.026, -0.005, 0.207), 0.009, 0.009, gm));
  }
  return g;
}

/** A speech bubble; `side` +1 puts the bubble right of the speaker (tail down-left), -1 the other way. */
export function bubbleMesh(kind: string, side = 1): THREE.Group {
  const g = new THREE.Group();
  const white = mat(P.light, 'soft');
  g.add(mesh(rboxGeo(0.42, 0.29, 0.09, 0.12), white));
  g.add(limb(v3(-0.09 * side, -0.11, 0), v3(-0.16 * side, -0.23, 0), 0.045, 0.02, white));
  const z = 0.05;
  if (kind === 'dots') {
    for (const dx of [-0.1, 0, 0.1])
      g.add(mesh(sphereGeo(0.029, 14, 10), mat(P.navy, 'satin'), [dx, 0, z], null, [1, 1, 0.5]));
  } else if (kind === 'heart') {
    const heart = () => {
      const s = new THREE.Shape();
      s.moveTo(0, -0.07);
      s.bezierCurveTo(-0.02, -0.05, -0.09, -0.01, -0.09, 0.03);
      s.bezierCurveTo(-0.09, 0.07, -0.05, 0.085, -0.025, 0.08);
      s.bezierCurveTo(-0.01, 0.077, 0, 0.065, 0, 0.055);
      s.bezierCurveTo(0, 0.065, 0.01, 0.077, 0.025, 0.08);
      s.bezierCurveTo(0.05, 0.085, 0.09, 0.07, 0.09, 0.03);
      s.bezierCurveTo(0.09, -0.01, 0.02, -0.05, 0, -0.07);
      return s;
    };
    g.add(mesh(shapeGeo('heart', heart, 0.02, 0.012), mat(P.coral, 'satin'), [0, -0.005, z]));
  } else if (kind === 'question') {
    const n = mat(P.navy, 'satin');
    g.add(
      mesh(torusGeo(0.038, 0.014, Math.PI * 1.25, 20), n, [0, 0.035, z], [0, 0, -Math.PI * 0.25]),
    );
    g.add(limb(v3(0, 0.0, z), v3(0, -0.035, z), 0.014, 0.014, n));
    g.add(mesh(sphereGeo(0.017, 12, 8), n, [0, -0.08, z]));
  } else if (kind === 'worry') {
    const cloud = mat(shade(P.lavender, 0.25, P.navy), 'soft');
    for (const [x, y, r] of [
      [-0.06, 0.02, 0.045],
      [0.0, 0.045, 0.058],
      [0.065, 0.02, 0.045],
      [0.0, 0.0, 0.05],
    ] as const) {
      g.add(mesh(sphereGeo(r, 16, 12), cloud, [x, y, z], null, [1, 1, 0.5]));
    }
    for (const x of [-0.045, 0.02, 0.07])
      g.add(
        mesh(
          sphereGeo(0.014, 10, 8),
          mat(P.blue, 'satin'),
          [x, -0.07 - (x > 0 ? 0.015 : 0), z],
          null,
          [0.8, 1.3, 0.6],
        ),
      );
  } else {
    unknown('bubble', kind, { dots: 1, heart: 1, question: 1, worry: 1 });
  }
  return g;
}

// ---- the builder ---------------------------------------------------------------------------

export interface PersonOptions {
  readonly who: string;
  readonly pose: string;
  readonly action: string;
  readonly options: ActionOptions;
  readonly expression: string;
  readonly show: string;
  readonly wears: readonly string[];
  readonly without: readonly string[];
  readonly seat: SeatSpot | null;
  readonly yaw: number;
  /** World points: what the head looks at, a person's lap or arm, what the action is aimed at. */
  readonly lookAt: THREE.Vector3 | null;
  readonly lookAtBody: THREE.Vector3 | null;
  readonly actTarget: THREE.Vector3 | null;
  readonly origin: THREE.Vector3;
  /** The camera's direction, flat, in world space. */
  readonly camDir: THREE.Vector3;
  readonly holds: readonly { readonly kind: string; readonly grip: GripKind }[];
  readonly spotWorld: (name: string) => THREE.Vector3 | null;
}

export interface BuiltPerson {
  readonly group: THREE.Group;
  readonly anchors: Readonly<
    Record<Side, { hand: THREE.Vector3; dir: THREE.Vector3; tip: THREE.Vector3 | null }>
  >;
  /** The hand each held thing is in. */
  readonly held: Readonly<Record<string, Side>>;
  readonly near: Side;
  readonly emote: string | null;
  /** The head's centre, in the body frame. */
  readonly headLocal: THREE.Vector3;
}

/** Build one person. */
export function buildPerson(look: Look, opts: PersonOptions): BuiltPerson {
  const d = dims(look);
  const poseDraw =
    (Object.hasOwn(POSE_DRAW, opts.pose) ? POSE_DRAW[opts.pose] : undefined) ??
    unknown('pose', opts.pose, POSE_DRAW);
  const actDraw =
    (Object.hasOwn(ACTION_DRAW, opts.action) ? ACTION_DRAW[opts.action] : undefined) ??
    unknown('action', opts.action, ACTION_DRAW);
  const pose = poseDraw(d, opts.seat);
  const group = new THREE.Group();
  group.name = opts.who;
  const yaw = opts.yaw;
  const origin = opts.origin;
  const toLocal = (w: THREE.Vector3) =>
    w
      .clone()
      .sub(origin)
      .applyAxisAngle(v3(0, 1, 0), -yaw);

  const skin = mat(look.skin ?? '#C68642', 'soft');
  // what is worn in this picture: the look's accessories, plus `wears`, minus `without`
  const worn = new Set([...(look.accessories ?? []), ...opts.wears]);
  for (const w of opts.without) worn.delete(w);
  const coat = worn.has('coat');
  const topKind = coat ? 'coat' : (look.top?.kind ?? 'jumper');
  const topCol = coat ? (look.coat?.colour ?? P.woodDark) : (look.top?.colour ?? P.blue);
  const topMat = mat(topCol, 'matte');
  const bottomKind = look.bottom?.kind ?? 'trousers';
  const bottomMat = mat(look.bottom?.colour ?? P.navy, 'matte');
  const shoeMat = mat(look.shoes ?? P.navy, 'soft');
  const dark = lightness(topCol) < 0.25;
  const trimMat =
    look.top?.trim && !coat
      ? mat(look.top.trim, 'matte')
      : mat(shade(topCol, dark ? 0.2 : 0.1, dark ? P.light : P.navy), 'matte');

  const camLocal = opts.camDir.clone().applyAxisAngle(v3(0, 1, 0), -yaw);
  const near: Side = camLocal.x >= 0 ? 'left' : 'right';
  const far = other(near);

  // `look` is what the head looks at (the recipe's toward); `target` is what the hands act on
  // (the recipe's target, else toward; for a person, their lap or arm)
  const lookAt = opts.lookAt ? toLocal(opts.lookAt) : null;
  const targetBody = opts.lookAtBody ? toLocal(opts.lookAtBody) : null;
  const target = opts.actTarget ? toLocal(opts.actTarget) : lookAt;
  const expression = opts.expression;
  const FX = face(expression);
  const feels = expression !== 'neutral';
  const spotLocal = (name: string) => {
    const w = opts.spotWorld(name);
    return w ? toLocal(w) : null;
  };

  // first pass with a neutral upper body, to learn the action's lean
  const stoop = THREE.MathUtils.clamp(look.stoop ?? 0, 0, 1);
  const frame = (lean: number) => {
    const pitch = stoop * 0.7 + pose.lean + lean + FX.slump;
    const chest = new THREE.Matrix4()
      .makeTranslation(0, pose.hipY, 0)
      .multiply(new THREE.Matrix4().makeRotationX(pitch));
    const C = (x: number, y: number, z: number) => v3(x, y, z).applyMatrix4(chest);
    const sy = d.torso - 0.01 + FX.shrug;
    const shoulders = {
      left: C(d.shoulderX, sy, stoop * 0.08),
      right: C(-d.shoulderX, sy, stoop * 0.08),
    };
    const neckBase = C(0, d.neck, stoop * 0.22);
    return { pitch, chest, C, shoulders, shoulderY: shoulders.left.y, neckBase };
  };
  let F = frame(0);
  const headCentre = v3(0, d.headR * 0.95 + 0.045, 0.012);
  // which hand reaches for a target: the camera-side hand, unless the target is more than 50°
  // round to the other side (then the far hand, so the arm doesn't cross the body)
  const sideToward = (p: THREE.Vector3): Side => {
    const sf = far === 'left' ? 1 : -1;
    return Math.atan2(p.x * sf, Math.max(p.z, 1e-3)) > 0.87 ? far : near;
  };
  const ctx0 = {
    d,
    pose,
    seat: opts.seat,
    near,
    far,
    target,
    targetBody: opts.actTarget ? target : targetBody,
    spotLocal,
    sideToward,
  };
  const dummyHead = {
    headLocal: (p: THREE.Vector3) => p.clone().add(headCentre).add(F.neckBase),
    headQuat: new THREE.Quaternion(),
  };
  const preview = actDraw.build({ ...ctx0, ...F, ...dummyHead }, opts.options);
  if (preview.lean) F = frame(preview.lean);

  // head: looks at the target (clamped), plus the action's nod and tilt
  let headYaw = 0;
  let headPitchLook = 0;
  if (lookAt && preview.lookAtTarget !== false) {
    const dl = lookAt.clone().sub(F.neckBase.clone().add(headCentre));
    // heads turn most of the way to what they look at, keeping the face toward the camera; when
    // a feeling has to show, they turn less and nod less
    headYaw = THREE.MathUtils.clamp(Math.atan2(dl.x, dl.z) * (feels ? 0.65 : 0.8), -1.0, 1.0);
    headPitchLook = THREE.MathUtils.clamp(
      -Math.atan2(dl.y, Math.hypot(dl.x, dl.z)),
      -0.35,
      feels ? 0.15 : 0.45,
    );
  }
  if (feels && opts.show !== 'profile' && opts.show !== 'back') {
    // keep the face within about 26° of the camera, wherever the head would look
    const camYawLocal = Math.atan2(camLocal.x, camLocal.z);
    headYaw = THREE.MathUtils.clamp(headYaw, camYawLocal - 0.45, camYawLocal + 0.45);
  }
  const hp = preview.head ?? {};
  const actionNod = feels ? Math.min(hp.pitch ?? 0, 0.1) : (hp.pitch ?? 0);
  const headQuat = new THREE.Quaternion().setFromEuler(
    new THREE.Euler(
      actionNod + FX.head + headPitchLook * 0.8 - F.pitch * 0.5,
      headYaw,
      (hp.roll ?? 0) + FX.roll * -SIDE[near],
      'YXZ',
    ),
  );
  const headLocal = (p: THREE.Vector3) =>
    p.clone().add(headCentre).applyQuaternion(headQuat).add(F.neckBase);
  const b: Body = { ...ctx0, ...F, headLocal, headQuat };
  const act = actDraw.build(b, opts.options);

  // --- hands: the action's hands, then held things, then rest
  const hands: Record<Side, HandSpec | null> = { left: null, right: null };
  if (act.near) hands[near] = act.near;
  if (act.far) hands[far] = act.far;
  const held: Record<string, Side> = {};
  // a baby is cradled in the far arm whatever the order, so the near hand stays free
  const holds = opts.holds.some((h) => h.grip === 'cradle')
    ? [...opts.holds].sort((x, y) => Number(y.grip === 'cradle') - Number(x.grip === 'cradle'))
    : opts.holds;
  for (const h of holds) {
    let side = GRIP_META[h.grip].prefers === 'far' ? far : near;
    if (hands[side]) side = other(side);
    if (hands[side]) {
      throw new Error(
        `"${opts.who}" has no free hand for "${h.kind}" (the action "${opts.action}" and other held things use both).`,
      );
    }
    hands[side] = GRIP_DRAW[h.grip](b, side);
    held[h.kind] = side;
  }
  // feelings in the free hands (hands the action and held things leave free)
  const chestZ = 0.8 * d.w * 0.172 + 0.07;
  const free = [near, far].filter((sd) => !hands[sd]);
  const gesture = (side: Side, kind: Gesture): HandSpec | null => {
    const s = SIDE[side];
    if (kind === 'chest')
      return {
        hand: F.C(s * 0.03, d.torso * 0.88, chestZ - 0.015),
        pole: v3(s, -1, -0.2),
        open: true,
      };
    if (kind === 'clasp')
      return { hand: F.C(s * 0.04, d.torso * 0.62, chestZ + 0.01), pole: v3(s, -1, -0.3) };
    if (kind === 'cheek')
      return { hand: headLocal(v3(s * 0.175, -0.1, 0.08)), pole: v3(s * 0.6, -1, 0.2), open: true };
    if (kind === 'behind') {
      // relaxed: hands clasped behind the back when standing (seated hands stay at rest)
      return pose.seated
        ? null
        : { hand: v3(s * 0.07, pose.hipY + 0.03, -0.17), pole: v3(s, -0.4, 0.4) };
    }
    return pose.seated
      ? { hand: v3(s * 0.27, F.shoulderY - 0.06, 0.2), pole: v3(s * 0.6, -1, -0.5), open: true }
      : {
          hand: v3(s * (d.shoulderX + 0.22), F.shoulderY + 0.02, 0.12),
          pole: v3(s * 0.5, -1, -0.6),
          open: true,
        };
  };
  if (FX.hand === 'cheek') {
    // a hand to the cheek on the camera side if free, and the other to the chest
    if (free.includes(near)) hands[near] = gesture(near, 'cheek');
    for (const sd of free) if (!hands[sd]) hands[sd] = gesture(sd, 'chest');
  } else if (FX.hand === 'clasp') {
    for (const sd of free) hands[sd] = gesture(sd, free.length === 2 ? 'clasp' : 'chest');
  } else if (FX.hand) {
    for (const sd of free) hands[sd] = gesture(sd, FX.hand);
  }
  const handSpec = (side: Side): HandSpec => hands[side] ?? restHand(b, side);

  // --- legs and feet
  const legMat = bottomKind === 'trousers' ? bottomMat : skin;
  for (const L of pose.legs) {
    group.add(limb(L.hip, L.knee, d.thighR, d.kneeR, legMat));
    group.add(limb(L.knee, L.ankle, d.kneeR, d.ankleR, legMat));
    if (pose.inBed) continue; // feet are under the covers
    group.add(
      mesh(rboxGeo(0.12 * d.w, 0.08, 0.21, 0.04), shoeMat, [
        L.ankle.x,
        Math.max(0.04, L.ankle.y - 0.035),
        L.ankle.z + 0.05,
      ]),
    );
  }

  // --- lower body
  if (bottomKind === 'skirt') {
    if (pose.seated) {
      const lapLen = d.thigh + 0.13;
      group.add(
        mesh(rboxGeo(0.38 * d.w, 0.16, lapLen, 0.07), bottomMat, [
          0,
          pose.hipY + 0.008,
          lapLen / 2 - 0.1,
        ]),
      );
      group.add(
        mesh(
          rboxGeo(0.39 * d.w, 0.18, 0.065, 0.03),
          bottomMat,
          [0, pose.hipY - 0.075, d.thigh + 0.045],
          [0.08, 0, 0],
        ),
      );
    } else {
      const kneeY = d.ankle + d.shin;
      const top = pose.hipY + 0.06;
      const hem = kneeY - 0.035;
      const prof = [
        [0, hem],
        [0.205 * d.w, hem],
        [0.218 * d.w, hem + 0.022],
        [0.19 * d.w, (top + hem) / 2],
        [0.165 * d.w, top - 0.02],
        [0.12, top],
        [0, top + 0.005],
      ] as const;
      group.add(
        mesh(
          latheGeo(`skirt|${d.w}|${top.toFixed(3)}`, prof, 40),
          bottomMat,
          [0, 0, 0],
          null,
          [1, 1, 0.84],
        ),
      );
    }
  } else {
    group.add(
      mesh(sphereGeo(0.165, 28, 16), bottomMat, [0, pose.hipY + 0.01, -0.005], null, [
        d.w * 1.02,
        0.64,
        0.8,
      ]),
    );
  }

  // --- torso and its details, in the chest frame
  const torso = new THREE.Group();
  torso.applyMatrix4(F.chest);
  const depth = 0.8 * d.w;
  torso.add(
    mesh(
      latheGeo(`torso|${topKind}|${d.neck.toFixed(3)}`, torsoProfile(topKind, d), 44),
      topMat,
      [0, 0, 0],
      null,
      [d.w, 1, depth],
    ),
  );
  const frontZ = depth * 0.172;
  const navyM = mat(P.navy, 'satin');
  if (topKind === 'cardigan') {
    // a white collar and navy buttons down the front
    for (const s of SIDES) {
      const lobe = mesh(
        sphereGeo(1, 20, 14),
        mat(P.light, 'soft'),
        [s * 0.05, d.neck - 0.012, frontZ * 0.62],
        [0.35, s * 0.55, s * 0.35],
        [0.068, 0.028, 0.046],
      );
      torso.add(lobe);
    }
    for (let i = 0; i < 3; i++)
      torso.add(
        mesh(
          sphereGeo(0.016, 12, 8),
          navyM,
          [0, d.neck * (0.66 - i * 0.2), frontZ + 0.006],
          null,
          [1, 1, 0.6],
        ),
      );
    torso.add(
      mesh(
        torusGeo(0.168, 0.024, Math.PI * 2, 44),
        topMat,
        [0, -0.095, 0],
        [Math.PI / 2, 0, 0],
        [d.w, depth * 1.08, 1],
      ),
    );
  } else if (topKind === 'tunic') {
    for (const s of SIDES)
      torso.add(
        limb(
          v3(s * 0.07, d.neck + 0.0, frontZ * 0.55),
          v3(0, d.neck - 0.1, frontZ + 0.002),
          0.017,
          0.017,
          trimMat,
        ),
      );
    torso.add(
      mesh(
        torusGeo(0.18, 0.019, Math.PI * 2, 48),
        trimMat,
        [0, -0.13, 0],
        [Math.PI / 2, 0, 0],
        [d.w, depth, 1],
      ),
    );
    torso.add(
      mesh(rboxGeo(0.075, 0.07, 0.022, 0.009), trimMat, [0.085, d.neck * 0.6, frontZ - 0.004]),
    );
    torso.add(
      limb(
        v3(0.072, d.neck * 0.62, frontZ + 0.006),
        v3(0.072, d.neck * 0.76, frontZ + 0.004),
        0.008,
        0.008,
        mat(P.light),
      ),
    );
  } else if (topKind === 'coat') {
    // wide lapels, two big buttons; seated, the coat skirts lie over the thighs
    for (const s of SIDES) {
      torso.add(
        mesh(
          sphereGeo(1, 20, 14),
          trimMat,
          [s * 0.06, d.neck - 0.03, frontZ * 0.72],
          [0.3, s * 0.6, s * 0.5],
          [0.08, 0.035, 0.05],
        ),
      );
    }
    for (let i = 0; i < 2; i++)
      torso.add(
        mesh(
          sphereGeo(0.02, 12, 8),
          navyM,
          [0.03, d.neck * (0.5 - i * 0.28), frontZ + 0.008],
          null,
          [1, 1, 0.6],
        ),
      );
    torso.add(
      mesh(
        torusGeo(0.175, 0.026, Math.PI * 2, 48),
        trimMat,
        [0, -0.19, 0],
        [Math.PI / 2, 0, 0],
        [d.w * 1.06, depth * 1.1, 1],
      ),
    );
    if (pose.seated && !pose.inBed) {
      group.add(
        mesh(rboxGeo(0.4 * d.w, 0.14, d.thigh * 0.75, 0.06), topMat, [
          0,
          pose.hipY + 0.02,
          d.thigh * 0.3,
        ]),
      );
    }
  } else {
    torso.add(
      mesh(
        torusGeo(0.068, 0.024, Math.PI * 2, 32),
        trimMat,
        [0, d.neck + 0.012, 0.0],
        [Math.PI / 2, 0, 0],
      ),
    );
    torso.add(
      mesh(
        torusGeo(0.165, 0.024, Math.PI * 2, 48),
        trimMat,
        [0, -0.07, 0],
        [Math.PI / 2, 0, 0],
        [d.w, depth, 1],
      ),
    );
  }
  if (worn.has('pendant-alarm')) {
    // a cord from both sides of the neck to a white pendant with a coral button
    const py = d.neck * 0.58;
    const pz = frontZ + 0.022;
    const cord = mat(P.grey, 'satin');
    for (const s of SIDES)
      torso.add(
        limb(
          v3(s * 0.058, d.neck + 0.005, frontZ * 0.45),
          v3(s * 0.008, py + 0.03, pz),
          0.0065,
          0.0065,
          cord,
        ),
      );
    torso.add(
      mesh(
        puckGeo(0.036, 0.018, 0.007, 24),
        mat(P.light, 'satin'),
        [0, py, pz - 0.006],
        [Math.PI / 2, 0, 0],
      ),
    );
    torso.add(
      mesh(
        sphereGeo(0.021, 14, 10),
        mat(P.coral, 'satin'),
        [0, py, pz + 0.014],
        null,
        [1, 1, 0.55],
      ),
    );
  }
  group.add(torso);

  // --- neck and head
  group.add(
    limb(
      F.C(0, d.neck - 0.04, stoop * 0.12),
      F.neckBase.clone().add(v3(0, 0.05, 0)),
      0.056,
      0.053,
      skin,
    ),
  );
  const head = new THREE.Group();
  head.position.copy(F.neckBase);
  head.quaternion.copy(headQuat);
  const inner = new THREE.Group();
  inner.position.copy(headCentre);
  inner.add(mesh(sphereGeo(d.headR, 44, 30), skin, [0, 0, 0], null, [0.97, 1.0, 0.94]));
  inner.add(buildFace(look, d, expression, SIDE[near]));
  inner.add(buildHair(look, d, opts.who));
  head.add(inner);
  group.add(head);

  // --- arms
  const anchors = {} as Record<
    Side,
    { hand: THREE.Vector3; dir: THREE.Vector3; tip: THREE.Vector3 | null }
  >;
  for (const side of ['left', 'right'] as const) {
    const spec = handSpec(side);
    const S = F.shoulders[side];
    const sol = reach(S, spec.hand, d, spec.pole);
    if (topKind === 'tunic') {
      const mid = S.clone().lerp(sol.E, 0.62);
      group.add(limb(S, mid, d.armR * 1.15, d.armR * 1.08, topMat));
      const cuff = mesh(torusGeo(d.armR * 1.02, 0.016, Math.PI * 2, 20), trimMat, [
        mid.x,
        mid.y,
        mid.z,
      ]);
      cuff.lookAt(sol.E);
      group.add(cuff);
      group.add(limb(mid, sol.E, d.armR * 0.88, d.armR * 0.84, skin));
      group.add(limb(sol.E, sol.W, d.armR * 0.84, d.wristR * 0.95, skin));
    } else {
      group.add(limb(S, sol.E, d.armR, d.armR * 0.92, topMat));
      group.add(limb(sol.E, sol.W, d.armR * 0.92, d.wristR * 1.05, topMat));
      const cuff = mesh(torusGeo(d.wristR * 1.0, 0.014, Math.PI * 2, 20), trimMat, [
        sol.W.x,
        sol.W.y,
        sol.W.z,
      ]);
      cuff.lookAt(sol.E);
      group.add(cuff);
    }
    // mitten hand, flattened across the palm and lying along the forearm
    const hand = mesh(
      sphereGeo(1, 22, 16),
      skin,
      [sol.H.x, sol.H.y, sol.H.z],
      null,
      spec.open ? [0.066, 0.07, 0.04] : [0.058, 0.068, 0.046],
    );
    hand.quaternion.setFromUnitVectors(v3(0, 1, 0), sol.dir);
    group.add(hand);
    if (spec.point)
      group.add(limb(sol.H, sol.H.clone().addScaledVector(sol.dir, 0.075), 0.017, 0.015, skin));
    anchors[side] = { hand: sol.H.clone(), dir: sol.dir.clone(), tip: spec.tip ?? null };
  }
  for (const it of act.items ?? []) group.add(it);

  return {
    group,
    anchors,
    held,
    near,
    emote: act.emote ?? null,
    headLocal: headLocal(v3(0, 0, 0)),
  };
}

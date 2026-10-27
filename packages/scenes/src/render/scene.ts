// Recipe (v1) in, scene out. buildScene() checks the recipe, resolves places and facings, builds
// the setting, the people (with what they hold), the props and any speech bubbles, frames an
// orthographic camera (30° up, 45° round) and returns a light rig for the renderer. It runs in Node
// as well as the browser: only drawing needs WebGL.
import * as THREE from 'three';
import { RecipeError } from '../recipe/errors.js';
import { expressionTarget, resolveExpression } from '../recipe/expression.js';
import type { CastMember, Expression, Framing, SceneRecipe } from '../recipe/types.js';
import { PROPS, lightForTime, posesAt, spotsFor } from '../recipe/vocabulary.js';
import type { GripKind } from '../recipe/vocabulary.js';
import { validateRecipe } from '../recipe/validate.js';
import { hashString, resetShared, shadowAll, v3, withLift } from './base.js';
import { ACTION_DRAW, bubbleMesh, buildPerson } from './person.js';
import type { BuiltPerson, Look } from './person.js';
import { placeHeld, placeProp, slotPosition, withOfferedSpots } from './props.js';
import { setting } from './settings.js';
import type { Spot } from './settings.js';

export const VIEW = { azimuth: 45, elevation: 30 } as const;

export interface LightRig {
  readonly key: string;
  readonly keyI: number;
  readonly sky: string;
  readonly skyI: number;
  readonly ambient: number;
  readonly ground: string;
  /** How much the people (and a baby) glow in their own colours, so faces read in a dark room. */
  readonly people?: number;
}

export const LIGHT_RIGS: Readonly<Record<string, LightRig>> = {
  morning: {
    key: '#FFF7EE',
    keyI: 2.3,
    sky: '#F1F4FF',
    skyI: 1.7,
    ambient: 0.9,
    ground: '#FFEFE8',
  },
  afternoon: {
    key: '#FFEEDC',
    keyI: 2.3,
    sky: '#F4F1FF',
    skyI: 1.6,
    ambient: 0.9,
    ground: '#FFEDE2',
  },
  evening: {
    key: '#FFDDBA',
    keyI: 2.0,
    sky: '#E9E6FF',
    skyI: 1.35,
    ambient: 0.8,
    ground: '#FFE0D0',
  },
  // dark and cool: moonlight and a dim sky, so the lamps (lit at night) warm the room; the people
  // glow a little in their own colours (`people`), so faces read as they do by day (B106)
  night: {
    key: '#C6D2F5',
    keyI: 1.5,
    sky: '#98A6DD',
    skyI: 1.1,
    ambient: 0.55,
    ground: '#56608A',
    people: 0.58,
  },
};
export const EXPOSURE = 1.25;

/** The camera framings: the recipe's two, and the square thumbnail framing the renderer picks. */
export type BuildFraming = 'close' | 'diorama' | 'thumb';

/** How an output frames its camera: `frame` as the recipe says (close by default), `thumb` its own way. */
export function cameraFraming(output: Framing, recipeFraming: string | undefined): BuildFraming {
  if (output === 'thumb') return 'thumb';
  return recipeFraming === 'diorama' ? 'diorama' : 'close';
}

export interface Rig extends LightRig {
  readonly exposure: number;
  /** The camera's direction, flat. */
  readonly camFlat: THREE.Vector3;
  /** How far the lights' shadow cameras reach. */
  readonly radius: number;
}

export interface BuiltScene {
  readonly scene: THREE.Scene;
  readonly camera: THREE.OrthographicCamera;
  readonly target: THREE.Vector3;
  readonly rig: Rig;
  readonly stats: {
    readonly framing: BuildFraming;
    /** The tallest person's height as a share of the frame's. */
    readonly tallestShare: number;
    /** The people's height together as a share of the frame's. */
    readonly peopleShare: number;
    /** Who is drawn, in recipe order, and the expression each shows. */
    readonly people: readonly { readonly who: string; readonly expression: string }[];
    /** The props placed, in recipe order, and the things held. */
    readonly props: readonly string[];
    readonly held: readonly string[];
    readonly light: string;
  };
  /** Free what the scene made for itself (call after drawing). */
  dispose(): void;
}

function camDirection(): THREE.Vector3 {
  const az = THREE.MathUtils.degToRad(VIEW.azimuth);
  const el = THREE.MathUtils.degToRad(VIEW.elevation);
  return v3(Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el));
}

const wrap = (angle: number): number => {
  let a = angle;
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
};

/** Body yaw for a wanted direction `a` and a `show`, given the camera's yaw `c`. */
function showYaw(
  a: number,
  c: number,
  show: string,
  face: { keep?: number; cap?: number } = {},
): number {
  const d = wrap(a - c);
  const sgn = d >= 0 ? 1 : -1;
  if (show === 'profile') return c + (sgn * Math.PI) / 2;
  if (show === 'back') return c + sgn * Math.max(Math.abs(d), 2.5);
  // 'face': keep about two thirds of the turn toward the target, at most 60° from the camera
  // (actions that handle a thing, like watering, keep more so the thing shows)
  return c + sgn * Math.min(Math.abs(d) * (face.keep ?? 0.65), face.cap ?? 1.05);
}

/** The kit's own canonical JSON, which seeds a recipe without a `frame`. */
function canonical(x: unknown): string {
  if (Array.isArray(x)) return `[${(x as unknown[]).map(canonical).join(',')}]`;
  if (x && typeof x === 'object') {
    const record = x as Record<string, unknown>;
    return `{${Object.keys(record)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonical(record[k])}`)
      .join(',')}}`;
  }
  return JSON.stringify(x);
}

interface Placed {
  readonly who: string;
  readonly look: Look;
  readonly at: string;
  readonly toward?: string;
  readonly target?: string;
  readonly spot: Spot & { readonly type: 'seat' | 'floor' };
  readonly pose: string;
  readonly action: string;
  readonly options: { readonly bubble?: string; readonly device?: string };
  readonly show: string;
  readonly expression: string;
  readonly holds: readonly { readonly kind: string; readonly grip: GripKind }[];
  readonly wears: readonly string[];
  readonly without: readonly string[];
  readonly pos: THREE.Vector3;
  yaw: number;
  lookAt: THREE.Vector3 | null;
  lookAtBody: THREE.Vector3 | null;
  actTarget: THREE.Vector3 | null;
  built?: BuiltPerson;
}

export interface BuildOptions {
  readonly width: number;
  readonly height: number;
  readonly framing: BuildFraming;
  /** The expression the step's feeling gives; the subject (or first person) takes it. */
  readonly expression?: Expression;
}

/** Build a recipe's scene. Throws a RecipeError when the kit can't draw it. */
export function buildScene(
  recipe: SceneRecipe,
  cast: readonly CastMember[],
  opts: BuildOptions,
): BuiltScene {
  const issues = validateRecipe(recipe, cast);
  if (issues.length) throw new RecipeError(issues);
  // nothing made for an earlier scene carries over, so the scene is the same whatever came before
  resetShared();
  const looks = new Map(cast.map((m) => [m.id, m.look as Look]));
  const block = recipe.setting;
  const kind = block.kind;
  const seed = hashString(recipe.frame ?? canonical(recipe));
  const S = setting(kind, block);
  const meta = spotsFor(kind, block);
  const framing = opts.framing;
  const light = block.light ?? (block.time !== undefined ? lightForTime(block.time) : 'afternoon');
  const lightRig = LIGHT_RIGS[light];
  if (!lightRig) throw new Error(`Unknown light "${light}".`);
  const camDir = camDirection();
  const camFlat = v3(camDir.x, 0, camDir.z).normalize();
  const camYaw = Math.atan2(camFlat.x, camFlat.z);
  const scene = new THREE.Scene();
  const root = new THREE.Group();
  scene.add(root);
  const props = recipe.props ?? [];
  // the setting's spots, and those props bring with them (a cot's cot.top)
  const spots = withOfferedSpots(S.spots, props);
  const spotOf = (name: string): Spot | undefined =>
    Object.hasOwn(spots, name) ? spots[name] : undefined;

  // where things on surfaces will go, so people can face or reach them
  const surfaceTarget: Record<string, THREE.Vector3> = {};
  const counts: Record<string, number> = {};
  for (const pr of props) {
    const sp = pr.on !== undefined ? spotOf(pr.on) : undefined;
    if (pr.on !== undefined && sp?.type === 'surface') {
      const i = counts[pr.on] ?? 0;
      counts[pr.on] = i + 1;
      if (i === 0)
        surfaceTarget[pr.on] = slotPosition(sp, 0)
          .pos.clone()
          .add(v3(0, 0.08, 0));
    }
  }

  // 1. who is where
  const takes = opts.expression === undefined ? null : expressionTarget(recipe);
  const people = new Map<string, Placed>();
  recipe.people.forEach((p, i) => {
    const spot = spotOf(p.at);
    const spotMeta = Object.hasOwn(meta, p.at) ? meta[p.at] : undefined;
    if (!spot || (spot.type !== 'seat' && spot.type !== 'floor') || !spotMeta)
      throw new Error(`No place "${p.at}".`);
    const expression =
      i === takes && opts.expression !== undefined ? opts.expression : (p.expression ?? 'neutral');
    people.set(p.who, {
      who: p.who,
      look: looks.get(p.who) ?? {},
      at: p.at,
      ...(p.toward !== undefined ? { toward: p.toward } : {}),
      ...(p.target !== undefined ? { target: p.target } : {}),
      spot,
      pose: p.pose ?? posesAt(spotMeta)[0] ?? 'stand',
      action: p.action ?? 'none',
      options: {
        ...(p.bubble !== undefined ? { bubble: p.bubble } : {}),
        ...(p.device !== undefined ? { device: p.device } : {}),
      },
      show: p.show ?? 'face',
      expression: resolveExpression(expression),
      holds: (p.holds ?? []).map((k) => {
        const grip = PROPS[k]?.grip;
        if (!grip) throw new Error(`"${k}" can't be held.`);
        return { kind: k, grip };
      }),
      wears: p.wears ?? [],
      without: p.without ?? [],
      pos: spot.pos.clone(),
      yaw: 0,
      lookAt: null,
      lookAtBody: null,
      actTarget: null,
    });
  });

  // 2. which way everyone faces, and what they look at
  const seatYaw: Record<string, number> = {};
  const headY = (q: Placed) => q.pos.y + (q.pose === 'sit' ? 0.95 : 1.2 * (q.look.height ?? 1));
  const spotPoint = (name: string, sp: Spot, floorY: number): THREE.Vector3 =>
    surfaceTarget[name] ??
    (sp.type === 'surface'
      ? sp.pos.clone().setY(sp.y + 0.05)
      : sp.type === 'wall'
        ? sp.pos.clone()
        : sp.pos.clone().setY(floorY));
  for (const Q of people.values()) {
    const t = Q.toward;
    let lookAt: THREE.Vector3 | null = null;
    let a = camYaw;
    if (t !== undefined) {
      const R = people.get(t);
      const sp = spotOf(t);
      if (R) lookAt = R.pos.clone().setY(headY(R));
      else if (sp) lookAt = spotPoint(t, sp, 1.2);
      if (lookAt) {
        const dir = lookAt.clone().sub(Q.pos);
        if (Math.hypot(dir.x, dir.z) > 0.05) a = Math.atan2(dir.x, dir.z);
      }
    } else if (Q.show === 'profile' || Q.show === 'back') {
      a = camYaw + (Q.show === 'back' ? Math.PI : Math.PI / 2);
    }
    // an action may want the body square to what it handles (watering), but when a feeling is
    // set, showing the face wins
    let yaw = showYaw(
      a,
      camYaw,
      Q.show,
      Q.expression === 'neutral' ? ACTION_DRAW[Q.action]?.face : { keep: 0.6, cap: 0.55 },
    );
    if (Q.spot.type === 'seat') {
      seatYaw[Q.at] = yaw;
      const dlt = THREE.MathUtils.clamp(wrap(yaw - Q.spot.yaw), -Q.spot.turn, Q.spot.turn);
      yaw = Q.spot.yaw + dlt;
    }
    Q.yaw = yaw;
    Q.lookAt = lookAt;
  }
  // a second pass, now everyone's yaw is known: where to reach to touch someone (their lap or
  // arm), and what the action is aimed at when `target` differs from `toward`
  const bodyPoint = (R: Placed) =>
    R.pose === 'sit'
      ? R.pos
          .clone()
          .setY(0.44)
          .addScaledVector(v3(Math.sin(R.yaw), 0, Math.cos(R.yaw)), 0.2)
      : R.pos.clone().setY(0.85);
  for (const Q of people.values()) {
    const towardPerson = Q.toward !== undefined ? people.get(Q.toward) : undefined;
    if (towardPerson) Q.lookAtBody = bodyPoint(towardPerson);
    const t = Q.target;
    if (t === undefined) continue;
    const R = people.get(t);
    const sp = spotOf(t);
    if (R) Q.actTarget = bodyPoint(R);
    else if (sp) Q.actTarget = spotPoint(t, sp, 0.8);
  }

  // 3. the setting (seats turn to their sitters; optional seats appear when used)
  const used = new Set<string>([
    ...[...people.values()].map((Q) => Q.at),
    ...props
      .flatMap((pr) => [pr.on, pr.against, pr.at])
      .filter((x): x is string => x !== undefined),
  ]);
  const settingGroup = S.build({ seatYaw, used, seed, light });
  settingGroup.name = `setting:${kind}`;
  root.add(settingGroup);

  // 4. people, with what they hold
  const spotWorld = (name: string) => spotOf(name)?.pos.clone() ?? null;
  const ctxTime = block.time !== undefined ? { time: block.time } : {};
  // what props need of the light and the camera: lamps are lit at night, a baby faces the camera
  const peopleLift = lightRig.people ?? 0;
  const ctxLight = { light, camDir: camFlat, ...(peopleLift ? { lift: peopleLift } : {}) };
  const held: string[] = [];
  for (const Q of people.values()) {
    const built = withLift(peopleLift, () =>
      buildPerson(Q.look, {
        who: Q.who,
        pose: Q.pose,
        action: Q.action,
        options: Q.options,
        expression: Q.expression,
        show: Q.show,
        wears: Q.wears,
        without: Q.without,
        seat: Q.spot.type === 'seat' ? Q.spot : null,
        yaw: Q.yaw,
        lookAt: Q.lookAt,
        lookAtBody: Q.lookAtBody,
        actTarget: Q.actTarget ?? null,
        origin: Q.pos,
        camDir: camFlat,
        holds: Q.holds,
        spotWorld,
      }),
    );
    built.group.position.copy(Q.pos);
    built.group.rotation.y = Q.yaw;
    root.add(built.group);
    built.group.updateMatrixWorld(true);
    Q.built = built;
    for (const h of Q.holds) {
      const side = built.held[h.kind];
      if (!side) continue;
      placeHeld(h.kind, built.anchors[side], { group: built.group, yaw: Q.yaw }, root, {
        seed,
        ...ctxTime,
        ...ctxLight,
      });
      held.push(h.kind);
    }
  }

  // 5. props
  const placeCtx = { spots, seed, used: {}, ...ctxTime, ...ctxLight };
  const propObjs = props.map((pr) => ({ pr, obj: placeProp(pr, root, placeCtx) }));

  // 6. speech bubbles, above the head and leaning toward whoever is listening
  const bubbles: THREE.Group[] = [];
  for (const Q of people.values()) {
    const built = Q.built;
    if (!built?.emote) continue;
    const head = built.headLocal.clone().applyMatrix4(built.group.matrixWorld);
    const toward = Q.lookAt ? Q.lookAt.clone().sub(head).setY(0).normalize() : camFlat.clone();
    const side = v3(camFlat.z, 0, -camFlat.x); // screen right
    const lean = Math.sign(toward.dot(side)) || 1;
    // the tail points back to the speaker; at night it glows as the people do
    const b = withLift(peopleLift, () => bubbleMesh(built.emote ?? '', lean));
    b.position
      .copy(head)
      .add(v3(0, 0.44, 0))
      .addScaledVector(side, lean * 0.2);
    b.rotation.y = camYaw;
    b.name = `bubble:${built.emote}`;
    root.add(b);
    bubbles.push(b);
  }

  shadowAll(root);

  // ground that only shows shadow, fading out so the page edges stay the background colour
  const groundMat = new THREE.ShadowMaterial({ color: '#4A4E5E', opacity: 0.2 });
  groundMat.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader.replace(
      'void main() {',
      'varying vec2 vGroundUv;\nvoid main() {\n vGroundUv = uv;',
    );
    sh.fragmentShader = sh.fragmentShader
      .replace('void main() {', 'varying vec2 vGroundUv;\nvoid main() {')
      .replace(
        '#include <fog_fragment>',
        '#include <fog_fragment>\n gl_FragColor.a *= 1.0 - smoothstep(0.17, 0.4, length(vGroundUv - 0.5));',
      );
  };
  const groundGeo = new THREE.PlaneGeometry(16, 16);
  const ground = new THREE.Mesh(groundGeo, groundMat);
  ground.rotation.x = -Math.PI / 2;
  ground.position.y = S.bounds.min.y - 0.002;
  ground.receiveShadow = true;
  scene.add(ground);

  // 7. camera
  const aspect = opts.width / opts.height;
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 100);
  const target = S.bounds.getCenter(new THREE.Vector3());
  camera.position.copy(target).addScaledVector(camDir, 30);
  camera.lookAt(target);
  camera.updateMatrixWorld(true);
  const inv = camera.matrixWorldInverse;
  const box2 = () =>
    new THREE.Box2(new THREE.Vector2(Infinity, Infinity), new THREE.Vector2(-Infinity, -Infinity));
  const viewBox = (box3: THREE.Box3) => {
    const out = box2();
    for (let i = 0; i < 8; i++) {
      const c = v3(
        i & 1 ? box3.max.x : box3.min.x,
        i & 2 ? box3.max.y : box3.min.y,
        i & 4 ? box3.max.z : box3.min.z,
      ).applyMatrix4(inv);
      out.expandByPoint(new THREE.Vector2(c.x, c.y));
    }
    return out;
  };
  // tight screen box of an object: the union of each mesh's own box, projected
  const objBox = (obj: THREE.Object3D) => {
    const out = box2();
    obj.updateMatrixWorld(true);
    obj.traverse((o) => {
      if (!(o instanceof THREE.Mesh)) return;
      const geometry = o.geometry as THREE.BufferGeometry;
      if (!geometry.boundingBox) geometry.computeBoundingBox();
      const bb = geometry.boundingBox;
      if (!bb) return;
      for (let i = 0; i < 8; i++) {
        const c = v3(
          i & 1 ? bb.max.x : bb.min.x,
          i & 2 ? bb.max.y : bb.min.y,
          i & 4 ? bb.max.z : bb.min.z,
        )
          .applyMatrix4(o.matrixWorld)
          .applyMatrix4(inv);
        out.expandByPoint(new THREE.Vector2(c.x, c.y));
      }
    });
    return out;
  };
  const roomBox = viewBox(S.bounds);
  const peopleBox = box2();
  const focus = box2();
  let tallest = 0;
  for (const Q of people.values()) {
    if (!Q.built) continue;
    const vb = objBox(Q.built.group);
    // thumbnails keep the head and the action: drop the lowest part (legs and feet)
    if (framing === 'thumb') vb.min.y = vb.max.y - (vb.max.y - vb.min.y) * 0.7;
    tallest = Math.max(tallest, vb.max.y - vb.min.y);
    peopleBox.union(vb);
  }
  focus.union(peopleBox);
  for (const b of bubbles) focus.union(objBox(b));
  if (framing === 'close') {
    for (const { pr, obj } of propObjs) {
      const wp = new THREE.Box3().setFromObject(obj).getCenter(new THREE.Vector3());
      // in frame: props within 1 m of someone, and anything someone looks at or acts on
      const nearPerson = [...people.values()].some(
        (Q) =>
          Math.hypot(wp.x - Q.pos.x, wp.z - Q.pos.z) < 1.0 ||
          [pr.on, pr.at, pr.against].some(
            (sp) => sp !== undefined && (sp === Q.toward || sp === Q.target),
          ),
      );
      if (nearPerson || !people.size) focus.union(objBox(obj));
    }
  }
  let h: number;
  let cx: number;
  let cy: number;
  if (framing === 'diorama' || focus.isEmpty()) {
    const m = 0.05;
    h =
      Math.max(roomBox.max.y - roomBox.min.y, (roomBox.max.x - roomBox.min.x) / aspect) *
      (1 + m * 2);
    cx = (roomBox.min.x + roomBox.max.x) / 2;
    cy = (roomBox.min.y + roomBox.max.y) / 2;
  } else {
    const share = framing === 'thumb' ? 0.8 : 0.64;
    const fill = framing === 'close' ? 0.9 : 0.94;
    h = Math.max(
      tallest / share,
      (focus.max.y - focus.min.y) / fill,
      (focus.max.x - focus.min.x) / (aspect * fill),
    );
    const fc = focus.getCenter(new THREE.Vector2());
    cx = fc.x;
    cy = fc.y + h * (framing === 'close' ? 0.04 : 0.01);
  }
  camera.left = cx - (h * aspect) / 2;
  camera.right = cx + (h * aspect) / 2;
  camera.top = cy + h / 2;
  camera.bottom = cy - h / 2;
  camera.updateProjectionMatrix();

  return {
    scene,
    camera,
    target,
    rig: { ...lightRig, exposure: EXPOSURE, camFlat, radius: Math.max(S.size.w, S.size.d) * 1.1 },
    stats: {
      framing,
      tallestShare: tallest / h,
      peopleShare: peopleBox.isEmpty() ? 0 : (peopleBox.max.y - peopleBox.min.y) / h,
      people: [...people.values()].map((Q) => ({ who: Q.who, expression: Q.expression })),
      props: props.map((pr) => pr.kind),
      held,
      light,
    },
    dispose() {
      groundGeo.dispose();
      groundMat.dispose();
      resetShared();
    },
  };
}

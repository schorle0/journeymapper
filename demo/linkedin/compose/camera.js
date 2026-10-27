// What the camera sees at a time: which frame of a shot, and where the shot sits in its window or
// phone. Pure functions of the shot, the scene and the time.

import { EASE, clamp, lerp, progress } from './motion.js';

/**
 * The rectangle a camera key looks at, in the shot's CSS pixels: its region (or the whole shot),
 * cropped by fractions. `onMissing(name)` hears of a region the shot doesn't have.
 */
export function keyRect(shot, key, onMissing) {
  let rect = { x: 0, y: 0, w: shot.cssWidth, h: shot.cssHeight };
  if (key.region !== undefined) {
    const region = shot.regions?.[key.region];
    if (region !== undefined && region.w > 0 && region.h > 0) rect = region;
    else onMissing?.(key.region);
  }
  if (key.crop !== undefined) {
    const [x0, y0, x1, y1] = key.crop;
    rect = {
      x: rect.x + rect.w * x0,
      y: rect.y + rect.h * y0,
      w: rect.w * (x1 - x0),
      h: rect.h * (y1 - y0),
    };
  }
  return rect;
}

/**
 * Follows a camera's keys at `localT` seconds into its scene: holds before the first key and after
 * the last, and between two keys mixes their states with the in_out easing. `stateOf(key)` turns
 * a key into a state; `mix(a, b, p)` blends two.
 */
export function along(keys, localT, stateOf, mix) {
  const list = keys !== undefined && keys.length > 0 ? keys : [{ at: 0 }];
  if (localT <= list[0].at) return stateOf(list[0]);
  const last = list[list.length - 1];
  if (localT >= last.at) return stateOf(last);
  let i = 0;
  while (localT >= list[i + 1].at) i += 1;
  const a = list[i];
  const b = list[i + 1];
  return mix(stateOf(a), stateOf(b), EASE.inOut(progress(localT, a.at, b.at - a.at)));
}

// --- The desktop window ----------------------------------------------------------------------
//
// A view is the window's screen: `w` × `h` video pixels, with `safe`, the part where what matters
// must sit (above LinkedIn's player controls), `pad` around a region, and `maxScale`, the closest
// the camera goes (CSS pixels to video pixels): 3.2, for the close-ups of the `overlay` and
// `branches` shots, which capture.mjs takes at 3×; the other desktop shots are taken at 2×.
// A state is `{ s, fx, fy }`: the scale, and the shot's point (CSS pixels) at the safe part's centre.

/** Where the shot's image goes for a state: its scale and offset, always covering the screen. */
export function placement(shot, state, view) {
  const width = shot.cssWidth * state.s;
  const height = shot.cssHeight * state.s;
  let tx = view.safe.x + view.safe.w / 2 - state.fx * state.s;
  let ty = view.safe.y + view.safe.h / 2 - state.fy * state.s;
  tx = width >= view.w ? clamp(tx, view.w - width, 0) : (view.w - width) / 2;
  ty = height >= view.h ? clamp(ty, view.h - height, 0) : (view.h - height) / 2;
  return { s: state.s, tx, ty };
}

/**
 * The state that frames a key's rectangle in the safe part, as close as the rectangle allows,
 * never so far out that the screen shows past the shot's edges, and adjusted for those edges: its
 * point is the one the clamped placement really puts at the centre, so moves between keys start
 * and stop smoothly.
 */
export function desktopState(shot, key, view, onMissing) {
  const rect = keyRect(shot, key, onMissing);
  const fit = Math.min(
    (view.safe.w - 2 * view.pad) / rect.w,
    (view.safe.h - 2 * view.pad) / rect.h,
  );
  const cover = Math.max(view.w / shot.cssWidth, view.h / shot.cssHeight);
  const s = Math.max(cover, Math.min(fit * (key.zoom ?? 1), view.maxScale));
  const placed = placement(shot, { s, fx: rect.x + rect.w / 2, fy: rect.y + rect.h / 2 }, view);
  return {
    s,
    fx: (view.safe.x + view.safe.w / 2 - placed.tx) / s,
    fy: (view.safe.y + view.safe.h / 2 - placed.ty) / s,
  };
}

/** Two desktop states blended: the point moves straight, the scale changes evenly in ratio. */
export function mixDesktop(a, b, p) {
  return {
    s: Math.exp(lerp(Math.log(a.s), Math.log(b.s), p)),
    fx: lerp(a.fx, b.fx, p),
    fy: lerp(a.fy, b.fy, p),
  };
}

// --- The phone -------------------------------------------------------------------------------
//
// The phone is one object the camera slides up or down and may scale about its top centre (a
// push in). `phone` gives the geometry: the device's resting top and its height, `floor`, the
// lowest its bottom may rise to, where in the device the screen's picture starts (`screenTop`),
// the CSS-to-video scale `k`, and `viewTop` and `viewBottom`, the heights in the video between
// which a region should sit. A state is `{ top, z }`: the device's top and its scale.

/**
 * The phone's state for a key: at rest, or raised just enough that the key's region sits above
 * `viewBottom`, but never so far that its top goes above `viewTop`. Like scrolling, it moves no
 * more than it needs to. `zoom` scales the phone.
 */
export function phoneState(shot, key, phone, onMissing) {
  const z = key.zoom ?? 1;
  if (key.region === undefined) return { top: phone.restTop, z };
  const rect = keyRect(shot, key, onMissing);
  const top = phone.screenTop + rect.y * phone.k;
  const bottom = phone.screenTop + (rect.y + rect.h) * phone.k;
  const raised = Math.max(
    Math.min(phone.restTop, phone.viewBottom - z * bottom),
    phone.viewTop - z * top,
  );
  return { top: clamp(raised, phone.floor - z * phone.height, phone.restTop), z };
}

/** Two phone states blended: the top moves straight, the scale evenly in ratio. */
export function mixPhone(a, b, p) {
  return { top: lerp(a.top, b.top, p), z: Math.exp(lerp(Math.log(a.z), Math.log(b.z), p)) };
}

// --- Frames ----------------------------------------------------------------------------------

/**
 * Which of a shot's frames shows at `localT`: the frames share the `play` window by their hold
 * weights, the first showing before it and the last after. Also gives `settledAt`, the local time
 * the last frame comes in, which ends the dictation's level meter.
 */
export function frameAt(shot, play, localT) {
  const frames = shot.frames;
  const [from, to] = play;
  const weights = frames.map((f) => Math.max(0, Number.isFinite(f.hold) ? f.hold : 1));
  const total = weights.reduce((sum, w) => sum + w, 0);
  const lastWeight = weights[weights.length - 1] ?? 0;
  const settledAt = total > 0 ? from + ((to - from) * (total - lastWeight)) / total : from;
  if (frames.length <= 1 || total <= 0 || localT <= from) return { index: 0, settledAt };
  if (localT >= to) return { index: frames.length - 1, settledAt };
  const x = ((localT - from) / (to - from)) * total;
  let sum = 0;
  for (let i = 0; i < frames.length; i += 1) {
    sum += weights[i];
    if (x < sum) return { index: i, settledAt };
  }
  return { index: frames.length - 1, settledAt };
}

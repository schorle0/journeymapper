// The pointer in the LinkedIn video (version 3): where the capture's real hovers, clicks and taps
// happened, turned into a pointer that moves like a person's. On the desktop a classic arrow glides
// on a gentle arc to each target, eased in and out, rests there a moment, and clicks with a slight
// press and a soft ripple. On the phone there's no arrow: a soft circle shows each tap, presses and
// fades. Pure functions of the shot, the scene's frame times and the time, and the drawing.

import { EASE, clamp, lerp, progress } from './motion.js';

/**
 * Timing in seconds: travel from 0.35 to 0.8 s by distance (`perPx` per CSS pixel), a pause over
 * the target before a click, the press and its release, the ripple, a tap circle's arrival and
 * fade, and how long the pointer rests after a hover before it may move on.
 */
export const POINTER = {
  travelMin: 0.35,
  travelMax: 0.8,
  perPx: 0.45 / 800,
  pause: 0.2,
  press: 0.08,
  release: 0.14,
  ripple: 0.5,
  rest: 0.15,
  tapIn: 0.18,
  tapOut: 0.33,
  bend: 0.12,
};

/**
 * A scene's pointer, from the frames that record what brought them (`pointer: { x, y, action }`
 * in the shot's CSS pixels) and the scene's frame times. A hover lands as its frame comes; a click
 * or tap happens as its frame comes, after a pause over the target. Each move leaves as late as
 * its distance allows, but not before the last act has finished. `from` is where the pointer
 * starts; by default a little below and right of its first target.
 */
export function pointerSchedule(shot, times, from) {
  const events = [];
  for (const [i, frame] of shot.frames.entries()) {
    const p = frame.pointer;
    if (p === undefined || i >= times.length) continue;
    const at = times[i];
    const arrive = p.action === 'move' ? at : at - POINTER.pause;
    events.push({ x: p.x, y: p.y, action: p.action, at, arrive });
  }
  const first = events[0];
  const start =
    from === undefined
      ? first === undefined
        ? null
        : { x: first.x + 160, y: first.y + 120 }
      : from;
  let place = start;
  let free = -Infinity;
  for (const event of events) {
    const distance = Math.hypot(event.x - place.x, event.y - place.y);
    let travel = clamp(
      POINTER.travelMin + distance * POINTER.perPx,
      POINTER.travelMin,
      POINTER.travelMax,
    );
    let leave = event.arrive - travel;
    if (leave < free) {
      leave = free;
      travel = Math.max(0.2, event.arrive - leave);
    }
    Object.assign(event, { fromX: place.x, fromY: place.y, leave, travel });
    place = event;
    free = event.action === 'move' ? event.at + POINTER.rest : event.at + POINTER.release;
  }
  return { start, events };
}

/** A point on the gentle arc from (x0, y0) to (x1, y1) at eased progress u: bowed upward. */
function arc(x0, y0, x1, y1, u) {
  const dx = x1 - x0;
  const dy = y1 - y0;
  const length = Math.hypot(dx, dy);
  let nx = length === 0 ? 0 : -dy / length;
  let ny = length === 0 ? 0 : dx / length;
  if (ny > 0) {
    nx = -nx;
    ny = -ny;
  }
  const cx = (x0 + x1) / 2 + nx * length * POINTER.bend;
  const cy = (y0 + y1) / 2 + ny * length * POINTER.bend;
  const a = (1 - u) * (1 - u);
  const b = 2 * (1 - u) * u;
  const c = u * u;
  return { x: a * x0 + b * cx + c * x1, y: a * y0 + b * cy + c * y1 };
}

/**
 * The desktop pointer at `t` (scene seconds): where it is, how pressed (1 at rest, a little less
 * mid-click), and the ripples still spreading, each `{ x, y, p }` with p from 0 to 1.
 */
export function pointerAt(schedule, t) {
  let place = schedule.start;
  for (const event of schedule.events) {
    if (t < event.leave) break;
    if (t < event.arrive) {
      const u = EASE.inOut(progress(t, event.leave, event.arrive - event.leave));
      place = arc(event.fromX, event.fromY, event.x, event.y, u);
      break;
    }
    place = { x: event.x, y: event.y };
  }
  let press = 1;
  const ripples = [];
  for (const event of schedule.events) {
    if (event.action !== 'click') continue;
    const since = t - event.at;
    if (since >= 0 && since < POINTER.press + POINTER.release) {
      const down = EASE.out(progress(since, 0, POINTER.press));
      const up = EASE.inOut(progress(since, POINTER.press, POINTER.release));
      press = Math.min(press, 1 - 0.12 * down * (1 - up));
    }
    if (since >= 0 && since < POINTER.ripple) {
      ripples.push({ x: event.x, y: event.y, p: since / POINTER.ripple });
    }
  }
  return place === null ? null : { ...place, press, ripples };
}

/**
 * The phone's tap circles at `t`: each `{ x, y, alpha, scale }` in the screen's CSS pixels. A
 * circle arrives just before its tap, presses as the tap lands, then grows a little and fades.
 */
export function tapsAt(schedule, t) {
  const circles = [];
  for (const event of schedule.events) {
    if (event.action !== 'tap') continue;
    const since = t - event.at;
    if (since < -POINTER.tapIn || since > POINTER.release + POINTER.tapOut) continue;
    const arrive = EASE.out(progress(since, -POINTER.tapIn, POINTER.tapIn));
    const down = EASE.out(progress(since, 0, POINTER.press));
    const up = EASE.inOut(progress(since, POINTER.press, POINTER.release));
    const fade = EASE.in(progress(since, POINTER.release, POINTER.tapOut));
    circles.push({
      x: event.x,
      y: event.y,
      alpha: arrive * (1 - fade),
      scale: lerp(0.85, 1, arrive) * (1 - 0.12 * down * (1 - up)) * (1 + 0.15 * fade),
    });
  }
  return circles;
}

// --- Drawing ---------------------------------------------------------------------------------

/** The arrow's outline, tip at (0, 0), 19 units tall: a classic pointer, no OS's own asset. */
const ARROW = [
  [0, 0],
  [0, 16.2],
  [4, 12.6],
  [6.9, 19],
  [9.6, 17.9],
  [6.8, 11.6],
  [11.8, 11.6],
];

/** The desktop pointer: a near-black arrow with a white outline and a soft shadow, `size` tall. */
export function drawArrow(ctx, x, y, size, press, alpha) {
  const k = (size / 19) * press;
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.translate(x, y);
  ctx.scale(k, k);
  ctx.beginPath();
  ARROW.forEach(([px, py], i) => (i === 0 ? ctx.moveTo(px, py) : ctx.lineTo(px, py)));
  ctx.closePath();
  ctx.shadowColor = 'rgba(10, 10, 10, 0.28)';
  ctx.shadowBlur = 3 / k;
  ctx.shadowOffsetY = 1 / k;
  ctx.lineJoin = 'round';
  ctx.lineWidth = 1.7 / k;
  ctx.strokeStyle = '#ffffff';
  ctx.stroke();
  ctx.shadowColor = 'transparent';
  ctx.fillStyle = '#0a0a0a';
  ctx.fill();
  ctx.restore();
}

/** A click's ripple: a soft ring spreading from the tip and fading, `radius` at its widest. */
export function drawRipple(ctx, x, y, p, radius, alpha) {
  const r = lerp(radius * 0.2, radius, EASE.out(p));
  ctx.save();
  ctx.globalAlpha = alpha * 0.4 * (1 - EASE.in(p));
  ctx.strokeStyle = '#0a0a0a';
  ctx.lineWidth = Math.max(1.5, radius * 0.08);
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();
}

/** A tap on the phone: a light, soft circle with a faint shadow, `radius` across its middle. */
export function drawTap(ctx, x, y, radius, alpha, scale) {
  if (alpha <= 0) return;
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.shadowColor = 'rgba(10, 10, 10, 0.22)';
  ctx.shadowBlur = radius * 0.5;
  ctx.shadowOffsetY = radius * 0.08;
  ctx.fillStyle = 'rgba(250, 250, 250, 0.72)';
  ctx.beginPath();
  ctx.arc(x, y, radius * scale, 0, Math.PI * 2);
  ctx.fill();
  ctx.shadowColor = 'transparent';
  ctx.strokeStyle = 'rgba(10, 10, 10, 0.16)';
  ctx.lineWidth = Math.max(1, radius * 0.06);
  ctx.stroke();
  ctx.restore();
}

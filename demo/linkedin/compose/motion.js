// The design system's motion tokens (docs/design-system/tokens/motion.yaml and DESIGN-SYSTEM.md
// section 5) as plain functions of time, so that a frame of the video depends on its time alone:
// no clock, no requestAnimationFrame, no CSS animation running by itself.

/** Durations in seconds, by token name. */
export const DUR = {
  instant: 0.1,
  fast: 0.15,
  normal: 0.3,
  slow: 0.5,
  slower: 0.7,
  slowest: 1,
};

/** The slideIn presets: 400 ms over 24 px (DESIGN-SYSTEM 5, "Note on 400ms"). */
export const SLIDE = { duration: 0.4, distance: 24 };

/** The fadeOut preset: 200 ms, eased in. */
export const FADE_OUT = 0.2;

/** The sequential stagger, for lists. */
export const STAGGER = 0.08;

/**
 * A CSS cubic-bezier timing function as a plain function from progress (0 to 1) to eased
 * progress. It solves x(u) = p for the curve's parameter u by Newton's method, falling back to
 * bisection where the slope is flat, then returns y(u).
 */
export function cubicBezier(x1, y1, x2, y2) {
  const cx = 3 * x1;
  const bx = 3 * (x2 - x1) - cx;
  const ax = 1 - cx - bx;
  const cy = 3 * y1;
  const by = 3 * (y2 - y1) - cy;
  const ay = 1 - cy - by;
  const sampleX = (u) => ((ax * u + bx) * u + cx) * u;
  const sampleY = (u) => ((ay * u + by) * u + cy) * u;
  const slopeX = (u) => (3 * ax * u + 2 * bx) * u + cx;

  function solve(p) {
    let u = p;
    for (let i = 0; i < 8; i += 1) {
      const error = sampleX(u) - p;
      if (Math.abs(error) < 1e-7) return u;
      const slope = slopeX(u);
      if (Math.abs(slope) < 1e-6) break;
      u -= error / slope;
    }
    let lo = 0;
    let hi = 1;
    u = p;
    for (let i = 0; i < 40; i += 1) {
      const x = sampleX(u);
      if (Math.abs(x - p) < 1e-7) return u;
      if (x < p) lo = u;
      else hi = u;
      u = (lo + hi) / 2;
    }
    return u;
  }

  return (p) => {
    if (p <= 0) return 0;
    if (p >= 1) return 1;
    return sampleY(solve(p));
  };
}

/** The easings, from the tokens' CSS values. */
export const EASE = {
  /** `default` and `out` (power2.out): entrances and general UI. */
  out: cubicBezier(0.25, 0.46, 0.45, 0.94),
  /** `in` (power2.in): exits. */
  in: cubicBezier(0.55, 0.06, 0.68, 0.19),
  /** `in_out` (power2.inOut): layout shifts, which is what a camera move is. */
  inOut: cubicBezier(0.45, 0.05, 0.55, 0.95),
};

export function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

export function lerp(a, b, p) {
  return a + (b - a) * p;
}

/** Linear progress through [start, start + duration], clamped to 0 to 1. */
export function progress(t, start, duration) {
  if (duration <= 0) return t >= start ? 1 : 0;
  return clamp((t - start) / duration, 0, 1);
}

/**
 * An element that rises into place (slideInUp) from `start`: its opacity and its offset in
 * pixels at time `t`.
 */
export function riseIn(t, start, duration = SLIDE.duration, distance = SLIDE.distance) {
  const p = EASE.out(progress(t, start, duration));
  return { opacity: p, y: (1 - p) * distance };
}

/** The opacity of an element that fades out (fadeOut) over `duration` ending at `end`. */
export function fadeOutBy(t, end, duration = FADE_OUT) {
  return 1 - EASE.in(progress(t, end - duration, duration));
}

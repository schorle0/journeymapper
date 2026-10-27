// Which of a shot's frames show at a moment of its scene, and how (version 3): when each frame
// comes in, the quick dissolve as the app responds to a click, tap or hover, and the eased scroll
// of a page taken whole. Pure functions of the shot, the scene and the time.

import { EASE, clamp, lerp, progress } from './motion.js';

/**
 * The app's response: a click or tap shows its ripple for `delay` seconds, then the next screen
 * dissolves in over `dissolve`; a hover's change dissolves in over `hover` as the pointer lands.
 */
export const RESPONSE = { delay: 0.1, dissolve: 0.16, hover: 0.12 };

/** How long a scroll of `dy` CSS pixels takes: longer for longer scrolls, within limits. */
export function scrollDuration(dy) {
  return clamp(0.5 + Math.abs(dy) / 2400, 0.55, 1.1);
}

/**
 * When each of a scene's frames comes, in seconds from the scene's start: frame 0 from the start,
 * the others at the scene's `at` times, or else sharing its `play` window by their hold weights
 * (version 2's way, which the dictation keeps). A `still` scene shows one frame throughout.
 */
export function frameTimes(shot, scene) {
  const count = shot.frames.length;
  if (scene.still !== undefined) return [0];
  if (Array.isArray(scene.at) && scene.at.length === count - 1) return [0, ...scene.at];
  const [from, to] = scene.play ?? [0, scene.end - scene.start];
  const weights = shot.frames.map((f) => Math.max(0, Number.isFinite(f.hold) ? f.hold : 1));
  const total = weights.reduce((sum, w) => sum + w, 0);
  const times = [0];
  let sum = 0;
  for (let i = 1; i < count; i += 1) {
    sum += weights[i - 1];
    times.push(total > 0 ? from + ((to - from) * sum) / total : from);
  }
  return times;
}

/**
 * How frame `i` replaces the one before: 'hover' or 'press' when the pointer brought it, 'scroll'
 * when the same page, taken whole, only scrolled, and otherwise a 'cut' (the dictation's bursts).
 */
export function changeOf(previous, frame) {
  const action = frame.pointer?.action;
  if (action === 'move') return 'hover';
  if (action === 'click' || action === 'tap') return 'press';
  if (
    previous.scroll !== undefined &&
    frame.scroll !== undefined &&
    previous.scroll.y !== frame.scroll.y
  ) {
    return 'scroll';
  }
  return 'cut';
}

/**
 * What shows at `local` seconds into the scene: one or two layers, each a frame index, its opacity
 * and its scroll position in CSS pixels (null for a frame the size of the screen). A press shows
 * the old screen through its ripple, then dissolves; a hover dissolves as the pointer lands; a
 * scroll eases the old page to the new position, then dissolves to the new frame in place.
 */
export function frameLayers(shot, scene, times, local) {
  const frames = shot.frames;
  const scrollOf = (frame) => frame.scroll?.y ?? null;
  if (scene.still !== undefined) {
    const index = clamp(scene.still, 0, frames.length - 1);
    return [{ index, alpha: 1, scroll: scrollOf(frames[index]) }];
  }
  let i = 0;
  while (i + 1 < frames.length && local >= times[i + 1]) i += 1;
  const frame = frames[i];
  if (i === 0) return [{ index: 0, alpha: 1, scroll: scrollOf(frame) }];
  const previous = frames[i - 1];
  const since = local - times[i];
  const change = changeOf(previous, frame);
  const settle = (start, length, scroll) => {
    const p = EASE.inOut(progress(since, start, length));
    if (p >= 1) return [{ index: i, alpha: 1, scroll: scrollOf(frame) }];
    if (p <= 0) return [{ index: i - 1, alpha: 1, scroll: scroll ?? scrollOf(previous) }];
    return [
      { index: i - 1, alpha: 1, scroll: scroll ?? scrollOf(previous) },
      { index: i, alpha: p, scroll: scrollOf(frame) },
    ];
  };
  if (change === 'cut') return [{ index: i, alpha: 1, scroll: scrollOf(frame) }];
  if (change === 'hover') return settle(0, RESPONSE.hover);
  if (change === 'press') return settle(RESPONSE.delay, RESPONSE.dissolve);
  const length = scrollDuration(frame.scroll.y - previous.scroll.y);
  if (since < length) {
    const y = lerp(previous.scroll.y, frame.scroll.y, EASE.inOut(since / length));
    return [{ index: i - 1, alpha: 1, scroll: y }];
  }
  return settle(length, RESPONSE.hover, frame.scroll.y);
}

import { useEffectEvent, useLayoutEffect, useSyncExternalStore } from 'react';
import type { RefObject } from 'react';

// The cross-fade between zoom levels (docs/APP-CONTRACT.md 7.6): the old level fades out while
// the new one fades in, over `--jm-fade`, and then the canvas ends the transition. With
// `prefers-reduced-motion: reduce` it ends at once and nothing animates.

/** The fade's length when `--jm-fade` can't be read (jsdom loads no CSS): the token's value. */
export const DEFAULT_FADE_MS = 160;

const REDUCED_MOTION = '(prefers-reduced-motion: reduce)';

/** The page's `matchMedia`, or `undefined` where there is none (jsdom, old embedders). */
function mediaQuery(): MediaQueryList | undefined {
  const { matchMedia } = window as Partial<Window>;
  return matchMedia === undefined ? undefined : window.matchMedia(REDUCED_MOTION);
}

function subscribe(onChange: () => void): () => void {
  const query = mediaQuery();
  query?.addEventListener('change', onChange);
  return () => {
    query?.removeEventListener('change', onChange);
  };
}

function prefersReducedMotion(): boolean {
  return mediaQuery()?.matches ?? false;
}

/** Whether the person asks for reduced motion, kept up to date as the setting changes. */
export function usePrefersReducedMotion(): boolean {
  return useSyncExternalStore(subscribe, prefersReducedMotion, () => false);
}

/** The fade's length in milliseconds, from the `--jm-fade` token on or above an element. */
export function fadeDuration(element: Element | null): number {
  if (element === null) {
    return DEFAULT_FADE_MS;
  }
  const raw = getComputedStyle(element).getPropertyValue('--jm-fade').trim();
  const match = /^(\d+(?:\.\d+)?)(ms|s)$/.exec(raw);
  if (match === null) {
    return DEFAULT_FADE_MS;
  }
  const value = Number(match[1]);
  return match[2] === 's' ? value * 1000 : value;
}

/**
 * Ends each transition once its fade has run: after `--jm-fade`, or at once with reduced
 * motion. A newer transition replaces the timer of the one before; ending a stale id is a no-op
 * in the view model anyway.
 */
export function useLevelFade(
  transitionId: number | null,
  reducedMotion: boolean,
  onEnd: (id: number) => void,
  viewport: RefObject<HTMLElement | null>,
): void {
  const end = useEffectEvent(onEnd);
  // A layout effect, so with reduced motion the old layer is gone before anything is painted.
  useLayoutEffect(() => {
    if (transitionId === null) {
      return undefined;
    }
    if (reducedMotion) {
      end(transitionId);
      return undefined;
    }
    const timer = window.setTimeout(() => {
      end(transitionId);
    }, fadeDuration(viewport.current));
    return () => {
      window.clearTimeout(timer);
    };
  }, [transitionId, reducedMotion, viewport]);
}

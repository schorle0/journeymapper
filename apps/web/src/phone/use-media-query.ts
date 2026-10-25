import { useCallback, useSyncExternalStore } from 'react';

// Whether a media query matches, kept in step as the window changes (VISUAL-CONTRACT 7).

/**
 * From 768 px the journey view is the grid; below it, the phone's reading view (VISUAL-CONTRACT 7,
 * D44). The question is asked this way round so that where the answer is unknown, or every query
 * is said to match, the grid stays.
 */
export const GRID_QUERY = '(min-width: 768px)';

/** The query's list, or `null` where the browser can't answer media queries. */
function mediaList(query: string): MediaQueryList | null {
  return typeof window === 'undefined' || typeof window.matchMedia !== 'function'
    ? null
    : window.matchMedia(query);
}

/**
 * Whether `query` matches now; the component draws again whenever that changes. Without
 * `matchMedia` (jsdom, an old browser) it is `fallback`.
 */
export function useMediaQuery(query: string, fallback = false): boolean {
  const subscribe = useCallback(
    (onChange: () => void) => {
      const list = mediaList(query);
      if (list === null) {
        return () => undefined;
      }
      list.addEventListener('change', onChange);
      return () => {
        list.removeEventListener('change', onChange);
      };
    },
    [query],
  );
  const matches = () => mediaList(query)?.matches ?? fallback;
  return useSyncExternalStore(subscribe, matches, () => fallback);
}

/** Whether the window is a phone's: narrower than 768 px. Unknown means the grid. */
export function usePhone(): boolean {
  return !useMediaQuery(GRID_QUERY, true);
}

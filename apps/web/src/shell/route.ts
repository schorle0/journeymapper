import { isId } from '@journeymapper/model';
import type { Id } from '@journeymapper/model';
import { useCallback, useEffect, useState } from 'react';

// The app's three pages (BRANCH-CONTRACT 6.7, B52, DECISION-CONTRACT 6.9, B65): the working grid
// at `/`, My step at `/my-step` and the board at `/board`, told apart by the path alone, with no
// router. The server serves the app for any path outside `/api/`, so a link or a reload lands on
// the right page either way.

/** The working grid's path. */
export const GRID_PATH = '/';

/** My step's path. */
export const MY_STEP_PATH = '/my-step';

/** The board's path. */
export const BOARD_PATH = '/board';

/** The app's pages. */
export type Page = 'grid' | 'my-step' | 'board';

/**
 * Which page a path shows: My step for `/my-step` and the board for `/board` (each with or
 * without a trailing slash), else the grid.
 */
export function pageOf(pathname: string): Page {
  const path = pathname.replace(/\/+$/, '');
  if (path === MY_STEP_PATH) {
    return 'my-step';
  }
  return path === BOARD_PATH ? 'board' : 'grid';
}

/** The board of a journey, `/board?journey=<id>`; just `/board` without one or for a bad id. */
export function boardHref(journeyId: Id | null): string {
  return journeyId !== null && isId(journeyId) ? `${BOARD_PATH}?journey=${journeyId}` : BOARD_PATH;
}

/**
 * The journey a board URL's query string names with `journey=<id>`: `null` without the key or
 * for a value that isn't a ULID. The first value of a repeated key counts.
 */
export function boardJourneyId(search: string): Id | null {
  const value = new URLSearchParams(search).get('journey');
  return value !== null && isId(value) ? value : null;
}

/** Goes to another page of the app without loading it again. */
export type Navigate = (to: string) => void;

/**
 * The page's path, kept in step with Back and Forward, and a way to go to another page: a new
 * history entry and a new path, with the store and the live connection kept as they are.
 */
export function usePath(): { pathname: string; navigate: Navigate } {
  const [pathname, setPathname] = useState(() => window.location.pathname);

  useEffect(() => {
    const listener = () => {
      setPathname(window.location.pathname);
    };
    window.addEventListener('popstate', listener);
    return () => {
      window.removeEventListener('popstate', listener);
    };
  }, []);

  const navigate = useCallback<Navigate>((to) => {
    const url = new URL(to, window.location.href);
    window.history.pushState(null, '', `${url.pathname}${url.search}${url.hash}`);
    setPathname(url.pathname);
  }, []);

  return { pathname, navigate };
}

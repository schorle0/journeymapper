import { useCallback, useEffect, useState } from 'react';

// The app's two pages (BRANCH-CONTRACT 6.7, B52): the working grid at `/` and My step at
// `/my-step`, told apart by the path alone, with no router. The server serves the app for any
// path outside `/api/`, so a link or a reload lands on the right page either way.

/** The working grid's path. */
export const GRID_PATH = '/';

/** My step's path. */
export const MY_STEP_PATH = '/my-step';

/** Which page a path shows: My step for `/my-step` (with or without a trailing slash), else the grid. */
export function pageOf(pathname: string): 'grid' | 'my-step' {
  return pathname.replace(/\/+$/, '') === MY_STEP_PATH ? 'my-step' : 'grid';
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

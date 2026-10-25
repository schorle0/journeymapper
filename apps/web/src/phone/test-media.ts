// A window whose width a test sets, for the phone view's tests (VISUAL-CONTRACT 7): `matchMedia`
// answers `min-width` and `max-width` queries from it, and tells each list's listeners when a new
// width changes its answer, as a browser does. Reduced motion is always asked for, so no level
// change leaves a fade running after a test. It holds no test framework code, so the app's own
// type-check compiles it.

export interface FakeWidth {
  /** Stands in for `window.matchMedia`. */
  matchMedia: (query: string) => MediaQueryList;
  /** Makes the window this wide, and tells the lists whose answer changed. */
  setWidth: (width: number) => void;
}

/** Whether a query matches at a width: `min-width`, `max-width` and reduced motion are known. */
export function queryMatches(query: string, width: number): boolean {
  const min = /\(min-width:\s*([\d.]+)px\)/.exec(query);
  if (min !== null) {
    return width >= Number(min[1]);
  }
  const max = /\(max-width:\s*([\d.]+)px\)/.exec(query);
  if (max !== null) {
    return width <= Number(max[1]);
  }
  return query.includes('prefers-reduced-motion: reduce');
}

/** A window `initial` pixels wide. */
export function fakeWidth(initial: number): FakeWidth {
  let width = initial;
  const lists = new Map<string, { list: MediaQueryList; listeners: Set<() => void> }>();

  const matchMedia = (query: string): MediaQueryList => {
    const known = lists.get(query);
    if (known !== undefined) {
      return known.list;
    }
    const listeners = new Set<() => void>();
    const list = {
      media: query,
      get matches() {
        return queryMatches(query, width);
      },
      onchange: null,
      addEventListener: (_type: string, listener: () => void) => {
        listeners.add(listener);
      },
      removeEventListener: (_type: string, listener: () => void) => {
        listeners.delete(listener);
      },
      addListener: (listener: () => void) => {
        listeners.add(listener);
      },
      removeListener: (listener: () => void) => {
        listeners.delete(listener);
      },
      dispatchEvent: () => true,
    } as unknown as MediaQueryList;
    lists.set(query, { list, listeners });
    return list;
  };

  const setWidth = (next: number) => {
    const before = new Map([...lists].map(([query]) => [query, queryMatches(query, width)]));
    width = next;
    for (const [query, { listeners }] of lists) {
      if (before.get(query) !== queryMatches(query, width)) {
        for (const listener of [...listeners]) {
          listener();
        }
      }
    }
  };

  return { matchMedia, setWidth };
}

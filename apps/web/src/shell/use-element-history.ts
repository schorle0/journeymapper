import type { Id, LogEntry } from '@journeymapper/model';
import { useEffect, useRef, useState } from 'react';

import { fetchHistory } from '../api/client';
import type { ExpandedCardHistory } from '../details';

// An element's change history for the side panel and the level 3 card (docs/APP-CONTRACT.md
// 9.5 and 9.6). It loads when the element changes and again, a moment later, whenever the
// workspace moves on, so an edit shows up in the history without a fetch per keystroke.

/** How long a run of changes to the workspace waits before the history is fetched again. */
export const HISTORY_REFRESH_MS = 150;

/** No element: nothing to show and nothing loading. */
export const NO_HISTORY: ExpandedCardHistory = Object.freeze({
  entries: null,
  loading: false,
  error: null,
});

/** An element whose history hasn't arrived yet. */
const LOADING_HISTORY: ExpandedCardHistory = Object.freeze({
  entries: null,
  loading: true,
  error: null,
});

interface Loaded {
  /** The journey and element the history belongs to. */
  key: string;
  history: ExpandedCardHistory;
}

/**
 * The history of an element in a journey, fetched with `fetchHistory`. With no element it is
 * `NO_HISTORY`. A new element shows as loading until its history arrives; a later refresh keeps
 * the entries on screen while it runs, and a failed one keeps them beside its message. `seq` is
 * the workspace's seq: each new one fetches again after `HISTORY_REFRESH_MS`.
 */
export function useElementHistory(
  journeyId: Id | null,
  elementId: Id | null,
  seq: number,
): ExpandedCardHistory {
  const key = journeyId === null || elementId === null ? null : `${journeyId}/${elementId}`;
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  /** The key whose history has arrived at least once; a refresh of it waits a moment. */
  const arrived = useRef<string | null>(null);

  useEffect(() => {
    if (key === null || journeyId === null || elementId === null) {
      return undefined;
    }
    // A response for an element, or a seq, that has moved on is dropped.
    let current = true;
    const load = () => {
      void fetchHistory(journeyId, elementId).then((result) => {
        if (!current) {
          return;
        }
        arrived.current = key;
        setLoaded((before) => {
          const kept: readonly LogEntry[] | null =
            before?.key === key ? before.history.entries : null;
          return {
            key,
            history: result.ok
              ? { entries: result.value, loading: false, error: null }
              : { entries: kept, loading: false, error: result.error.message },
          };
        });
      });
    };
    if (arrived.current !== key) {
      load();
      return () => {
        current = false;
      };
    }
    const timer = window.setTimeout(load, HISTORY_REFRESH_MS);
    return () => {
      current = false;
      window.clearTimeout(timer);
    };
  }, [key, journeyId, elementId, seq]);

  if (key === null) {
    return NO_HISTORY;
  }
  return loaded?.key === key ? loaded.history : LOADING_HISTORY;
}

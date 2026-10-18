import { useCallback, useSyncExternalStore } from 'react';

import type { WorkspaceStore, WorkspaceView } from './workspace';

/**
 * The store's current view, re-rendering the component when it changes. The view is the same
 * object until something changes, which `useSyncExternalStore` needs to avoid looping.
 */
export function useWorkspace(store: WorkspaceStore): WorkspaceView {
  // Stable functions for this store: a new `subscribe` every render would resubscribe every render.
  const subscribe = useCallback((listener: () => void) => store.subscribe(listener), [store]);
  const getSnapshot = useCallback(() => store.get(), [store]);
  return useSyncExternalStore(subscribe, getSnapshot);
}

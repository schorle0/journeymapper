import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';

import { Shell } from './shell/Shell';
import { APP_NAME, LOADING_TEXT, NO_SERVICES_TEXT, UNREACHABLE_TEXT } from './shell/words';
import { useWorkspace } from './state/use-workspace';
import { createWorkspaceStore } from './state/workspace';
import type { WorkspaceStore } from './state/workspace';
import './App.css';

export interface AppProps {
  /** The workspace store; by default one of the app's own, on the local server. */
  store?: WorkspaceStore;
}

/** A message in place of the app, under its name: loading, unreachable, or nothing to show. */
function Screen({ role, children }: { role?: 'status' | 'alert'; children: ReactNode }) {
  return (
    <main className="jm-screen">
      <h1 className="jm-screen__name">{APP_NAME}</h1>
      <p className="jm-screen__message" role={role}>
        {children}
      </p>
    </main>
  );
}

/** Words with a command in them, the command set as code. */
function WithCommand({ words }: { words: { before: string; command: string; after: string } }) {
  return (
    <>
      {words.before}
      <code className="jm-screen__command">{words.command}</code>
      {words.after}
    </>
  );
}

/**
 * The app (docs/APP-CONTRACT.md 9.1): loads the workspace from the local server and keeps it
 * live while it is open. It says "Loading…" until the first load, says so when the server can't
 * be reached or holds no service yet, and otherwise shows the working grid.
 */
export function App({ store: given }: AppProps) {
  // Made once and used only when no store is given; making a store fetches nothing.
  const [ownStore] = useState(() => createWorkspaceStore());
  const store = given ?? ownStore;

  useEffect(() => {
    store.start();
    return () => {
      store.stop();
    };
  }, [store]);

  const workspace = useWorkspace(store);

  // A server started after a failed first load opens the live stream, but its hello may carry
  // the same seq the store has (0), which wouldn't refetch; so fetch again once it's open.
  const retry = workspace.status === 'error' && workspace.live === 'open';
  useEffect(() => {
    if (retry) {
      void store.refresh();
    }
  }, [store, retry]);

  if (workspace.status === 'loading') {
    return <Screen role="status">{LOADING_TEXT}</Screen>;
  }
  if (workspace.status === 'error' || workspace.state === null) {
    return (
      <Screen role="alert">
        <WithCommand words={UNREACHABLE_TEXT} />
      </Screen>
    );
  }
  if (Object.keys(workspace.state.services).length === 0) {
    return (
      <Screen>
        <WithCommand words={NO_SERVICES_TEXT} />
      </Screen>
    );
  }
  return <Shell store={store} workspace={workspace} state={workspace.state} />;
}

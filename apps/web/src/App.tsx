import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';

import { MyStep } from './mystep';
import { pageOf, usePath } from './shell/route';
import type { Navigate } from './shell/route';
import { Shell } from './shell/Shell';
import { APP_NAME, LOADING_TEXT, NO_SERVICES_TEXT, UNREACHABLE_TEXT } from './shell/words';
import { useWorkspace } from './state/use-workspace';
import { createWorkspaceStore } from './state/workspace';
import type { WorkspaceStore } from './state/workspace';
import './App.css';

export interface AppProps {
  /** The workspace store; by default one of the app's own, on the local server. */
  store?: WorkspaceStore;
  /** My step's clock; the system's by default. Tests fix it. */
  now?: () => string;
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
 * The working grid at `/` (docs/APP-CONTRACT.md 9.1): "Loading…" until the first load, a message
 * when the server can't be reached or holds no service yet, and otherwise the shell.
 */
function Grid({ store, onNavigate }: { store: WorkspaceStore; onNavigate: Navigate }) {
  const workspace = useWorkspace(store);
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
  return (
    <Shell store={store} workspace={workspace} state={workspace.state} onNavigate={onNavigate} />
  );
}

/**
 * The app (docs/APP-CONTRACT.md 9.1, BRANCH-CONTRACT 6.7): loads the workspace from the local
 * server and keeps it live while it is open, and shows one of its two pages by the path alone:
 * the working grid at `/`, and My step at `/my-step`, which says for itself when it is loading or
 * can't reach the server. Each page's top bar links to the other; the grid's goes there in place,
 * keeping the store and its live connection, and Back comes home the same way.
 */
export function App({ store: given, now }: AppProps) {
  // Made once and used only when no store is given; making a store fetches nothing.
  const [ownStore] = useState(() => createWorkspaceStore());
  const store = given ?? ownStore;
  const { pathname, navigate } = usePath();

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

  if (pageOf(pathname) === 'my-step') {
    return <MyStep store={store} now={now} />;
  }
  return <Grid store={store} onNavigate={navigate} />;
}

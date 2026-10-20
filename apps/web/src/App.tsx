import type { Id, WorkspaceState } from '@journeymapper/model';
import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';

import { BoardPage } from './board';
import { MyStep } from './mystep';
import { boardHref, boardJourneyId, pageOf, usePath } from './shell/route';
import type { Navigate } from './shell/route';
import { Shell } from './shell/Shell';
import { useNow } from './shell/use-now';
import { APP_NAME, LOADING_TEXT, NO_SERVICES_TEXT, UNREACHABLE_TEXT } from './shell/words';
import { useWorkspace } from './state/use-workspace';
import { createWorkspaceStore } from './state/workspace';
import type { WorkspaceStore, WorkspaceView } from './state/workspace';
import './App.css';

export interface AppProps {
  /** The workspace store; by default one of the app's own, on the local server. */
  store?: WorkspaceStore;
  /** The clock for My step, the grid and the board; the system's by default. Tests fix it. */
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
 * A page that needs the workspace (docs/APP-CONTRACT.md 9.1): "Loading…" until the first load, a
 * message when the server can't be reached or holds no service yet, and otherwise the page.
 */
function Loaded({
  store,
  children,
}: {
  store: WorkspaceStore;
  children: (workspace: WorkspaceView, state: WorkspaceState) => ReactNode;
}) {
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
  return children(workspace, workspace.state);
}

/**
 * The board at `/board?journey=<id>` (DECISION-CONTRACT 6.8, B65): the board page on the store's
 * workspace, visible branches and decision flow. The journey select puts the journey in the URL
 * in place, without a history entry, so Back and Forward only ever reach the board from another
 * page, which opens it afresh from its URL; links into the grid go there in place.
 */
function Board({
  store,
  onNavigate,
  now,
}: {
  store: WorkspaceStore;
  onNavigate: Navigate;
  now: string;
}) {
  const [journeyId, setJourneyId] = useState(() => boardJourneyId(window.location.search));

  const selectJourney = (id: Id) => {
    window.history.replaceState(window.history.state, '', boardHref(id));
    setJourneyId(id);
  };

  return (
    <Loaded store={store}>
      {(workspace, state) => (
        <BoardPage
          state={state}
          branches={workspace.branches.list}
          flow={workspace.flow}
          status={workspace.flow.status}
          journeyId={journeyId}
          now={now}
          onSelectJourney={selectJourney}
          onRemoveSummary={(id) =>
            store
              .clearNarrative(id)
              .then((result) =>
                result.ok ? { ok: true } : { ok: false, message: result.error.message },
              )
          }
          onNavigate={onNavigate}
        />
      )}
    </Loaded>
  );
}

/**
 * The app (docs/APP-CONTRACT.md 9.1, BRANCH-CONTRACT 6.7, DECISION-CONTRACT 6.9): loads the
 * workspace from the local server and keeps it live while it is open, and shows one of its three
 * pages by the path alone: the working grid at `/`, My step at `/my-step`, which says for itself
 * when it is loading or can't reach the server, and the board at `/board`. The grid's top bar
 * links to the other two and each links back; the links go there in place, keeping the store and
 * its live connection, and Back comes home the same way.
 */
export function App({ store: given, now }: AppProps) {
  // Made once and used only when no store is given; making a store fetches nothing.
  const [ownStore] = useState(() => createWorkspaceStore());
  const store = given ?? ownStore;
  const { pathname, navigate } = usePath();
  const systemNow = useNow();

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

  const page = pageOf(pathname);
  if (page === 'my-step') {
    return <MyStep store={store} now={now} />;
  }
  if (page === 'board') {
    return <Board store={store} onNavigate={navigate} now={now?.() ?? systemNow} />;
  }
  return (
    <Loaded store={store}>
      {(workspace, state) => (
        <Shell
          store={store}
          workspace={workspace}
          state={state}
          onNavigate={navigate}
          {...(now === undefined ? {} : { now })}
        />
      )}
    </Loaded>
  );
}

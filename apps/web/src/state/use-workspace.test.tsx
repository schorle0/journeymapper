import { emptyWorkspace } from '@journeymapper/model';
import type { Branch, Investigation, Suggestion } from '@journeymapper/model';
import { act, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import type {
  ApiResult,
  BranchesResponse,
  FlowResponse,
  StateResponse,
  SuggestionsResponse,
} from '../api/types';
import { useWorkspace } from './use-workspace';
import { createWorkspaceStore } from './workspace';
import type { ApiDeps, WorkspaceStore } from './workspace';

// The hook is checked through a small component that prints what the store says, with a real
// store on fake dependencies so a test can make the store change.

type LiveHandlers = Parameters<ApiDeps['subscribeLive']>[0];

function settle(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}

const PENDING: Suggestion = {
  id: '01SUGGESTION',
  journeyId: '01JOURNEY',
  target: { kind: 'draft' },
  commands: [],
  summary: [],
  source: { kind: 'assistant', client: 'claude-code' },
  status: 'pending',
  createdAt: '2026-10-17T12:00:00.000Z',
};

const SHARED: Branch = {
  id: '01BRANCH',
  journeyId: '01JOURNEY',
  baseVersionId: '01VERSION',
  author: { kind: 'person', userId: 'local' },
  authorRole: 'Community nurse',
  showName: false,
  account: { text: 'I visit at home and the plan is rarely there.' },
  commands: [],
  status: 'shared',
  createdAt: '2026-10-19T12:00:00.000Z',
};

const OPEN_INVESTIGATION: Investigation = {
  id: '01INVESTIGATION',
  journeyId: '01JOURNEY',
  gapId: '01GAP',
  hypothesis: 'The pharmacy call is skipped when the discharge is late in the day.',
  ownerRole: 'Community nurse',
  status: 'open',
  openedAt: '2026-10-19T12:00:00.000Z',
};

function makeStore(
  seq = 3,
  fetched: Promise<ApiResult<StateResponse>> | null = null,
  suggestions: SuggestionsResponse = { rev: 0, suggestions: [] },
  branches: BranchesResponse = { rev: 0, branches: [] },
  flow: FlowResponse = {
    rev: 0,
    proposals: [],
    decisions: [],
    investigations: [],
    narratives: [],
    gapLabels: [],
  },
) {
  let handlers: LiveHandlers | null = null;
  const store = createWorkspaceStore({
    fetchState: () =>
      fetched ?? Promise.resolve({ ok: true, value: { seq, state: emptyWorkspace() } }),
    // Without these the store would ask the real fetch for the lists.
    fetchSuggestions: () => Promise.resolve({ ok: true, value: suggestions }),
    fetchBranches: () => Promise.resolve({ ok: true, value: branches }),
    fetchFlow: () => Promise.resolve({ ok: true, value: flow }),
    subscribeLive: (given) => {
      handlers = given;
      given.onStatus('connecting');
      return () => undefined;
    },
  });
  function live(): LiveHandlers {
    if (handlers === null) {
      throw new Error('The store has not subscribed to the live connection.');
    }
    return handlers;
  }
  return { store, live };
}

function Status({ store, onRender }: { store: WorkspaceStore; onRender?: () => void }) {
  const view = useWorkspace(store);
  onRender?.();
  return (
    <p>
      {view.status} at {view.seq}, live {view.live}, {view.pending} pending
    </p>
  );
}

describe('useWorkspace', () => {
  it('renders the store’s current view', () => {
    const { store } = makeStore();

    render(<Status store={store} />);

    expect(screen.getByText('loading at 0, live connecting, 0 pending')).toBeInTheDocument();
  });

  it('updates the component when the store changes', async () => {
    const { store, live } = makeStore(3);
    render(<Status store={store} />);

    await act(async () => {
      store.start();
      await settle();
    });
    expect(screen.getByText('ready at 3, live connecting, 0 pending')).toBeInTheDocument();

    act(() => {
      live().onStatus('open');
    });
    expect(screen.getByText('ready at 3, live open, 0 pending')).toBeInTheDocument();
  });

  it('shows the pending suggestions, and updates when they arrive', async () => {
    const { store } = makeStore(3, null, { rev: 2, suggestions: [PENDING] });
    function Pending({ target }: { target: WorkspaceStore }) {
      const view = useWorkspace(target);
      const { status, rev, pending } = view.suggestions;
      return (
        <p>
          suggestions {status} at {rev}: {pending.map((suggestion) => suggestion.id).join(',')}
        </p>
      );
    }
    render(<Pending target={store} />);
    expect(screen.getByText('suggestions loading at 0:')).toBeInTheDocument();

    await act(async () => {
      store.start();
      await settle();
    });

    expect(screen.getByText('suggestions ready at 2: 01SUGGESTION')).toBeInTheDocument();
  });

  it('shows the branches, and updates when they arrive', async () => {
    const { store } = makeStore(3, null, undefined, { rev: 4, branches: [SHARED] });
    function Branches({ target }: { target: WorkspaceStore }) {
      const view = useWorkspace(target);
      const { status, rev, list } = view.branches;
      return (
        <p>
          branches {status} at {rev}: {list.map((branch) => branch.id).join(',')}
        </p>
      );
    }
    render(<Branches target={store} />);
    expect(screen.getByText('branches loading at 0:')).toBeInTheDocument();

    await act(async () => {
      store.start();
      await settle();
    });

    expect(screen.getByText('branches ready at 4: 01BRANCH')).toBeInTheDocument();
  });

  it('shows the decision flow, and updates when it arrives', async () => {
    const { store } = makeStore(3, null, undefined, undefined, {
      rev: 6,
      proposals: [],
      decisions: [],
      investigations: [OPEN_INVESTIGATION],
      narratives: [],
      gapLabels: [],
    });
    function Flow({ target }: { target: WorkspaceStore }) {
      const view = useWorkspace(target);
      const { status, rev, investigations } = view.flow;
      return (
        <p>
          flow {status} at {rev}: {investigations.map((item) => item.id).join(',')}
        </p>
      );
    }
    render(<Flow target={store} />);
    expect(screen.getByText('flow loading at 0:')).toBeInTheDocument();

    await act(async () => {
      store.start();
      await settle();
    });

    expect(screen.getByText('flow ready at 6: 01INVESTIGATION')).toBeInTheDocument();
  });

  it('shows a failed first fetch', async () => {
    const { store } = makeStore(
      0,
      Promise.resolve({
        ok: false,
        error: { status: 0, code: 'NETWORK', message: "Can't reach the local server." },
      }),
    );
    render(<Status store={store} />);

    await act(async () => {
      store.start();
      await settle();
    });

    expect(screen.getByText('error at 0, live connecting, 0 pending')).toBeInTheDocument();
  });

  it('renders again only when the view changes', async () => {
    const { store, live } = makeStore(3);
    const onRender = vi.fn();
    render(<Status store={store} onRender={onRender} />);
    await act(async () => {
      store.start();
      await settle();
    });
    onRender.mockClear();

    // Nothing the view holds is different, so nothing should render.
    await act(async () => {
      live().onHello(3);
      live().onChange({ seq: 3, journeyId: null, kind: 'do' });
      live().onFlow({ rev: 0 });
      live().onStatus('connecting');
      store.clearError();
      await settle();
    });
    expect(onRender).not.toHaveBeenCalled();

    act(() => {
      live().onStatus('open');
    });
    expect(onRender).toHaveBeenCalledTimes(1);
  });

  it('subscribes once, and unsubscribes when the component unmounts', () => {
    const { store } = makeStore();
    let active = 0;
    let subscriptions = 0;
    const counting: WorkspaceStore = {
      ...store,
      subscribe(listener) {
        active += 1;
        subscriptions += 1;
        const unsubscribe = store.subscribe(listener);
        return () => {
          active -= 1;
          unsubscribe();
        };
      },
    };

    const { rerender, unmount } = render(<Status store={counting} />);
    rerender(<Status store={counting} />);
    rerender(<Status store={counting} />);
    expect(active).toBe(1);
    expect(subscriptions).toBe(1);

    unmount();
    expect(active).toBe(0);
  });

  it('follows the store it is given', async () => {
    const first = makeStore(3);
    const second = makeStore(8);
    await act(async () => {
      first.store.start();
      second.store.start();
      await settle();
    });
    const { rerender } = render(<Status store={first.store} />);
    expect(screen.getByText('ready at 3, live connecting, 0 pending')).toBeInTheDocument();

    rerender(<Status store={second.store} />);
    expect(screen.getByText('ready at 8, live connecting, 0 pending')).toBeInTheDocument();

    act(() => {
      first.live().onStatus('open');
    });
    expect(screen.getByText('ready at 8, live connecting, 0 pending')).toBeInTheDocument();

    act(() => {
      second.live().onStatus('open');
    });
    expect(screen.getByText('ready at 8, live open, 0 pending')).toBeInTheDocument();
  });
});

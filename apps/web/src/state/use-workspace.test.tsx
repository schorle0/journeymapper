import { emptyWorkspace } from '@journeymapper/model';
import type { Suggestion } from '@journeymapper/model';
import { act, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import type { ApiResult, StateResponse, SuggestionsResponse } from '../api/types';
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

function makeStore(
  seq = 3,
  fetched: Promise<ApiResult<StateResponse>> | null = null,
  suggestions: SuggestionsResponse = { rev: 0, suggestions: [] },
) {
  let handlers: LiveHandlers | null = null;
  const store = createWorkspaceStore({
    fetchState: () =>
      fetched ?? Promise.resolve({ ok: true, value: { seq, state: emptyWorkspace() } }),
    // Without this the store would ask the real fetch for the list.
    fetchSuggestions: () => Promise.resolve({ ok: true, value: suggestions }),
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

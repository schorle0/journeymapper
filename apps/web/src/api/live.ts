import type { BranchEvent, ChangeEvent, FlowEvent, SuggestionEvent } from './types';

// The live connection (contract 3.5 and 6.4, MCP contract 5.3 and 8.1, branches contract 4 and
// 6.1, and decisions contract 4.4 and 6.1): one EventSource on /api/events. The events are only a
// nudge (B22): `hello`, `change`, `suggestion`, `branch` and `flow` carry a seq or a rev, never
// state, and the store refetches.
// The browser reconnects by itself after a dropped connection.

/** How far the connection has got. */
export type LiveStatus = 'connecting' | 'open' | 'closed';

const EVENTS_URL = '/api/events';

// The `readyState` of a closed EventSource. A named constant rather than `EventSource.CLOSED`:
// the standard fixes the value, and the global doesn't exist where a test runs without one.
const CLOSED = 2;

const SUGGESTION_STATUSES: readonly unknown[] = ['pending', 'accepted', 'partly', 'rejected'];

// A branch's statuses, and `discarded` for one that was deleted (branches contract 4).
const BRANCH_STATUSES: readonly unknown[] = [
  'pending',
  'draft',
  'private',
  'shared',
  'proposed',
  'merged',
  'declined',
  'discarded',
];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** The JSON in an event's `data`, or undefined when it isn't there or isn't JSON. */
function parseData(event: Event): unknown {
  if (!(event instanceof MessageEvent) || typeof event.data !== 'string') {
    return undefined;
  }
  try {
    return JSON.parse(event.data) as unknown;
  } catch {
    return undefined;
  }
}

function toHelloSeq(data: unknown): number | undefined {
  return isRecord(data) && typeof data.seq === 'number' ? data.seq : undefined;
}

function toChangeEvent(data: unknown): ChangeEvent | undefined {
  if (
    !isRecord(data) ||
    typeof data.seq !== 'number' ||
    !(typeof data.journeyId === 'string' || data.journeyId === null) ||
    !(data.kind === 'do' || data.kind === 'undo' || data.kind === 'redo')
  ) {
    return undefined;
  }
  return { seq: data.seq, journeyId: data.journeyId, kind: data.kind };
}

function toSuggestionEvent(data: unknown): SuggestionEvent | undefined {
  if (
    !isRecord(data) ||
    typeof data.rev !== 'number' ||
    typeof data.id !== 'string' ||
    typeof data.journeyId !== 'string' ||
    !SUGGESTION_STATUSES.includes(data.status)
  ) {
    return undefined;
  }
  return {
    rev: data.rev,
    id: data.id,
    journeyId: data.journeyId,
    status: data.status as SuggestionEvent['status'],
  };
}

function toBranchEvent(data: unknown): BranchEvent | undefined {
  if (
    !isRecord(data) ||
    typeof data.rev !== 'number' ||
    typeof data.id !== 'string' ||
    typeof data.journeyId !== 'string' ||
    !BRANCH_STATUSES.includes(data.status)
  ) {
    return undefined;
  }
  return {
    rev: data.rev,
    id: data.id,
    journeyId: data.journeyId,
    status: data.status as BranchEvent['status'],
  };
}

function toFlowEvent(data: unknown): FlowEvent | undefined {
  return isRecord(data) && typeof data.rev === 'number' ? { rev: data.rev } : undefined;
}

/**
 * Opens the connection and reports what arrives. An event whose data is malformed is ignored.
 * `source` makes the EventSource (tests pass a fake). The returned function closes it, and no
 * handler is called after that.
 */
export function subscribeLive(
  handlers: {
    onHello(seq: number): void;
    onChange(event: ChangeEvent): void;
    onSuggestion(event: SuggestionEvent): void;
    onBranch(event: BranchEvent): void;
    onFlow(event: FlowEvent): void;
    onStatus(status: LiveStatus): void;
  },
  source: (url: string) => EventSource = (url) => new EventSource(url),
): () => void {
  const eventSource = source(EVENTS_URL);
  let active = true;

  eventSource.addEventListener('open', () => {
    if (active) {
      handlers.onStatus('open');
    }
  });
  eventSource.addEventListener('error', () => {
    if (active) {
      // The browser keeps trying unless it has given up, which it marks as closed.
      handlers.onStatus(eventSource.readyState === CLOSED ? 'closed' : 'connecting');
    }
  });
  eventSource.addEventListener('hello', (event) => {
    const seq = toHelloSeq(parseData(event));
    if (active && seq !== undefined) {
      handlers.onHello(seq);
    }
  });
  eventSource.addEventListener('change', (event) => {
    const change = toChangeEvent(parseData(event));
    if (active && change !== undefined) {
      handlers.onChange(change);
    }
  });

  eventSource.addEventListener('suggestion', (event) => {
    const suggestion = toSuggestionEvent(parseData(event));
    if (active && suggestion !== undefined) {
      handlers.onSuggestion(suggestion);
    }
  });

  eventSource.addEventListener('branch', (event) => {
    const branch = toBranchEvent(parseData(event));
    if (active && branch !== undefined) {
      handlers.onBranch(branch);
    }
  });

  eventSource.addEventListener('flow', (event) => {
    const flow = toFlowEvent(parseData(event));
    if (active && flow !== undefined) {
      handlers.onFlow(flow);
    }
  });

  handlers.onStatus('connecting');

  return () => {
    active = false;
    eventSource.close();
  };
}

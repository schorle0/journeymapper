import type { IncomingMessage, ServerResponse } from 'node:http';

import type { Branch, Id, LogEntry, Suggestion } from '@journeymapper/model';

import type { BlueprintStore } from '../store/index.js';
import { visibleToLocalUser } from './visibility.js';

// Live updates over server-sent events (contract 3.5, B22). The server tails its own log: it
// remembers the last seq it announced, and announces every newer entry right after each write
// through the API and every `pollMs`, which picks up entries other processes wrote. Events
// carry no state; the client refetches.
//
// From M2 (MCP contract 5.3) it tails the suggestions table the same way, by its rev: in every
// sync, after the log's `change` events, one `suggestion` event per suggestion written since
// the last rev it announced, in rev order.
//
// From M3 (BRANCH-CONTRACT 4) it tails the branches the same way, after the suggestions: one
// `branch` event per branch written or discarded since the last rev it announced, in rev order.
// Written and discarded branches live in two tables that share one rev counter, so the two lists
// are merged by rev. Private means private: an event goes out only for a branch the local user may
// see (`visibleToLocalUser`), so the stream tells nothing about another person's private work.
// The ids of the visible branches announced so far are kept, since a discard leaves nothing to
// check but its id: it is announced only when the branch was visible before it went.
//
// From M4 (DECISION-CONTRACT 4.4) it tails the decision flow's one rev counter, after the
// branches: when `flowRev()` has moved past the last rev it announced, one `flow` event with the
// new rev. A removal moves the counter too, so the event covers every write to proposals,
// decisions, investigations, board summaries and gap labels; clients refetch the flow.
//
// From M5 (DEPTH-CONTRACT 4.1) a sync ends by running the server's `afterSync` hook, which is
// where the exports of newly released versions are written, so they are written after a release
// through the API and on every poll, including a release made by another process.

/** How often to look for log entries written elsewhere, in milliseconds. */
export const DEFAULT_POLL_MS = 250;
/** How often to send a `: ping` comment, in milliseconds. */
export const DEFAULT_PING_MS = 15_000;
/** How long a browser waits before it reconnects, in milliseconds. */
const RETRY_MS = 1000;

/** What a `change` event says about one new log entry. */
export interface ChangeEvent {
  seq: number;
  journeyId: Id | null;
  kind: LogEntry['kind'];
}

/** What a `suggestion` event says about one suggestion written: filed, accepted or rejected. */
export interface SuggestionEvent {
  /** The suggestions table's rev after this write. */
  rev: number;
  id: Id;
  journeyId: Id;
  status: Suggestion['status'];
}

/** What a `branch` event says about one branch written: saved, recorded, changed or discarded. */
export interface BranchEvent {
  /** The branches' rev after this write; discards share the counter. */
  rev: number;
  id: Id;
  journeyId: Id;
  /** The branch's status after the write, or `discarded` when its row is gone. */
  status: Branch['status'] | 'discarded';
}

/** What a `flow` event says: the decision flow's rev has moved on to this one. */
export interface FlowEvent {
  rev: number;
}

/** One server-sent event, as written on the wire. */
function frame(event: string, data: unknown, id?: number): string {
  const idLine = id === undefined ? '' : `id: ${id}\n`;
  return `event: ${event}\n${idLine}data: ${JSON.stringify(data)}\n\n`;
}

/** What else a sync does, after it has announced what is new. */
export interface SyncHooks {
  /** Runs at the end of every sync. A failure is logged and the sync goes on. */
  afterSync?: () => void;
}

export class LiveUpdates {
  readonly #store: BlueprintStore;
  readonly #afterSync: (() => void) | undefined;
  readonly #clients = new Set<ServerResponse>();
  readonly #timers: NodeJS.Timeout[];
  #lastSeq: number;
  #lastRev: number;
  #lastBranchRev: number;
  #lastFlowRev: number;
  /** The ids of the branches the local user can see, as far as the streams have been told. */
  readonly #visibleBranches = new Set<Id>();
  /**
   * The last error a sync logged for each thing it reads, so a lasting problem is logged once,
   * not every poll.
   */
  readonly #lastErrors = new Map<string, string>();
  #closed = false;

  constructor(
    store: BlueprintStore,
    timings: { pollMs: number; pingMs: number },
    hooks: SyncHooks = {},
  ) {
    this.#store = store;
    this.#afterSync = hooks.afterSync;
    this.#lastSeq = store.readLog().at(-1)?.seq ?? 0;
    this.#lastRev = store.suggestionsRev();
    this.#lastBranchRev = store.branchesRev();
    this.#lastFlowRev = store.flowRev();
    for (const branch of store.listBranches()) {
      if (visibleToLocalUser(branch)) {
        this.#visibleBranches.add(branch.id);
      }
    }
    const poll = setInterval(() => {
      this.sync();
    }, timings.pollMs);
    const ping = setInterval(() => {
      this.#broadcast(': ping\n\n');
    }, timings.pingMs);
    // Neither timer keeps the process alive; `close()` stops both.
    poll.unref();
    ping.unref();
    this.#timers = [poll, ping];
  }

  /** The seq of the last log entry announced: 0 for an empty log. */
  get lastSeq(): number {
    return this.#lastSeq;
  }

  /** The suggestions rev last announced: 0 when no suggestion was ever written. */
  get lastRev(): number {
    return this.#lastRev;
  }

  /** The branches rev last announced: 0 when no branch was ever written. */
  get lastBranchRev(): number {
    return this.#lastBranchRev;
  }

  /** The decision flow's rev last announced: 0 when nothing in it was ever written. */
  get lastFlowRev(): number {
    return this.#lastFlowRev;
  }

  /** How many event streams are open. */
  get clientCount(): number {
    return this.#clients.size;
  }

  /**
   * Reads the log after the last announced entry and announces each new entry in seq order,
   * then reads the suggestions written after the last announced rev and announces each in rev
   * order, then does the same for the branches written or discarded, then announces the decision
   * flow's rev when it has moved, then runs the `afterSync` hook. Returns the last seq. Never
   * throws: a failed read is logged to stderr and tried again on the next sync.
   */
  sync(): number {
    if (this.#closed) {
      return this.#lastSeq;
    }
    this.#attempt('the command log', () => {
      for (const entry of this.#store.readLog(this.#lastSeq + 1)) {
        if (entry.seq <= this.#lastSeq) {
          continue;
        }
        this.#lastSeq = entry.seq;
        const change: ChangeEvent = {
          seq: entry.seq,
          journeyId: entry.journeyId,
          kind: entry.kind,
        };
        this.#broadcast(frame('change', change, entry.seq));
      }
    });
    this.#attempt('the suggestions', () => {
      for (const { rev, suggestion } of this.#store.suggestionsSince(this.#lastRev)) {
        if (rev <= this.#lastRev) {
          continue;
        }
        this.#lastRev = rev;
        const written: SuggestionEvent = {
          rev,
          id: suggestion.id,
          journeyId: suggestion.journeyId,
          status: suggestion.status,
        };
        // No `id:` line: a reconnecting browser's Last-Event-ID stays the log's seq.
        this.#broadcast(frame('suggestion', written));
      }
    });
    this.#attempt('the branches', () => {
      for (const { event, branch } of this.#branchWritesSince(this.#lastBranchRev)) {
        this.#lastBranchRev = event.rev;
        if (!this.#shouldAnnounce(event.id, branch)) {
          continue;
        }
        // No `id:` line, as for suggestions.
        this.#broadcast(frame('branch', event));
      }
    });
    this.#attempt('the decision flow', () => {
      const rev = this.#store.flowRev();
      if (rev > this.#lastFlowRev) {
        this.#lastFlowRev = rev;
        const moved: FlowEvent = { rev };
        // No `id:` line, as for suggestions and branches.
        this.#broadcast(frame('flow', moved));
      }
    });
    this.#attempt('the exports', () => {
      this.#afterSync?.();
    });
    return this.#lastSeq;
  }

  /** Answers `GET /api/events`: opens the stream and says hello with the current seq. */
  connect(req: IncomingMessage, res: ServerResponse): void {
    const seq = this.sync();
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
    });
    if (req.method === 'HEAD' || this.#closed) {
      res.end();
      return;
    }
    res.write(`retry: ${RETRY_MS}\n\n${frame('hello', { seq })}`);
    this.#clients.add(res);
    res.on('close', () => {
      this.#clients.delete(res);
    });
  }

  /** Stops both timers and ends every open stream. Closing twice does nothing. */
  close(): void {
    if (this.#closed) {
      return;
    }
    this.#closed = true;
    for (const timer of this.#timers) {
      clearInterval(timer);
    }
    for (const res of this.#clients) {
      res.end();
    }
    this.#clients.clear();
  }

  /**
   * The branches written and discarded after `after`, merged in rev order; a discard has no
   * `branch`. The newest rev is read first and nothing above it is returned, so a write that
   * lands between the two reads is announced whole by the next sync, never skipped past.
   */
  #branchWritesSince(after: number): { event: BranchEvent; branch: Branch | undefined }[] {
    const upTo = this.#store.branchesRev();
    if (upTo <= after) {
      return [];
    }
    const written = this.#store.branchesSince(after).map(({ rev, branch }) => ({
      event: { rev, id: branch.id, journeyId: branch.journeyId, status: branch.status },
      branch,
    }));
    const discarded = this.#store.discardedBranchesSince(after).map(({ rev, id, journeyId }) => ({
      event: { rev, id, journeyId, status: 'discarded' as const },
      branch: undefined,
    }));
    return [...written, ...discarded]
      .filter(({ event }) => event.rev > after && event.rev <= upTo)
      .sort((left, right) => left.event.rev - right.event.rev);
  }

  /**
   * Whether the stream should tell of this write, keeping the record of visible ids up to date: a
   * branch is announced when the local user may see it, which includes the write that makes
   * another person's branch visible by sharing it; a discard (no `branch`) is announced only for
   * an id that was visible.
   */
  #shouldAnnounce(id: Id, branch: Branch | undefined): boolean {
    if (branch === undefined) {
      return this.#visibleBranches.delete(id);
    }
    if (visibleToLocalUser(branch)) {
      this.#visibleBranches.add(id);
      return true;
    }
    this.#visibleBranches.delete(id);
    return false;
  }

  /** Runs one read of a sync, logging a failure to stderr once until it next succeeds. */
  #attempt(what: string, read: () => void): void {
    try {
      read();
      this.#lastErrors.delete(what);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (message !== this.#lastErrors.get(what)) {
        this.#lastErrors.set(what, message);
        console.error(`Live updates couldn't read ${what}: ${message}`);
      }
    }
  }

  #broadcast(chunk: string): void {
    for (const res of this.#clients) {
      if (!res.writableEnded && !res.destroyed) {
        res.write(chunk);
      }
    }
  }
}

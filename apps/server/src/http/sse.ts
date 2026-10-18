import type { IncomingMessage, ServerResponse } from 'node:http';

import type { Id, LogEntry } from '@journeymapper/model';

import type { BlueprintStore } from '../store/index.js';

// Live updates over server-sent events (contract 3.5, B22). The server tails its own log: it
// remembers the last seq it announced, and announces every newer entry right after each write
// through the API and every `pollMs`, which picks up entries other processes wrote. Events
// carry no state; the client refetches.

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

/** One server-sent event, as written on the wire. */
function frame(event: string, data: unknown, id?: number): string {
  const idLine = id === undefined ? '' : `id: ${id}\n`;
  return `event: ${event}\n${idLine}data: ${JSON.stringify(data)}\n\n`;
}

export class LiveUpdates {
  readonly #store: BlueprintStore;
  readonly #clients = new Set<ServerResponse>();
  readonly #timers: NodeJS.Timeout[];
  #lastSeq: number;
  /** The last error a sync logged, so a lasting problem is logged once, not every poll. */
  #lastError: string | undefined;
  #closed = false;

  constructor(store: BlueprintStore, timings: { pollMs: number; pingMs: number }) {
    this.#store = store;
    this.#lastSeq = store.readLog().at(-1)?.seq ?? 0;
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

  /** How many event streams are open. */
  get clientCount(): number {
    return this.#clients.size;
  }

  /**
   * Reads the log after the last announced entry, announces each new entry in seq order, and
   * returns the last seq. Never throws: a failed read is logged to stderr and tried again on
   * the next sync.
   */
  sync(): number {
    if (this.#closed) {
      return this.#lastSeq;
    }
    try {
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
      this.#lastError = undefined;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (message !== this.#lastError) {
        this.#lastError = message;
        console.error(`Live updates couldn't read the command log: ${message}`);
      }
    }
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

  #broadcast(chunk: string): void {
    for (const res of this.#clients) {
      if (!res.writableEnded && !res.destroyed) {
        res.write(chunk);
      }
    }
  }
}

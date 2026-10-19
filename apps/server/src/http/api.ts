import type { IncomingMessage, ServerResponse } from 'node:http';

import { LOCAL_USER } from '@journeymapper/model';
import type { DomainEvent, Id, LogEntry } from '@journeymapper/model';

import type { BlueprintStore, WriteResult } from '../store/index.js';
import type { LiveUpdates } from './sse.js';

// What every API handler shares (contract 3.4, MCP contract 5): the context they work with,
// the request they get, and the answer to a write. `routes.ts` holds the route table and the
// M1 handlers, `suggestions.ts` the suggestion handlers; both build on this file, so neither
// imports the other.

export interface UndoState {
  canUndo: boolean;
  canRedo: boolean;
}

export interface WriteResponse {
  /** The new entry's seq. */
  seq: number;
  journeyId: Id | null;
  kind: LogEntry['kind'];
  events: DomainEvent[];
  /** For the journey after the write; null for workspace writes. */
  undo: UndoState | null;
}

/** What the API handlers work with. */
export interface ApiContext {
  store: BlueprintStore;
  live: LiveUpdates;
  now: () => string;
  /** The port the server listens on, known once it listens. */
  port: number;
  /** More allowed Origins besides the server's own, for the Vite dev server. */
  extraOrigins: readonly string[];
}

export interface ApiRequest {
  context: ApiContext;
  req: IncomingMessage;
  res: ServerResponse;
  /** The path parameters, decoded: `journeyId`, or a suggestion's `id`. */
  params: Readonly<Record<string, string>>;
  query: URLSearchParams;
}

export type Handler = (request: ApiRequest) => void | Promise<void>;

/** Whether the local user has something to undo and redo in the journey. */
export function undoStateOf(store: BlueprintStore, journeyId: Id): UndoState {
  return {
    canUndo: store.canUndo(journeyId, LOCAL_USER),
    canRedo: store.canRedo(journeyId, LOCAL_USER),
  };
}

/** The answer for one log entry written: its seq, journey, kind and events, and the undo state. */
export function writeResponseOf(store: BlueprintStore, write: WriteResult): WriteResponse {
  const { entry, events } = write;
  return {
    seq: entry.seq,
    journeyId: entry.journeyId,
    kind: entry.kind,
    events,
    undo: entry.journeyId === null ? null : undoStateOf(store, entry.journeyId),
  };
}

/** The path parameter `name`; the router only calls a handler when it matched. */
export function param(request: ApiRequest, name: string): string {
  const value = request.params[name];
  if (value === undefined) {
    throw new Error(`The route has no parameter "${name}".`);
  }
  return value;
}

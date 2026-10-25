import type { IncomingMessage, ServerResponse } from 'node:http';

import { LOCAL_USER } from '@journeymapper/model';
import type { AnyCommand, Id, LogEntry, WorkspaceState } from '@journeymapper/model';

import { answerWrite, param, requireKnownImages, undoStateOf } from './api.js';
import type { ApiContext, Handler } from './api.js';
import { backupHandlers } from './backup.js';
import { hasBody, readBodyText, readJsonBody, requireJsonContentType } from './body.js';
import { branchHandlers } from './branches.js';
import { flowHandlers } from './flow.js';
import { gapHandlers } from './gaps.js';
import { investigationHandlers } from './investigations.js';
import { journeyFlowHandlers } from './journey-flow.js';
import { pictureHandlers, renderHandlers } from './pictures.js';
import { proposalHandlers } from './proposals.js';
import { HttpError, sendJson } from './respond.js';
import { suggestionHandlers } from './suggestions.js';
import { versionHandlers } from './versions.js';

// The JSON API (contract 3.4). The server writes as the local user and stamps the time with
// its own clock: requests carry no actor (B21). After every successful write it announces the
// new log entry to the live streams before it answers (3.5). The suggestion routes (MCP
// contract 5.1) are in `suggestions.ts`; the M3 routes for versions, branches and gaps
// (BRANCH-CONTRACT 4) are in `versions.ts`, `branches.ts` and `gaps.ts`; the M4 routes for
// proposals, decisions, investigations, evidence, the board summary, gap labels and the board
// (DECISION-CONTRACT 4) are in `proposals.ts`, `investigations.ts`, `journey-flow.ts` and
// `flow.ts`; the M6 JSON backup (PACKAGING-CONTRACT 3.3) is in `backup.ts`; the M8 routes for
// stored images and drawings (VISUAL-CONTRACT 4.2) are in `pictures.ts`.

export type { ApiContext, UndoState, WriteResponse } from './api.js';

export interface StateResponse {
  /** The last log seq, 0 when the log is empty. */
  seq: number;
  state: WorkspaceState;
}

export interface HistoryResponse {
  entries: LogEntry[];
}

/** How many history entries a request gets without `limit`, and the most it can ask for. */
export const DEFAULT_HISTORY_LIMIT = 50;
export const MAX_HISTORY_LIMIT = 200;

interface Route {
  /** The path's segments after `/api/`; a segment starting with `:` names a parameter. */
  segments: readonly string[];
  get?: Handler;
  post?: Handler;
  put?: Handler;
}

// --- Handlers ----------------------------------------------------------------------------------

/** Checks the body of `POST /api/commands` is `{ journeyId, commands }`, or throws `400`. */
function parseCommandsBody(body: unknown): { journeyId: Id | null; commands: AnyCommand[] } {
  const shape =
    'Send { "journeyId": <a journey id, or null for workspace commands>, "commands": [...] }.';
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    throw new HttpError(400, 'BAD_REQUEST', `The request body isn't an object. ${shape}`);
  }
  const unknown = Object.keys(body).filter((key) => key !== 'journeyId' && key !== 'commands');
  if (unknown.length > 0) {
    throw new HttpError(
      400,
      'BAD_REQUEST',
      `The request body has keys the server doesn't use: ${unknown.join(', ')}. ${shape}`,
    );
  }
  if (!('journeyId' in body) || (typeof body.journeyId !== 'string' && body.journeyId !== null)) {
    throw new HttpError(
      400,
      'BAD_REQUEST',
      `The request body needs a journeyId that is a journey id or null. ${shape}`,
    );
  }
  if (!('commands' in body) || !Array.isArray(body.commands)) {
    throw new HttpError(400, 'BAD_REQUEST', `The request body needs commands as a list. ${shape}`);
  }
  // The store validates each command and names the one that fails.
  return { journeyId: body.journeyId, commands: body.commands as AnyCommand[] };
}

/** Undo and redo take no body; one that is sent must still be JSON and at most 1 MiB. */
async function discardBody(req: IncomingMessage): Promise<void> {
  if (hasBody(req)) {
    requireJsonContentType(req);
    await readBodyText(req);
  }
}

/** Whether `value` holds `needle` as a string value anywhere inside it. Keys don't count. */
function holdsString(value: unknown, needle: string): boolean {
  if (typeof value === 'string') {
    return value === needle;
  }
  if (Array.isArray(value)) {
    return value.some((item) => holdsString(item, needle));
  }
  if (typeof value === 'object' && value !== null) {
    return Object.values(value).some((item) => holdsString(item, needle));
  }
  return false;
}

/** Reads `limit`: a whole number from 1, capped at 200; 50 when it's missing. */
function historyLimit(query: URLSearchParams): number {
  const raw = query.get('limit');
  if (raw === null || raw === '') {
    return DEFAULT_HISTORY_LIMIT;
  }
  const limit = /^\d+$/.test(raw) ? Number(raw) : Number.NaN;
  if (!Number.isSafeInteger(limit) || limit < 1) {
    throw new HttpError(
      400,
      'BAD_REQUEST',
      `limit must be a whole number from 1, not ${JSON.stringify(raw)}. ` +
        `Values above ${MAX_HISTORY_LIMIT} count as ${MAX_HISTORY_LIMIT}.`,
    );
  }
  return Math.min(limit, MAX_HISTORY_LIMIT);
}

const health: Handler = ({ context, res }) => {
  sendJson(res, 200, { ok: true, seq: context.live.sync() });
};

const state: Handler = ({ context, res }) => {
  // The seq first: if another process writes in between, the state is newer than the seq and
  // the client only refetches once more, rather than missing the change.
  const seq = context.live.sync();
  const body: StateResponse = { seq, state: context.store.state() };
  sendJson(res, 200, body);
};

const commands: Handler = async (request) => {
  const { journeyId, commands: list } = parseCommandsBody(await readJsonBody(request.req));
  const { store, now } = request.context;
  requireKnownImages(store, list);
  answerWrite(request, store.execute(journeyId, list, LOCAL_USER, now()));
};

const undo: Handler = async (request) => {
  await discardBody(request.req);
  const { store, now } = request.context;
  answerWrite(request, store.undo(param(request, 'journeyId'), LOCAL_USER, now()));
};

const redo: Handler = async (request) => {
  await discardBody(request.req);
  const { store, now } = request.context;
  answerWrite(request, store.redo(param(request, 'journeyId'), LOCAL_USER, now()));
};

const undoState: Handler = (request) => {
  sendJson(request.res, 200, undoStateOf(request.context.store, param(request, 'journeyId')));
};

const history: Handler = (request) => {
  const journeyId = param(request, 'journeyId');
  const elementId = request.query.get('elementId') ?? '';
  const limit = historyLimit(request.query);
  const entries = request.context.store
    .readLog()
    .filter(
      (entry) =>
        entry.journeyId === journeyId &&
        (elementId === '' ||
          holdsString(entry.commands, elementId) ||
          holdsString(entry.inverse, elementId)),
    )
    .reverse()
    .slice(0, limit);
  const body: HistoryResponse = { entries };
  sendJson(request.res, 200, body);
};

const events: Handler = ({ context, req, res }) => {
  context.live.connect(req, res);
};

const ROUTES: readonly Route[] = [
  { segments: ['health'], get: health },
  { segments: ['state'], get: state },
  { segments: ['commands'], post: commands },
  { segments: ['journeys', ':journeyId', 'undo'], post: undo },
  { segments: ['journeys', ':journeyId', 'redo'], post: redo },
  { segments: ['journeys', ':journeyId', 'undo-state'], get: undoState },
  { segments: ['journeys', ':journeyId', 'history'], get: history },
  { segments: ['events'], get: events },
  { segments: ['backup'], get: backupHandlers.get },
  { segments: ['suggestions'], get: suggestionHandlers.list, post: suggestionHandlers.file },
  { segments: ['suggestions', ':id'], get: suggestionHandlers.get },
  { segments: ['suggestions', ':id', 'accept'], post: suggestionHandlers.accept },
  { segments: ['suggestions', ':id', 'reject'], post: suggestionHandlers.reject },
  { segments: ['journeys', ':journeyId', 'versions'], post: versionHandlers.release },
  { segments: ['journeys', ':journeyId', 'gaps'], get: gapHandlers.list },
  { segments: ['versions', ':id'], get: versionHandlers.get },
  { segments: ['versions', ':id', 'exports'], get: versionHandlers.exports },
  { segments: ['branches'], get: branchHandlers.list, post: branchHandlers.saveAccount },
  // `record` comes before `:id`, so a POST to it isn't taken for a branch with that id.
  { segments: ['branches', 'record'], post: branchHandlers.record },
  { segments: ['branches', ':id'], get: branchHandlers.get },
  { segments: ['branches', ':id', 'commands'], post: branchHandlers.appendCommands },
  { segments: ['branches', ':id', 'undo'], post: branchHandlers.undo },
  { segments: ['branches', ':id', 'save'], post: branchHandlers.save },
  { segments: ['branches', ':id', 'share'], post: branchHandlers.share },
  { segments: ['branches', ':id', 'discard'], post: branchHandlers.discard },
  { segments: ['flow'], get: flowHandlers.list },
  { segments: ['proposals'], post: proposalHandlers.file },
  { segments: ['proposals', ':id'], get: proposalHandlers.get },
  { segments: ['proposals', ':id', 'edit'], post: proposalHandlers.edit },
  { segments: ['proposals', ':id', 'decide'], post: proposalHandlers.decide },
  { segments: ['decisions', ':id'], get: proposalHandlers.getDecision },
  { segments: ['investigations'], post: investigationHandlers.open },
  { segments: ['investigations', ':id', 'status'], post: investigationHandlers.setStatus },
  { segments: ['journeys', ':journeyId', 'evidence'], post: journeyFlowHandlers.evidence },
  { segments: ['journeys', ':journeyId', 'narrative'], post: journeyFlowHandlers.narrative },
  {
    segments: ['journeys', ':journeyId', 'narrative', 'clear'],
    post: journeyFlowHandlers.clearNarrative,
  },
  { segments: ['journeys', ':journeyId', 'gap-labels'], post: journeyFlowHandlers.gapLabels },
  { segments: ['journeys', ':journeyId', 'board'], get: journeyFlowHandlers.board },
  { segments: ['pictures'], post: pictureHandlers.post },
  { segments: ['pictures', ':id'], get: pictureHandlers.get },
  { segments: ['renders', ':key'], get: renderHandlers.get, put: renderHandlers.put },
];

// --- Routing -----------------------------------------------------------------------------------

/** The route whose segments match, with its parameters, or undefined. */
function matchRoute(
  segments: readonly string[],
): { route: Route; params: Record<string, string> } | undefined {
  for (const route of ROUTES) {
    if (route.segments.length !== segments.length) {
      continue;
    }
    const params: Record<string, string> = {};
    const matches = route.segments.every((pattern, index) => {
      const segment = segments[index] ?? '';
      if (pattern.startsWith(':')) {
        params[pattern.slice(1)] = segment;
        return segment !== '';
      }
      return pattern === segment;
    });
    if (matches) {
      return { route, params };
    }
  }
  return undefined;
}

/** The methods a route answers, for the `Allow` header and messages. */
function allowedMethods(route: Route): string[] {
  return [
    ...(route.get === undefined ? [] : ['GET', 'HEAD']),
    ...(route.post === undefined ? [] : ['POST']),
    ...(route.put === undefined ? [] : ['PUT']),
  ];
}

/**
 * Answers a request under `/api/`. `rawPath` is the path as sent. Throws `HttpError` for
 * anything it turns down; the server sends it as a JSON error.
 */
export async function handleApi(
  context: ApiContext,
  req: IncomingMessage,
  res: ServerResponse,
  rawPath: string,
  query: URLSearchParams,
): Promise<void> {
  const method = req.method ?? 'GET';
  let segments: string[];
  try {
    segments = rawPath
      .split('/')
      .slice(2)
      .map((segment) => decodeURIComponent(segment));
  } catch {
    throw new HttpError(400, 'BAD_REQUEST', `The address ${rawPath} has a broken %-escape.`);
  }
  const match = matchRoute(segments);
  if (match === undefined) {
    throw new HttpError(404, 'NO_ROUTE', `There is no API route at ${rawPath}.`);
  }
  const { route, params } = match;
  let handler: Handler | undefined;
  if (method === 'GET' || method === 'HEAD') {
    handler = route.get;
  } else if (method === 'POST') {
    handler = route.post;
  } else if (method === 'PUT') {
    handler = route.put;
  }
  if (handler === undefined) {
    const allowed = allowedMethods(route);
    throw new HttpError(
      405,
      'METHOD_NOT_ALLOWED',
      `${rawPath} doesn't take ${method} requests. Use ${allowed.join(' or ')}.`,
      { headers: { Allow: allowed.join(', ') } },
    );
  }
  await handler({ context, req, res, params, query });
}

import type { IncomingMessage } from 'node:http';

import {
  describeCommands,
  emptySnapshot,
  LOCAL_USER,
  lint,
  newId,
  resolveDraft,
} from '@journeymapper/model';
import type {
  Actor,
  Evidence,
  Id,
  JourneySnapshot,
  LintIssue,
  Suggestion,
  WorkspaceState,
} from '@journeymapper/model';

import type { StoreResult } from '../store/index.js';
import { param, writeResponseOf } from './api.js';
import type { ApiRequest, Handler, WriteResponse } from './api.js';
import { hasBody, readJsonBody } from './body.js';
import { HttpError, sendJson } from './respond.js';
import { isAppOrigin } from './security.js';

// The suggestion routes (MCP contract 5, B35 to B39). Claude files a suggestion of draft
// commands through the MCP server; the server resolves them against the journey's draft, writes
// one readable line per command and files a pending suggestion in its own table, so filing never
// touches the draft or the log. Only the app accepts or rejects one: those two routes need the
// app's Origin (5.4), and they act as the local user with the server's clock (B21). Every write
// is announced to the live streams before the answer (5.3).

/** The most characters an assistant's client name may have. */
export const MAX_CLIENT_LENGTH = 64;
/** The most characters of the document or account a suggestion came from. */
export const MAX_SOURCE_TEXT_LENGTH = 200_000;
/** A new journey's gap threshold: the model's default for `createJourney` (MCP contract 4.2). */
const NEW_JOURNEY_GAP_THRESHOLD = 3;

/** The statuses `GET /api/suggestions?status=` filters on. */
const STATUSES: readonly Suggestion['status'][] = ['pending', 'accepted', 'partly', 'rejected'];

/** `POST /api/suggestions`: the body has exactly these keys; `sourceText` is optional. */
export interface FileSuggestionRequest {
  /** The assistant's client, 1 to 64 characters, for example 'claude-code'. */
  client: string;
  target: { journeyId: Id } | { newJourney: { serviceId: Id; name: string } };
  /** Draft commands (MCP contract 3.2), checked by `resolveDraft`. */
  commands: unknown[];
  /** The document or account, at most 200,000 characters. */
  sourceText?: string;
}

export interface FileSuggestionResponse {
  suggestion: Suggestion;
  /** Each placeholder, with its `$`, and the id it got. */
  ids: Record<string, Id>;
  /** Lint of the draft with every line accepted, now. */
  lintAfter: LintIssue[];
}

export interface SuggestionListResponse {
  /** The suggestions table's rev when the list was read: 0 when there are none. */
  rev: number;
  /** Newest first. */
  suggestions: Suggestion[];
}

export interface SuggestionResponse {
  suggestion: Suggestion;
}

export interface AcceptSuggestionResponse {
  suggestion: Suggestion;
  /** One per log entry written, in seq order: two for a new journey, else one. */
  writes: WriteResponse[];
}

// --- Reading requests --------------------------------------------------------------------------

const FILE_SHAPE =
  'Send { "client": <who is writing, 1 to 64 characters>, "target": { "journeyId": <a journey id> } ' +
  'or { "newJourney": { "serviceId": <a service id>, "name": <the new journey\'s name> } }, ' +
  '"commands": [<draft commands>], "sourceText": <optional: the document or account, at most ' +
  '200,000 characters> }.';

type Body = Record<string, unknown>;

function isObject(value: unknown): value is Body {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Throws `400` unless `value` is an object whose keys are all in `allowed`. */
function requireKeys(
  value: unknown,
  allowed: readonly string[],
  what: string,
  shape: string,
): Body {
  if (!isObject(value)) {
    throw new HttpError(400, 'BAD_REQUEST', `${what} isn't an object. ${shape}`);
  }
  const unknown = Object.keys(value).filter((key) => !allowed.includes(key));
  if (unknown.length > 0) {
    throw new HttpError(
      400,
      'BAD_REQUEST',
      `${what} has keys the server doesn't use: ${unknown.join(', ')}. ${shape}`,
    );
  }
  return value;
}

/** The target as sent: an existing journey's draft, or a new journey in a service. */
type TargetRequest =
  { kind: 'draft'; journeyId: string } | { kind: 'newJourney'; serviceId: string; name: string };

/** Checks the target is `{ journeyId }` or `{ newJourney: { serviceId, name } }`, or throws `400`. */
function parseTarget(value: unknown): TargetRequest {
  const needs =
    'The request body needs a target: { "journeyId": <a journey id> } for a journey\'s draft, ' +
    'or { "newJourney": { "serviceId": <a service id>, "name": <its name> } } for a new journey.';
  if (!isObject(value)) {
    throw new HttpError(400, 'BAD_REQUEST', `${needs} ${FILE_SHAPE}`);
  }
  const keys = Object.keys(value);
  if (keys.length === 1 && keys[0] === 'journeyId') {
    if (typeof value.journeyId !== 'string') {
      throw new HttpError(400, 'BAD_REQUEST', `target.journeyId must be a journey id. ${needs}`);
    }
    return { kind: 'draft', journeyId: value.journeyId };
  }
  if (keys.length === 1 && keys[0] === 'newJourney') {
    const newJourney = requireKeys(
      value.newJourney,
      ['serviceId', 'name'],
      'target.newJourney',
      needs,
    );
    if (typeof newJourney.serviceId !== 'string') {
      throw new HttpError(
        400,
        'BAD_REQUEST',
        `target.newJourney.serviceId must be the id of the service the journey goes in. ${needs}`,
      );
    }
    if (typeof newJourney.name !== 'string' || newJourney.name.trim() === '') {
      throw new HttpError(
        400,
        'BAD_REQUEST',
        "target.newJourney.name must be the new journey's name, and it can't be blank. " +
          'Give it a short name, such as "Hospital discharge".',
      );
    }
    return { kind: 'newJourney', serviceId: newJourney.serviceId, name: newJourney.name.trim() };
  }
  throw new HttpError(400, 'BAD_REQUEST', `${needs} ${FILE_SHAPE}`);
}

/** Checks the body of `POST /api/suggestions` (MCP contract 5.2), or throws `400`. */
function parseFileBody(value: unknown): {
  client: string;
  target: TargetRequest;
  commands: unknown[];
  sourceText: string | undefined;
} {
  const body = requireKeys(
    value,
    ['client', 'target', 'commands', 'sourceText'],
    'The request body',
    FILE_SHAPE,
  );
  const { client, commands, sourceText } = body;
  if (typeof client !== 'string' || client.length < 1 || client.length > MAX_CLIENT_LENGTH) {
    throw new HttpError(
      400,
      'BAD_REQUEST',
      `The request body needs a client of 1 to ${MAX_CLIENT_LENGTH} characters, such as ` +
        `"claude-code". ${FILE_SHAPE}`,
    );
  }
  if (!('target' in body)) {
    throw new HttpError(400, 'BAD_REQUEST', `The request body needs a target. ${FILE_SHAPE}`);
  }
  const target = parseTarget(body.target);
  if (!Array.isArray(commands)) {
    throw new HttpError(
      400,
      'BAD_REQUEST',
      `The request body needs commands as a list of draft commands. ${FILE_SHAPE}`,
    );
  }
  if (sourceText !== undefined) {
    if (typeof sourceText !== 'string') {
      throw new HttpError(
        400,
        'BAD_REQUEST',
        `sourceText must be text: the document or account the suggestion came from. ${FILE_SHAPE}`,
      );
    }
    if (sourceText.length > MAX_SOURCE_TEXT_LENGTH) {
      throw new HttpError(
        400,
        'BAD_REQUEST',
        `sourceText can be at most 200,000 characters, and this one has ` +
          `${sourceText.length.toLocaleString('en-GB')}. Send the part the suggestion comes from.`,
      );
    }
  }
  return { client, target, commands: commands as unknown[], sourceText };
}

/** Checks the body of an accept is `{ lines: [...] }`, or throws `400`. The store checks each line. */
function parseAcceptBody(value: unknown): number[] {
  const shape = 'Send { "lines": [<the 0-based position of each line to accept>] }.';
  const body = requireKeys(value, ['lines'], 'The request body', shape);
  if (!Array.isArray(body.lines)) {
    throw new HttpError(400, 'BAD_REQUEST', `The request body needs lines as a list. ${shape}`);
  }
  // The store says which entry is wrong, by its position, when one isn't a line of this suggestion.
  return body.lines as number[];
}

/** A reject takes no body; one that is sent must be JSON and exactly `{}`. */
async function readEmptyBody(req: IncomingMessage): Promise<void> {
  if (!hasBody(req)) {
    return;
  }
  const body = await readJsonBody(req);
  if (!isObject(body) || Object.keys(body).length > 0) {
    throw new HttpError(
      400,
      'BAD_REQUEST',
      'Rejecting a suggestion takes no request body, or an empty one: {}.',
    );
  }
}

/** Reads `status`: one of the four, or missing or empty for every status. Else throws `400`. */
function statusFilter(query: URLSearchParams): Suggestion['status'] | undefined {
  const raw = query.get('status');
  if (raw === null || raw === '') {
    return undefined;
  }
  const status = STATUSES.find((candidate) => candidate === raw);
  if (status === undefined) {
    throw new HttpError(
      400,
      'BAD_REQUEST',
      `status must be pending, accepted, partly or rejected, not ${JSON.stringify(raw)}. ` +
        'Leave it out to list every suggestion.',
    );
  }
  return status;
}

/** Throws `403` unless the request comes from the app (MCP contract 5.4, B39). */
function requireApp(request: ApiRequest): void {
  const { port, extraOrigins } = request.context;
  if (!isAppOrigin(request.req.headers.origin, port, extraOrigins)) {
    throw new HttpError(
      403,
      'FORBIDDEN',
      `Suggestions are accepted or rejected in the app. Open http://127.0.0.1:${port}/ and use ` +
        'the Suggestions panel.',
    );
  }
}

/** A store rejection: `409` when the suggestion was already decided, else `422`, with the index. */
function rejection(result: Extract<StoreResult<unknown>, { ok: false }>): HttpError {
  const status = result.error.code === 'NOT_PENDING' ? 409 : 422;
  return new HttpError(status, result.error.code, result.error.message, { index: result.index });
}

// --- Filing ------------------------------------------------------------------------------------

/** An entry of a record, if the record holds it as its own: never one from Object's prototype. */
function own<T>(record: Readonly<Record<Id, T>>, id: Id): T | undefined {
  return Object.hasOwn(record, id) ? record[id] : undefined;
}

/** What a suggestion is resolved against, and what it's filed for (MCP contract 5.2). */
interface FilingBase {
  journeyId: Id;
  target: Suggestion['target'];
  base: JourneySnapshot;
  /** The journey's evidence, for lint; none for a new journey. */
  evidence: Record<Id, Evidence>;
  /** The journey's metric names, for the summary lines; none for a new journey. */
  metrics: Record<Id, string>;
}

/**
 * The journey's draft, or for a new journey an empty snapshot with a fresh journey id. Throws
 * `422 NOT_FOUND` for a journey or service that doesn't exist.
 */
function filingBase(state: WorkspaceState, target: TargetRequest): FilingBase {
  if (target.kind === 'draft') {
    const journey = own(state.journeys, target.journeyId);
    if (journey === undefined) {
      throw new HttpError(
        422,
        'NOT_FOUND',
        `There is no journey with the id ${target.journeyId}. Check the id, for example with ` +
          'list_journeys, and send the suggestion again.',
      );
    }
    const metrics = Object.fromEntries(
      Object.values(journey.records.metrics).map((metric) => [metric.id, metric.name]),
    );
    return {
      journeyId: target.journeyId,
      target: { kind: 'draft' },
      base: journey.draft,
      evidence: journey.records.evidence,
      metrics,
    };
  }
  const { serviceId, name } = target;
  if (own(state.services, serviceId) === undefined) {
    throw new HttpError(
      422,
      'NOT_FOUND',
      `There is no service with the id ${serviceId}, so the new journey "${name}" has nowhere ` +
        'to go. Check the id, for example with list_journeys, and send the suggestion again.',
    );
  }
  const journeyId = newId();
  return {
    journeyId,
    target: { kind: 'newJourney', serviceId, name },
    base: emptySnapshot({
      id: journeyId,
      serviceId,
      name,
      stageIds: [],
      laneIds: [],
      gapThreshold: NEW_JOURNEY_GAP_THRESHOLD,
    }),
    evidence: {},
    metrics: {},
  };
}

/** `The suggestion has 3 problems, …`, with `1 problem` and `Fix it` for one. */
function problemsMessage(count: number): string {
  return count === 1
    ? 'The suggestion has 1 problem, so nothing was filed. Fix it and send it again.'
    : `The suggestion has ${count} problems, so nothing was filed. Fix them and send it again.`;
}

/**
 * `POST /api/suggestions` (MCP contract 5.2): resolves the draft commands, writes the summary
 * lines and files a pending suggestion. Writes the suggestions table only.
 */
const fileSuggestion: Handler = async (request) => {
  const { client, target, commands, sourceText } = parseFileBody(await readJsonBody(request.req));
  const { store, live } = request.context;
  const state = store.state();
  const filing = filingBase(state, target);

  const now = request.context.now();
  const actor: Actor = { kind: 'assistant', client };
  const resolved = resolveDraft(filing.base, commands, { newId, now, actor });
  if (!resolved.ok) {
    throw new HttpError(422, 'INVALID_SUGGESTION', problemsMessage(resolved.issues.length), {
      issues: resolved.issues,
    });
  }

  const journeys = Object.fromEntries(
    Object.values(state.journeys).map((journey) => [
      journey.draft.journey.id,
      journey.draft.journey.name,
    ]),
  );
  const summary = describeCommands(filing.base, resolved.commands, {
    metrics: filing.metrics,
    journeys,
  });
  const suggestion: Suggestion = {
    id: newId(),
    journeyId: filing.journeyId,
    target: filing.target,
    commands: resolved.commands,
    summary,
    source: actor,
    ...(sourceText === undefined ? {} : { sourceText }),
    status: 'pending',
    createdAt: now,
  };
  const filed = store.fileSuggestion(suggestion);
  if (!filed.ok) {
    throw rejection(filed);
  }
  live.sync();
  const body: FileSuggestionResponse = {
    suggestion: filed.value,
    ids: resolved.ids,
    lintAfter: lint(resolved.after, { evidence: filing.evidence, now }),
  };
  sendJson(request.res, 201, body);
};

// --- Reading -----------------------------------------------------------------------------------

/** `GET /api/suggestions?status=&journeyId=`: newest first, with the table's rev. */
const listSuggestions: Handler = ({ context, res, query }) => {
  const status = statusFilter(query);
  const journeyId = query.get('journeyId') ?? '';
  // The rev first: if another process writes in between, the list is newer than the rev and
  // the client only refetches once more, rather than missing the write.
  const rev = context.store.suggestionsRev();
  const suggestions = context.store.listSuggestions({
    ...(status === undefined ? {} : { status }),
    ...(journeyId === '' ? {} : { journeyId }),
  });
  const body: SuggestionListResponse = { rev, suggestions };
  sendJson(res, 200, body);
};

/** `GET /api/suggestions/:id`, or `404 NOT_FOUND`. */
const getSuggestion: Handler = (request) => {
  const id = param(request, 'id');
  const suggestion = request.context.store.getSuggestion(id);
  if (suggestion === undefined) {
    throw new HttpError(
      404,
      'NOT_FOUND',
      `There is no suggestion with the id ${id}. Check the id and try again.`,
    );
  }
  const body: SuggestionResponse = { suggestion };
  sendJson(request.res, 200, body);
};

// --- Deciding, from the app only ---------------------------------------------------------------

/** `POST /api/suggestions/:id/accept` with `{ lines }`: applies those lines as the local user. */
const acceptSuggestion: Handler = async (request) => {
  requireApp(request);
  const lines = parseAcceptBody(await readJsonBody(request.req));
  const { store, live, now } = request.context;
  const result = store.acceptSuggestion(param(request, 'id'), lines, LOCAL_USER, now());
  if (!result.ok) {
    throw rejection(result);
  }
  live.sync();
  const body: AcceptSuggestionResponse = {
    suggestion: result.value.suggestion,
    writes: result.value.writes.map((write) => writeResponseOf(store, write)),
  };
  sendJson(request.res, 200, body);
};

/** `POST /api/suggestions/:id/reject`, with no body or `{}`: rejects it as the local user. */
const rejectSuggestion: Handler = async (request) => {
  requireApp(request);
  await readEmptyBody(request.req);
  const { store, live, now } = request.context;
  const result = store.rejectSuggestion(param(request, 'id'), LOCAL_USER, now());
  if (!result.ok) {
    throw rejection(result);
  }
  live.sync();
  const body: SuggestionResponse = { suggestion: result.value };
  sendJson(request.res, 200, body);
};

/** The suggestion handlers, for the route table. */
export const suggestionHandlers = {
  file: fileSuggestion,
  list: listSuggestions,
  get: getSuggestion,
  accept: acceptSuggestion,
  reject: rejectSuggestion,
} as const satisfies Record<string, Handler>;

import { describeCommands, LOCAL_USER, newId } from '@journeymapper/model';
import type {
  Actor,
  Branch,
  Command,
  DescribeNames,
  Id,
  WorkspaceState,
} from '@journeymapper/model';

import type { StoreResult } from '../store/index.js';
import {
  MAX_CLIENT_LENGTH,
  own,
  param,
  readEmptyBody,
  requireBranchApp,
  requireKeys,
  requireKnownImages,
} from './api.js';
import type { ApiRequest, Body, Handler } from './api.js';
import { readJsonBody } from './body.js';
import { HttpError, sendJson } from './respond.js';
import { visibleToLocalUser } from './visibility.js';

// The branch routes (BRANCH-CONTRACT 4, B48, B49, B53). A person saves the account of how work
// really goes in My step, and it becomes a `pending` branch. Claude structures it through the MCP
// server: `POST /api/branches/record` turns draft commands into a `draft` branch on the official
// version, and that is the one branch route a client without an `Origin` may call. Every other
// write (saving an account, adjusting by hand, undoing, saving privately, sharing, discarding) is
// the app's, so Claude can record a branch but never save, share or discard one. Every write
// touches the branches table only, never the draft or the log, and is announced to the live
// streams (a `branch` event) before the answer.
//
// Private means private: the local user sees their own branches in every status and other
// people's only once they are shared. A branch that is hidden answers as a branch that doesn't
// exist.

/** The statuses `GET /api/branches?status=` filters on. */
const STATUSES: readonly Branch['status'][] = [
  'pending',
  'draft',
  'private',
  'shared',
  'proposed',
  'merged',
  'declined',
];

export interface BranchListResponse {
  /** The branches' rev when the list was read: 0 when there are none. */
  rev: number;
  /** The branches the local user may see, newest first. */
  branches: Branch[];
}

export interface BranchResponse {
  branch: Branch;
}

/** `POST /api/branches`: the account a person saves in My step. */
export interface SaveAccountRequest {
  journeyId: Id;
  authorRole: string;
  text: string;
  stageId?: Id;
}

/** `POST /api/branches/record`: a branch that exists, or a new one with its journey and account. */
export type RecordBranchRequest =
  | { client: string; branchId: Id; commands: unknown[] }
  | {
      client: string;
      journeyId: Id;
      authorRole: string;
      account: { text: string; stageId?: Id };
      commands: unknown[];
    };

export interface RecordBranchResponse {
  branch: Branch;
  /** Each placeholder, with its `$`, and the id it got. */
  ids: Record<string, Id>;
  /** One readable line per command, in order. */
  lines: string[];
  /** Where the author reviews the branch in the app. */
  reviewUrl: string;
}

// --- Who sees what -----------------------------------------------------------------------------

function branchNotFound(id: Id): string {
  return `There is no branch with the id ${id}. Check the id and try again.`;
}

/**
 * Throws `422 NOT_FOUND` when the branch exists but is hidden from the local user, with the
 * words the store uses for a branch that doesn't exist, so a hidden branch can't be told from a
 * missing one. A missing branch is left to the store, which says the same.
 */
function requireVisible(request: ApiRequest, id: Id): void {
  const branch = request.context.store.getBranch(id);
  if (branch !== undefined && !visibleToLocalUser(branch)) {
    throw new HttpError(422, 'NOT_FOUND', branchNotFound(id));
  }
}

// --- Reading requests --------------------------------------------------------------------------

const SAVE_SHAPE =
  'Send { "journeyId": <a journey id>, "authorRole": <the role of the person whose account it ' +
  'is>, "text": <how the work really goes>, "stageId": <optional: the stage it is about> }.';

const RECORD_SHAPE =
  'Send { "client": <who is writing, 1 to 64 characters>, "branchId": <a pending or draft ' +
  'branch>, "commands": [<draft commands>] } to record a branch that exists, or { "client": ' +
  '<who is writing>, "journeyId": <a journey id>, "authorRole": <their role>, "account": ' +
  '{ "text": <how the work really goes>, "stageId": <optional stage id> }, "commands": ' +
  '[<draft commands>] } for a new one.';

const COMMANDS_SHAPE = 'Send { "commands": [<commands to add to the branch>] }.';

/** Throws `400` unless `body[key]` is text. */
function requireText(body: Body, key: string, what: string, shape: string): string {
  const value = body[key];
  if (typeof value !== 'string') {
    throw new HttpError(400, 'BAD_REQUEST', `${what} needs ${key} as text. ${shape}`);
  }
  return value;
}

/** Throws `400` unless `body.stageId` is missing or text. */
function optionalStageId(body: Body, what: string, shape: string): Id | undefined {
  const value = body.stageId;
  if (value !== undefined && typeof value !== 'string') {
    throw new HttpError(
      400,
      'BAD_REQUEST',
      `${what} needs stageId as a stage id, or left out. ${shape}`,
    );
  }
  return value;
}

/** Checks the body of `POST /api/branches`, or throws `400`. */
function parseSaveBody(value: unknown): SaveAccountRequest {
  const what = 'The request body';
  const body = requireKeys(value, ['journeyId', 'authorRole', 'text', 'stageId'], what, SAVE_SHAPE);
  const stageId = optionalStageId(body, what, SAVE_SHAPE);
  return {
    journeyId: requireText(body, 'journeyId', what, SAVE_SHAPE),
    authorRole: requireText(body, 'authorRole', what, SAVE_SHAPE),
    text: requireText(body, 'text', what, SAVE_SHAPE),
    ...(stageId === undefined ? {} : { stageId }),
  };
}

/** Checks the `commands` of a record or an adjustment is a list, or throws `400`. */
function requireCommandList(body: Body, what: string, shape: string): unknown[] {
  if (!Array.isArray(body.commands)) {
    throw new HttpError(400, 'BAD_REQUEST', `${what} needs commands as a list. ${shape}`);
  }
  return body.commands as unknown[];
}

/** Checks the client is 1 to 64 characters of text, or throws `400`. */
function requireClient(body: Body): string {
  const { client } = body;
  if (typeof client !== 'string' || client.length < 1 || client.length > MAX_CLIENT_LENGTH) {
    throw new HttpError(
      400,
      'BAD_REQUEST',
      `The request body needs a client of 1 to ${MAX_CLIENT_LENGTH} characters, such as ` +
        `"claude-code". ${RECORD_SHAPE}`,
    );
  }
  return client;
}

/** Checks the body of `POST /api/branches/record` (BRANCH-CONTRACT 4), or throws `400`. */
function parseRecordBody(value: unknown): RecordBranchRequest {
  const what = 'The request body';
  const body = requireKeys(
    value,
    ['client', 'branchId', 'journeyId', 'authorRole', 'account', 'commands'],
    what,
    RECORD_SHAPE,
  );
  const client = requireClient(body);

  if ('branchId' in body) {
    const extra = ['journeyId', 'authorRole', 'account'].filter((key) => key in body);
    if (extra.length > 0) {
      throw new HttpError(
        400,
        'BAD_REQUEST',
        `A body with a branchId records that branch, so it can't also have ${extra.join(', ')}. ` +
          RECORD_SHAPE,
      );
    }
    return {
      client,
      branchId: requireText(body, 'branchId', what, RECORD_SHAPE),
      commands: requireCommandList(body, what, RECORD_SHAPE),
    };
  }

  if (!('journeyId' in body)) {
    throw new HttpError(
      400,
      'BAD_REQUEST',
      `The request body needs a branchId or a journeyId. ${RECORD_SHAPE}`,
    );
  }
  const journeyId = requireText(body, 'journeyId', what, RECORD_SHAPE);
  const authorRole = requireText(body, 'authorRole', what, RECORD_SHAPE);
  const account = requireKeys(body.account, ['text', 'stageId'], 'account', RECORD_SHAPE);
  const text = requireText(account, 'text', 'account', RECORD_SHAPE);
  const stageId = optionalStageId(account, 'account', RECORD_SHAPE);
  return {
    client,
    journeyId,
    authorRole,
    account: { text, ...(stageId === undefined ? {} : { stageId }) },
    commands: requireCommandList(body, what, RECORD_SHAPE),
  };
}

/** Reads `status`: one of the seven, or missing or empty for every status. Else throws `400`. */
function statusFilter(query: URLSearchParams): Branch['status'] | undefined {
  const raw = query.get('status');
  if (raw === null || raw === '') {
    return undefined;
  }
  const status = STATUSES.find((candidate) => candidate === raw);
  if (status === undefined) {
    throw new HttpError(
      400,
      'BAD_REQUEST',
      `status must be ${STATUSES.slice(0, -1).join(', ')} or ${STATUSES.at(-1)}, not ` +
        `${JSON.stringify(raw)}. Leave it out to list every branch you may see.`,
    );
  }
  return status;
}

/** A store rejection: `409` for `WRONG_STATUS` and `NO_VERSION`, else `422`, with index, issues. */
function rejection(result: Extract<StoreResult<unknown>, { ok: false }>): HttpError {
  const { code, message } = result.error;
  const status = code === 'WRONG_STATUS' || code === 'NO_VERSION' ? 409 : 422;
  return new HttpError(status, code, message, { index: result.index, issues: result.issues });
}

/** The value of a successful store call, or the rejection as an `HttpError`. */
function unwrap<T>(result: StoreResult<T>): T {
  if (!result.ok) {
    throw rejection(result);
  }
  return result.value;
}

// --- Reading -----------------------------------------------------------------------------------

/** `GET /api/branches?journeyId=&status=`: the branches the local user may see, newest first. */
const listBranches: Handler = ({ context, res, query }) => {
  const status = statusFilter(query);
  const journeyId = query.get('journeyId') ?? '';
  // The rev first: if another process writes in between, the list is newer than the rev and
  // the client only refetches once more, rather than missing the write.
  const rev = context.store.branchesRev();
  const branches = context.store
    .listBranches({
      ...(status === undefined ? {} : { status }),
      ...(journeyId === '' ? {} : { journeyId }),
    })
    .filter(visibleToLocalUser);
  const body: BranchListResponse = { rev, branches };
  sendJson(res, 200, body);
};

/** `GET /api/branches/:id`, or `404 NOT_FOUND` for a branch that is missing or hidden. */
const getBranch: Handler = (request) => {
  const id = param(request, 'id');
  const branch = request.context.store.getBranch(id);
  if (branch === undefined || !visibleToLocalUser(branch)) {
    throw new HttpError(404, 'NOT_FOUND', branchNotFound(id));
  }
  const body: BranchResponse = { branch };
  sendJson(request.res, 200, body);
};

// --- Recording, Claude's write -----------------------------------------------------------------

/** The names a branch's summary lines need that aren't in a snapshot (as filing a suggestion). */
function namesFor(state: WorkspaceState, journeyId: Id): DescribeNames {
  const journey = own(state.journeys, journeyId);
  return {
    metrics: Object.fromEntries(
      Object.values(journey?.records.metrics ?? {}).map((metric) => [metric.id, metric.name]),
    ),
    journeys: Object.fromEntries(
      Object.values(state.journeys).map((other) => [
        other.draft.journey.id,
        other.draft.journey.name,
      ]),
    ),
  };
}

/** Where the person reviews the branch: this server, as the client addressed it, at My step. */
function reviewUrlOf(request: ApiRequest, id: Id): string {
  // The host check has already limited `Host` to loopback at this port.
  const host = request.req.headers.host ?? `127.0.0.1:${request.context.port}`;
  return `http://${host.toLowerCase()}/my-step?branch=${id}`;
}

/**
 * `POST /api/branches/record`: resolves Claude's draft commands against the branch's official
 * version and stores them as a `draft` branch, with a readable line for each command and the link
 * where the author reviews it. The actor is the assistant, for freshness; the branch stays the
 * local user's. Open to any client: it never saves, shares or discards.
 */
const recordBranch: Handler = async (request) => {
  const input = parseRecordBody(await readJsonBody(request.req));
  const { store, live, now } = request.context;
  if ('branchId' in input) {
    requireVisible(request, input.branchId);
  }
  requireKnownImages(store, input.commands);
  const { client, ...recorded } = input;
  const actor: Actor = { kind: 'assistant', client };
  const { branch, ids } = unwrap(store.recordBranch(recorded, actor, now(), newId));
  live.sync();

  const version = store.getVersion(branch.baseVersionId);
  if (version === undefined) {
    throw new Error(`The recorded branch ${branch.id} has no base version.`);
  }
  const body: RecordBranchResponse = {
    branch,
    ids,
    lines: describeCommands(
      version.snapshot,
      branch.commands,
      namesFor(store.state(), branch.journeyId),
    ),
    reviewUrl: reviewUrlOf(request, branch.id),
  };
  sendJson(request.res, 200, body);
};

// --- Changing a branch, from the app only ------------------------------------------------------

/** `POST /api/branches`: saves an account from My step as a pending branch, as the local user. */
const saveAccount: Handler = async (request) => {
  requireBranchApp(request);
  const input = parseSaveBody(await readJsonBody(request.req));
  const { store, live, now } = request.context;
  const branch = unwrap(store.saveAccount(input, LOCAL_USER, now(), newId()));
  live.sync();
  const body: BranchResponse = { branch };
  sendJson(request.res, 201, body);
};

/** `POST /api/branches/:id/commands` with `{ commands }`: adjusts the author's branch by hand. */
const appendCommands: Handler = async (request) => {
  requireBranchApp(request);
  const body = requireKeys(
    await readJsonBody(request.req),
    ['commands'],
    'The request body',
    COMMANDS_SHAPE,
  );
  const commands = requireCommandList(body, 'The request body', COMMANDS_SHAPE) as Command[];
  const id = param(request, 'id');
  requireVisible(request, id);
  const { store, live } = request.context;
  requireKnownImages(store, commands);
  const branch = unwrap(store.appendBranchCommands(id, commands, LOCAL_USER));
  live.sync();
  const answer: BranchResponse = { branch };
  sendJson(request.res, 200, answer);
};

/** `POST /api/branches/:id/undo`: removes the last command of the author's branch. */
const undoCommand: Handler = async (request) => {
  requireBranchApp(request);
  await readEmptyBody(request.req, 'Undoing a branch change');
  const id = param(request, 'id');
  requireVisible(request, id);
  const { store, live } = request.context;
  const branch = unwrap(store.undoBranchCommand(id, LOCAL_USER));
  live.sync();
  const body: BranchResponse = { branch };
  sendJson(request.res, 200, body);
};

/** The handler that moves the author's branch to `status`: `/save` and `/share`. */
function moveTo(status: 'private' | 'shared', what: string): Handler {
  return async (request) => {
    requireBranchApp(request);
    await readEmptyBody(request.req, what);
    const id = param(request, 'id');
    requireVisible(request, id);
    const { store, live } = request.context;
    const branch = unwrap(store.setBranchStatus(id, status, LOCAL_USER));
    live.sync();
    const body: BranchResponse = { branch };
    sendJson(request.res, 200, body);
  };
}

/** `POST /api/branches/:id/discard`: deletes the author's pending, draft or private branch. */
const discardBranch: Handler = async (request) => {
  requireBranchApp(request);
  await readEmptyBody(request.req, 'Discarding a branch');
  const id = param(request, 'id');
  requireVisible(request, id);
  const { store, live } = request.context;
  unwrap(store.discardBranch(id, LOCAL_USER));
  live.sync();
  sendJson(request.res, 200, {});
};

/** The branch handlers, for the route table. */
export const branchHandlers = {
  list: listBranches,
  get: getBranch,
  saveAccount,
  record: recordBranch,
  appendCommands,
  undo: undoCommand,
  save: moveTo('private', 'Saving a branch privately'),
  share: moveTo('shared', 'Sharing a branch'),
  discard: discardBranch,
} as const satisfies Record<string, Handler>;

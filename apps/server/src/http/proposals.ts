import { LOCAL_USER, newId } from '@journeymapper/model';
import type { Actor, Decision, Id, Investigation, Proposal, Version } from '@journeymapper/model';

import type { DecideInput, FileProposalInput, ProposalPatch } from '../store/index.js';
import {
  isObject,
  optionalText,
  param,
  requireClientName,
  requireDecisionApp,
  requireKeys,
  requireKnownImages,
  requireList,
  requireText,
  serverUrl,
  unwrapFlow,
  writeResponseOf,
} from './api.js';
import type { ApiRequest, Body, Handler, WriteResponse } from './api.js';
import { readJsonBody } from './body.js';
import { HttpError, sendJson } from './respond.js';
import { visibleToLocalUser } from './visibility.js';

// The proposal and decision routes (DECISION-CONTRACT 4.1, 4.2, B56, B57, B63). Claude files a
// proposal through the MCP server: draft commands against the journey's official version, with the
// shared branches they answer as the source, and `POST /api/proposals` is the one proposal route a
// client without an `Origin` may call. A person files a proposal of their own in the app, to
// release the draft. Every other write (editing a proposal, deciding it) is the app's, so Claude
// can file a proposal but never edit or decide one. Filing and editing touch the proposals table
// and a `branches` source's branch statuses only; only a merge writes the log, and every write is
// announced to the live streams before the answer.
//
// The branches a proposal names must be visible to the local user, and a hidden one answers as a
// branch that doesn't exist, as in `branches.ts`.

export interface FileProposalResponse {
  proposal: Proposal;
  /** Each placeholder, with its `$`, and the id it got; empty for a person's proposal. */
  ids: Record<string, Id>;
  /** One readable line per command, in order; empty for a person's proposal. */
  lines: string[];
  /** Where a person reviews and decides on the proposal in the app. */
  reviewUrl: string;
}

export interface ProposalResponse {
  proposal: Proposal;
}

export interface EditProposalResponse {
  proposal: Proposal;
  /** Every line removed, ascending: the ones asked for and the ones that needed them. */
  removed: number[];
}

/** What a decision touched: the proposal it closed, and what a merge or an investigation made. */
export interface DecisionResponse {
  decision: Decision;
  proposal: Proposal;
  /** The version a merge released. */
  version?: Version;
  /** The investigation an `investigate` decision opened. */
  investigation?: Investigation;
}

export interface DecideProposalResponse extends DecisionResponse {
  /** The log entries a merge wrote, in seq order; empty for a decline or an investigation. */
  writes: WriteResponse[];
}

// --- Reading requests --------------------------------------------------------------------------

const CLAUDE_FILE_SHAPE =
  'Send { "client": <who is writing, 1 to 64 characters>, "journeyId": <a journey id>, "title": ' +
  '<what the proposal changes, at most 120 characters>, "rationale": <why, and what it rests on>, ' +
  '"source": { "kind": "branches", "branchIds": [<shared branch ids>] } or { "kind": ' +
  '"assistant" } (the default), "commands": [<draft commands against the official version>], ' +
  '"evidenceIds": [<optional: ids of evidence of this journey>] }.';

const APP_FILE_SHAPE =
  'Send { "journeyId": <a journey id>, "title": <what the proposal changes>, "rationale": <why> } ' +
  'to propose releasing the draft.';

const EDIT_SHAPE =
  'Send { "title": <a new title>, "rationale": <a new rationale>, "removeLines": [<the 0-based ' +
  'position of each line to remove>] }, with at least one of them.';

const DECIDE_SHAPE =
  'Send { "outcome": "merge", "rationale": <why you decided this>, "loop": <"single", "double" or ' +
  '"triple">, "note": <optional: a few words about the version> } to merge, { "outcome": ' +
  '"decline", "rationale", "loop" } to decline, or { "outcome": "investigate", "rationale", ' +
  '"loop", "investigation": { "hypothesis": <what you think is happening>, "ownerRole": <who ' +
  'leads it, by role>, "dueAt": <optional: an ISO 8601 datetime>, "elementId": <optional: the ' +
  'step it is about> } } to investigate.';

const OUTCOMES: readonly Decision['outcome'][] = ['merge', 'decline', 'investigate'];

/** The body keys each outcome takes besides `outcome`, `rationale` and `loop`. */
const OUTCOME_KEYS: Record<Decision['outcome'], readonly string[]> = {
  merge: ['note'],
  decline: [],
  investigate: ['investigation'],
};

/** Checks the `source` of Claude's proposal: `assistant` when left out, never a person. */
function parseSource(value: unknown): FileProposalInput['source'] {
  if (value === undefined) {
    return { kind: 'assistant' };
  }
  if (isObject(value) && value.kind === 'person') {
    throw new HttpError(
      400,
      'BAD_REQUEST',
      "A proposal from Claude can't have a person as its source: a person files their own in the " +
        `app. ${CLAUDE_FILE_SHAPE}`,
    );
  }
  const source = requireKeys(value, ['kind', 'branchIds'], 'source', CLAUDE_FILE_SHAPE);
  if (source.kind === 'assistant') {
    requireKeys(source, ['kind'], 'source', CLAUDE_FILE_SHAPE);
    return { kind: 'assistant' };
  }
  if (source.kind === 'branches') {
    // The store checks each branch, and says which one is wrong.
    const branchIds = requireList(source, 'branchIds', 'source', CLAUDE_FILE_SHAPE) as Id[];
    return { kind: 'branches', branchIds };
  }
  throw new HttpError(
    400,
    'BAD_REQUEST',
    `source.kind must be "branches" or "assistant", not ${JSON.stringify(source.kind)}. ` +
      CLAUDE_FILE_SHAPE,
  );
}

/** Checks the body of Claude's `POST /api/proposals` (DECISION-CONTRACT 4.2), or throws `400`. */
function parseClaudeFile(body: Body): { actor: Actor; input: FileProposalInput } {
  const what = 'The request body';
  requireKeys(
    body,
    ['client', 'journeyId', 'title', 'rationale', 'source', 'commands', 'evidenceIds'],
    what,
    CLAUDE_FILE_SHAPE,
  );
  const client = requireClientName(body, CLAUDE_FILE_SHAPE);
  const evidenceIds =
    body.evidenceIds === undefined
      ? []
      : (requireList(body, 'evidenceIds', what, CLAUDE_FILE_SHAPE) as Id[]);
  return {
    actor: { kind: 'assistant', client },
    input: {
      journeyId: requireText(body, 'journeyId', what, CLAUDE_FILE_SHAPE),
      title: requireText(body, 'title', what, CLAUDE_FILE_SHAPE),
      rationale: requireText(body, 'rationale', what, CLAUDE_FILE_SHAPE),
      source: parseSource(body.source),
      commands: requireList(body, 'commands', what, CLAUDE_FILE_SHAPE),
      evidenceIds,
    },
  };
}

/** Checks the body of the app's `POST /api/proposals`, or throws `400`. */
function parseAppFile(value: unknown): FileProposalInput {
  const what = 'The request body';
  const body = requireKeys(value, ['journeyId', 'title', 'rationale'], what, APP_FILE_SHAPE);
  return {
    journeyId: requireText(body, 'journeyId', what, APP_FILE_SHAPE),
    title: requireText(body, 'title', what, APP_FILE_SHAPE),
    rationale: requireText(body, 'rationale', what, APP_FILE_SHAPE),
    source: { kind: 'person' },
    commands: [],
    evidenceIds: [],
  };
}

/** Checks the body of `POST /api/proposals/:id/edit`, or throws `400`. The store checks the rest. */
function parseEditBody(value: unknown): ProposalPatch {
  const what = 'The request body';
  const body = requireKeys(value, ['title', 'rationale', 'removeLines'], what, EDIT_SHAPE);
  const title = optionalText(body, 'title', what, EDIT_SHAPE);
  const rationale = optionalText(body, 'rationale', what, EDIT_SHAPE);
  const removeLines =
    body.removeLines === undefined
      ? undefined
      : (requireList(body, 'removeLines', what, EDIT_SHAPE) as number[]);
  return {
    ...(title === undefined ? {} : { title }),
    ...(rationale === undefined ? {} : { rationale }),
    ...(removeLines === undefined ? {} : { removeLines }),
  };
}

/** Checks the body of `POST /api/proposals/:id/decide` (DECISION-CONTRACT 3.2), or throws `400`. */
function parseDecideBody(value: unknown): DecideInput {
  const what = 'The request body';
  const body = requireKeys(
    value,
    ['outcome', 'rationale', 'loop', 'note', 'investigation'],
    what,
    DECIDE_SHAPE,
  );
  const outcome = OUTCOMES.find((candidate) => candidate === body.outcome);
  if (outcome === undefined) {
    throw new HttpError(
      400,
      'BAD_REQUEST',
      `The request body needs outcome as "merge", "decline" or "investigate". ${DECIDE_SHAPE}`,
    );
  }
  const stray = ['note', 'investigation'].filter(
    (key) => key in body && !OUTCOME_KEYS[outcome].includes(key),
  );
  if (stray.length > 0) {
    throw new HttpError(
      400,
      'BAD_REQUEST',
      `A body with the outcome "${outcome}" can't also have ${stray.join(', ')}. ${DECIDE_SHAPE}`,
    );
  }
  const rationale = requireText(body, 'rationale', what, DECIDE_SHAPE);
  // The store says which loops there are, for text that isn't one of them.
  const loop = requireText(body, 'loop', what, DECIDE_SHAPE) as Decision['loop'];

  if (outcome === 'decline') {
    return { outcome, rationale, loop };
  }
  if (outcome === 'merge') {
    const note = optionalText(body, 'note', what, DECIDE_SHAPE);
    return { outcome, rationale, loop, ...(note === undefined ? {} : { note }) };
  }
  const asked = requireKeys(
    body.investigation,
    ['hypothesis', 'ownerRole', 'dueAt', 'elementId'],
    'investigation',
    DECIDE_SHAPE,
  );
  const dueAt = optionalText(asked, 'dueAt', 'investigation', DECIDE_SHAPE);
  const elementId = optionalText(asked, 'elementId', 'investigation', DECIDE_SHAPE);
  return {
    outcome,
    rationale,
    loop,
    investigation: {
      hypothesis: requireText(asked, 'hypothesis', 'investigation', DECIDE_SHAPE),
      ownerRole: requireText(asked, 'ownerRole', 'investigation', DECIDE_SHAPE),
      ...(dueAt === undefined ? {} : { dueAt }),
      ...(elementId === undefined ? {} : { elementId }),
    },
  };
}

// --- Who sees what -----------------------------------------------------------------------------

function branchNotFound(id: Id): string {
  return `There is no branch with the id ${id}. Check the id and try again.`;
}

/**
 * Throws `422 NOT_FOUND` when a branch the proposal names exists but is hidden from the local
 * user, with the words the store uses for a branch that doesn't exist, so a hidden branch can't be
 * told from a missing one. A missing branch is left to the store, which says the same.
 */
function requireVisibleBranches(request: ApiRequest, source: FileProposalInput['source']): void {
  if (source.kind !== 'branches') {
    return;
  }
  for (const id of source.branchIds) {
    const branch = typeof id === 'string' ? request.context.store.getBranch(id) : undefined;
    if (branch !== undefined && !visibleToLocalUser(branch)) {
      throw new HttpError(422, 'NOT_FOUND', branchNotFound(id));
    }
  }
}

// --- Filing ------------------------------------------------------------------------------------

/**
 * `POST /api/proposals`: a body with a `client` is Claude's, against the official version, with
 * branches or no one as the source; a body without one is the app's, a person's proposal to release
 * the draft, and needs the app's `Origin`. Which of the two it is shows only in the body, so the
 * body is read first.
 */
const fileProposal: Handler = async (request) => {
  const body = await readJsonBody(request.req);
  if (!isObject(body)) {
    throw new HttpError(
      400,
      'BAD_REQUEST',
      `The request body isn't an object. ${CLAUDE_FILE_SHAPE} A person's proposal in the app is: ` +
        APP_FILE_SHAPE,
    );
  }
  let actor: Actor = LOCAL_USER;
  let input: FileProposalInput;
  if ('client' in body) {
    ({ actor, input } = parseClaudeFile(body));
    requireVisibleBranches(request, input.source);
  } else {
    requireDecisionApp(request);
    input = parseAppFile(body);
  }
  const { store, live, now } = request.context;
  requireKnownImages(store, input.commands);
  const filed = unwrapFlow(store.fileProposal(input, actor, now(), newId));
  live.sync();
  const answer: FileProposalResponse = {
    proposal: filed.proposal,
    ids: filed.ids,
    lines: filed.lines,
    reviewUrl: `${serverUrl(request)}/?proposal=${filed.proposal.id}`,
  };
  sendJson(request.res, 201, answer);
};

// --- Reading -----------------------------------------------------------------------------------

/** `GET /api/proposals/:id`, or `404 NOT_FOUND`. */
const getProposal: Handler = (request) => {
  const id = param(request, 'id');
  const proposal = request.context.store.getProposal(id);
  if (proposal === undefined) {
    throw new HttpError(
      404,
      'NOT_FOUND',
      `There is no proposal with the id ${id}. Check the id and try again.`,
    );
  }
  const body: ProposalResponse = { proposal };
  sendJson(request.res, 200, body);
};

/** `GET /api/decisions/:id`: the decision with its proposal, and what it made, or `404`. */
const getDecision: Handler = (request) => {
  const id = param(request, 'id');
  const { store } = request.context;
  const decision = store.getDecision(id);
  if (decision === undefined) {
    throw new HttpError(
      404,
      'NOT_FOUND',
      `There is no decision with the id ${id}. Check the id and try again.`,
    );
  }
  // A decision is only ever written with its proposal, and neither is removed.
  const proposal = store.getProposal(decision.proposalId);
  if (proposal === undefined) {
    throw new Error(`The decision ${id} has no proposal.`);
  }
  const version =
    decision.versionId === undefined ? undefined : store.getVersion(decision.versionId);
  const investigation =
    decision.investigationId === undefined
      ? undefined
      : store.getInvestigation(decision.investigationId);
  const body: DecisionResponse = {
    decision,
    proposal,
    ...(version === undefined ? {} : { version }),
    ...(investigation === undefined ? {} : { investigation }),
  };
  sendJson(request.res, 200, body);
};

// --- Changing and deciding, from the app only --------------------------------------------------

/** `POST /api/proposals/:id/edit`: changes an open proposal's title or rationale, or removes lines. */
const editProposal: Handler = async (request) => {
  requireDecisionApp(request);
  const patch = parseEditBody(await readJsonBody(request.req));
  const { store, live, now } = request.context;
  const edited = unwrapFlow(store.editProposal(param(request, 'id'), patch, now()));
  live.sync();
  const body: EditProposalResponse = { proposal: edited.proposal, removed: edited.removed };
  sendJson(request.res, 200, body);
};

/**
 * `POST /api/proposals/:id/decide`: merges, declines or investigates, as the local user. A merge
 * writes two log entries and the branches, and every write is announced before the answer, which
 * lists the entries.
 */
const decideProposal: Handler = async (request) => {
  requireDecisionApp(request);
  const input = parseDecideBody(await readJsonBody(request.req));
  const { store, live, now } = request.context;
  const decided = unwrapFlow(
    store.decideProposal(param(request, 'id'), input, LOCAL_USER, now(), newId),
  );
  live.sync();
  const body: DecideProposalResponse = {
    decision: decided.decision,
    proposal: decided.proposal,
    ...(decided.version === undefined ? {} : { version: decided.version }),
    ...(decided.investigation === undefined ? {} : { investigation: decided.investigation }),
    writes: decided.writes.map((write) => writeResponseOf(store, write)),
  };
  sendJson(request.res, 200, body);
};

/** The proposal and decision handlers, for the route table. */
export const proposalHandlers = {
  file: fileProposal,
  get: getProposal,
  edit: editProposal,
  decide: decideProposal,
  getDecision,
} as const satisfies Record<string, Handler>;

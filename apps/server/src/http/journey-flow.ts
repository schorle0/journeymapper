import { boardData, computeGaps, newId, officialVersion } from '@journeymapper/model';
import type {
  Actor,
  BoardData,
  BoardNarrative,
  Evidence,
  GapLabel,
  Id,
} from '@journeymapper/model';

import type { BlueprintStore } from '../store/index.js';
import {
  gapBranches,
  own,
  param,
  readEmptyBody,
  requireApp,
  requireClientName,
  requireKeys,
  requireList,
  requireText,
  unwrapFlow,
  writeResponseOf,
} from './api.js';
import type { ApiRequest, Handler, WriteResponse } from './api.js';
import { readJsonBody } from './body.js';
import { HttpError, sendJson } from './respond.js';
import { visibleToLocalUser } from './visibility.js';

// The routes that hang off a journey in the decision flow (DECISION-CONTRACT 4.1, 4.3, B62, B63):
// Claude's evidence, its board summary and its gap labels, the app's removal of the summary, and
// the board. These are the three things Claude writes directly, each marked as its own: evidence
// (D22, at most `quantitative`) as an ordinary record entry in the log, the summary and the labels
// in their own tables. Removing the summary is the app's, so it needs the app's `Origin`. Every
// write is announced to the live streams before the answer.

/** The most characters of the summary and the source of a piece of evidence (contract 4.3). */
export const MAX_EVIDENCE_SUMMARY_LENGTH = 2_000;
export const MAX_EVIDENCE_SOURCE_LENGTH = 500;

/** The strengths Claude may give: up to `quantitative` (the spec's limit, D22). */
const CLAUDE_STRENGTHS: readonly Evidence['strength'][] = [
  'assumption',
  'anecdote',
  'qualitative',
  'quantitative',
];

export interface AddEvidenceResponse {
  evidence: Evidence;
  /** The one log entry the evidence made. */
  write: WriteResponse;
}

export interface NarrativeResponse {
  narrative: BoardNarrative;
}

export interface GapLabelsResponse {
  /** The journey's labels, by gap id, after this write. */
  labels: GapLabel[];
}

export interface BoardResponse {
  board: BoardData;
}

// --- Reading requests --------------------------------------------------------------------------

const EVIDENCE_SHAPE =
  'Send { "client": <who is writing, 1 to 64 characters>, "attachedTo": <the id of a step, stage, ' +
  'gap, proposal, decision or investigation of the journey>, "strength": <"assumption", ' +
  '"anecdote", "qualitative" or "quantitative">, "summary": <what the evidence shows, at most ' +
  '2,000 characters>, "source": <where it comes from, at most 500 characters> }.';

const NARRATIVE_SHAPE =
  'Send { "client": <who is writing, 1 to 64 characters>, "text": <the summary for leaders, 1 to ' +
  '4,000 characters> }.';

const LABELS_SHAPE =
  'Send { "client": <who is writing, 1 to 64 characters>, "labels": [{ "gapId": <the id of a gap ' +
  'of the journey>, "label": <a short label, at most 60 characters> }] }.';

/** Checks the labels are a list of `{ gapId, label }`, or throws `400`. The store checks the rest. */
function parseLabels(body: Record<string, unknown>): { gapId: Id; label: string }[] {
  return requireList(body, 'labels', 'The request body', LABELS_SHAPE).map((item, index) => {
    const what = `labels[${index}]`;
    const pair = requireKeys(item, ['gapId', 'label'], what, LABELS_SHAPE);
    return {
      gapId: requireText(pair, 'gapId', what, LABELS_SHAPE),
      label: requireText(pair, 'label', what, LABELS_SHAPE),
    };
  });
}

// --- Evidence ----------------------------------------------------------------------------------

/**
 * The text of a piece of evidence as it is saved: trimmed, not blank and within its limit, which
 * is counted after trimming (contract 2.1). Throws `422 INVALID_COMMAND` with the store's words
 * for text that is too long or blank.
 */
function evidenceText(value: string, name: string, max: number, blank: string): string {
  const trimmed = value.trim();
  if (trimmed === '') {
    throw new HttpError(422, 'INVALID_COMMAND', `The ${name} is blank. ${blank}`);
  }
  if (trimmed.length > max) {
    throw new HttpError(
      422,
      'INVALID_COMMAND',
      `The ${name} has ${trimmed.length.toLocaleString('en-GB')} characters, and the most is ` +
        `${max.toLocaleString('en-GB')}. Shorten it, then send it again.`,
    );
  }
  return trimmed;
}

/** Checks the strength is one Claude may give, or throws `422 INVALID_COMMAND`. */
function claudeStrength(value: string): Evidence['strength'] {
  if (value === 'tested') {
    throw new HttpError(
      422,
      'INVALID_COMMAND',
      'Claude can add evidence up to quantitative. Tested evidence comes from a person.',
    );
  }
  const strength = CLAUDE_STRENGTHS.find((candidate) => candidate === value);
  if (strength === undefined) {
    throw new HttpError(
      422,
      'INVALID_COMMAND',
      `The strength ${JSON.stringify(value)} isn't one Claude can give. Choose assumption, ` +
        'anecdote, qualitative or quantitative.',
    );
  }
  return strength;
}

/**
 * Whether evidence may attach to `id` in the journey (contract 4.3): a step or stage of its draft
 * or official version, a gap of the journey now, or a proposal, decision or investigation of it.
 */
function canAttach(store: BlueprintStore, journeyId: Id, id: Id): boolean {
  const state = store.state();
  const journey = own(state.journeys, journeyId);
  if (journey === undefined) {
    return false;
  }
  const official = officialVersion(state, journeyId);
  const snapshots = official === undefined ? [journey.draft] : [journey.draft, official.snapshot];
  if (
    snapshots.some(
      (snapshot) =>
        own(snapshot.elements, id) !== undefined || own(snapshot.stages, id) !== undefined,
    )
  ) {
    return true;
  }
  if (official !== undefined) {
    // The gaps the store works out when it labels them or opens an investigation on one.
    const { inputs } = gapBranches(store, state, journeyId, official);
    if (computeGaps(official, inputs).some((gap) => gap.id === id)) {
      return true;
    }
  }
  return (
    store.getProposal(id)?.journeyId === journeyId ||
    store.listDecisions({ journeyId }).some((decision) => decision.id === id) ||
    store.getInvestigation(id)?.journeyId === journeyId
  );
}

/**
 * `POST /api/journeys/:journeyId/evidence` (contract 4.3): writes Claude's evidence as one `addEvidence`
 * entry in the log, by the assistant, never changing a draft or a version. Open to any client.
 */
const addEvidence: Handler = async (request) => {
  const what = 'The request body';
  const body = requireKeys(
    await readJsonBody(request.req),
    ['client', 'attachedTo', 'strength', 'summary', 'source'],
    what,
    EVIDENCE_SHAPE,
  );
  const client = requireClientName(body, EVIDENCE_SHAPE);
  const attachedTo = requireText(body, 'attachedTo', what, EVIDENCE_SHAPE);
  const strength = claudeStrength(requireText(body, 'strength', what, EVIDENCE_SHAPE));
  const summary = evidenceText(
    requireText(body, 'summary', what, EVIDENCE_SHAPE),
    'summary',
    MAX_EVIDENCE_SUMMARY_LENGTH,
    'Say what the evidence shows, then send it again.',
  );
  const source = evidenceText(
    requireText(body, 'source', what, EVIDENCE_SHAPE),
    'source',
    MAX_EVIDENCE_SOURCE_LENGTH,
    'Say where the evidence comes from, for example "Ward audit, March".',
  );

  const journeyId = param(request, 'journeyId');
  const { store, live, now } = request.context;
  const journey = own(store.state().journeys, journeyId);
  if (journey === undefined) {
    throw new HttpError(
      422,
      'NOT_FOUND',
      `There is no journey with the id ${journeyId}. Check the id and try again.`,
    );
  }
  if (!canAttach(store, journeyId, attachedTo)) {
    throw new HttpError(
      422,
      'NOT_FOUND',
      `There is nothing with the id ${attachedTo} in "${journey.draft.journey.name}" that ` +
        'evidence can attach to.',
    );
  }

  const actor: Actor = { kind: 'assistant', client };
  const at = now();
  const evidence: Evidence = {
    id: newId(),
    attachedTo,
    strength,
    summary,
    source,
    addedBy: actor,
    addedAt: at,
  };
  const written = unwrapFlow(
    store.execute(journeyId, [{ type: 'addEvidence', evidence }], actor, at),
  );
  live.sync();
  const answer: AddEvidenceResponse = { evidence, write: writeResponseOf(store, written) };
  sendJson(request.res, 201, answer);
};

// --- The board summary and the gap labels ------------------------------------------------------

/** `POST /api/journeys/:journeyId/narrative` with `{ client, text }`: writes Claude's summary. */
const setNarrative: Handler = async (request) => {
  const what = 'The request body';
  const body = requireKeys(
    await readJsonBody(request.req),
    ['client', 'text'],
    what,
    NARRATIVE_SHAPE,
  );
  const client = requireClientName(body, NARRATIVE_SHAPE);
  const text = requireText(body, 'text', what, NARRATIVE_SHAPE);
  const { store, live, now } = request.context;
  const author: Actor = { kind: 'assistant', client };
  const narrative = unwrapFlow(
    store.setNarrative(param(request, 'journeyId'), text, author, now()),
  );
  live.sync();
  const answer: NarrativeResponse = { narrative };
  sendJson(request.res, 200, answer);
};

/** `POST /api/journeys/:journeyId/narrative/clear`: removes the summary. Only the app may. */
const clearNarrative: Handler = async (request) => {
  requireApp(request, 'The board summary is removed in the app.');
  await readEmptyBody(request.req, 'Removing the board summary');
  const { store, live } = request.context;
  unwrapFlow(store.clearNarrative(param(request, 'journeyId')));
  live.sync();
  sendJson(request.res, 200, {});
};

/** `POST /api/journeys/:journeyId/gap-labels` with `{ client, labels }`: writes Claude's labels. */
const labelGaps: Handler = async (request) => {
  const body = requireKeys(
    await readJsonBody(request.req),
    ['client', 'labels'],
    'The request body',
    LABELS_SHAPE,
  );
  const client = requireClientName(body, LABELS_SHAPE);
  const labels = parseLabels(body);
  const { store, live, now } = request.context;
  const author: Actor = { kind: 'assistant', client };
  const written = unwrapFlow(store.labelGaps(param(request, 'journeyId'), labels, author, now()));
  live.sync();
  const answer: GapLabelsResponse = { labels: written };
  sendJson(request.res, 200, answer);
};

// --- The board ---------------------------------------------------------------------------------

/**
 * `GET /api/journeys/:journeyId/board`: `boardData` over the workspace, the branches the local
 * user may see, the whole decision flow and the journey's summary and labels. `422 NOT_FOUND` for
 * a journey that doesn't exist.
 */
const getBoard: Handler = (request: ApiRequest) => {
  const journeyId = param(request, 'journeyId');
  const { store } = request.context;
  const built = boardData({
    state: store.state(),
    journeyId,
    branches: store.listBranches().filter(visibleToLocalUser),
    proposals: store.listProposals(),
    decisions: store.listDecisions(),
    investigations: store.listInvestigations(),
    narrative: store.getNarrative(journeyId) ?? null,
    labels: store.listGapLabels(journeyId),
  });
  if (!built.ok) {
    throw new HttpError(422, built.error.code, built.error.message);
  }
  const answer: BoardResponse = { board: built.board };
  sendJson(request.res, 200, answer);
};

/** The handlers of the journey's decision-flow routes, for the route table. */
export const journeyFlowHandlers = {
  evidence: addEvidence,
  narrative: setNarrative,
  clearNarrative,
  gapLabels: labelGaps,
  board: getBoard,
} as const satisfies Record<string, Handler>;

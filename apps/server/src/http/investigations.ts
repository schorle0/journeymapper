import { newId } from '@journeymapper/model';
import type { Investigation } from '@journeymapper/model';

import type { InvestigationInput } from '../store/index.js';
import {
  optionalText,
  param,
  requireDecisionApp,
  requireKeys,
  requireText,
  unwrapFlow,
} from './api.js';
import type { Handler } from './api.js';
import { readJsonBody } from './body.js';
import { sendJson } from './respond.js';

// The investigation routes (DECISION-CONTRACT 4.1, 3.2, B56, B63). An investigation comes from a
// gap or an element, or from a decision that asks for one, and moves from open to reporting to
// closed. Opening one and moving it are the app's: both need the app's `Origin`, so Claude can
// read investigations but never open or move one. Every write touches the investigations table
// only and is announced to the live streams (a `flow` event) before the answer. A decision that
// investigates opens its investigation with the decision, in `proposals.ts`.

export interface InvestigationResponse {
  investigation: Investigation;
}

// --- Reading requests --------------------------------------------------------------------------

const OPEN_SHAPE =
  'Send { "journeyId": <a journey id>, "gapId": <optional: a gap of the journey>, "elementId": ' +
  '<optional: a step of the journey>, "hypothesis": <what you think is happening>, "ownerRole": ' +
  '<who leads it, by role>, "dueAt": <optional: an ISO 8601 datetime> }, with a gapId, an ' +
  'elementId or both.';

const STATUS_SHAPE = 'Send { "status": <"open", "reporting" or "closed"> }.';

/** Checks the body of `POST /api/investigations`, or throws `400`. The store checks the rest. */
function parseOpenBody(value: unknown): InvestigationInput {
  const what = 'The request body';
  const body = requireKeys(
    value,
    ['journeyId', 'gapId', 'elementId', 'hypothesis', 'ownerRole', 'dueAt'],
    what,
    OPEN_SHAPE,
  );
  const gapId = optionalText(body, 'gapId', what, OPEN_SHAPE);
  const elementId = optionalText(body, 'elementId', what, OPEN_SHAPE);
  const dueAt = optionalText(body, 'dueAt', what, OPEN_SHAPE);
  return {
    journeyId: requireText(body, 'journeyId', what, OPEN_SHAPE),
    ...(gapId === undefined ? {} : { gapId }),
    ...(elementId === undefined ? {} : { elementId }),
    hypothesis: requireText(body, 'hypothesis', what, OPEN_SHAPE),
    ownerRole: requireText(body, 'ownerRole', what, OPEN_SHAPE),
    ...(dueAt === undefined ? {} : { dueAt }),
  };
}

/** Checks the body of `POST /api/investigations/:id/status` is `{ status }`, or throws `400`. */
function parseStatusBody(value: unknown): Investigation['status'] {
  const body = requireKeys(value, ['status'], 'The request body', STATUS_SHAPE);
  // The store says which statuses there are, for text that isn't one of them.
  return requireText(body, 'status', 'The request body', STATUS_SHAPE) as Investigation['status'];
}

// --- Opening and moving, from the app only -----------------------------------------------------

/** `POST /api/investigations`: opens an investigation from a gap, an element or both. */
const openInvestigation: Handler = async (request) => {
  requireDecisionApp(request);
  const input = parseOpenBody(await readJsonBody(request.req));
  const { store, live, now } = request.context;
  const investigation = unwrapFlow(store.openInvestigation(input, now(), newId()));
  live.sync();
  const body: InvestigationResponse = { investigation };
  sendJson(request.res, 201, body);
};

/** `POST /api/investigations/:id/status` with `{ status }`: moves an investigation that isn't closed. */
const setStatus: Handler = async (request) => {
  requireDecisionApp(request);
  const status = parseStatusBody(await readJsonBody(request.req));
  const { store, live } = request.context;
  const investigation = unwrapFlow(store.setInvestigationStatus(param(request, 'id'), status));
  live.sync();
  const body: InvestigationResponse = { investigation };
  sendJson(request.res, 200, body);
};

/** The investigation handlers, for the route table. */
export const investigationHandlers = {
  open: openInvestigation,
  setStatus,
} as const satisfies Record<string, Handler>;

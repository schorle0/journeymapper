import { branchSnapshot, computeGaps, describeGaps, officialVersion } from '@journeymapper/model';
import type { GapInput, GapView, Id } from '@journeymapper/model';

import { own, param } from './api.js';
import type { Handler } from './api.js';
import { HttpError, sendJson } from './respond.js';

// The gaps route (BRANCH-CONTRACT 4, 2.6, B50). A gap is a place where the shared branches say
// reality differs from the official version. Gaps are computed on every request from the shared
// branches on the journey's official version, never stored, so they can't drift from the
// branches behind them. Any client may read them.

export interface GapsResponse {
  /** The official version's id, or null when the journey has none. */
  versionId: Id | null;
  /** Most branches first; empty without an official version. */
  gaps: GapView[];
}

/** `GET /api/journeys/:journeyId/gaps`, or `404 NOT_FOUND` for a journey that doesn't exist. */
const listGaps: Handler = (request) => {
  const journeyId = param(request, 'journeyId');
  const { store } = request.context;
  const state = store.state();
  if (own(state.journeys, journeyId) === undefined) {
    throw new HttpError(
      404,
      'NOT_FOUND',
      `There is no journey with the id ${journeyId}. Check the id and try again.`,
    );
  }
  const official = officialVersion(state, journeyId);
  if (official === undefined) {
    const none: GapsResponse = { versionId: null, gaps: [] };
    sendJson(request.res, 200, none);
    return;
  }

  const shared = store
    .listBranches({ journeyId, status: 'shared' })
    .filter((branch) => branch.baseVersionId === official.id);
  const inputs = shared.flatMap((branch): GapInput[] => {
    const built = branchSnapshot(state, branch);
    // The store only keeps branches whose commands apply to their version, so none is left out.
    return built.ok ? [{ branch, base: built.base, after: built.snapshot }] : [];
  });
  const body: GapsResponse = {
    versionId: official.id,
    gaps: describeGaps(official, computeGaps(official, inputs), shared, inputs),
  };
  sendJson(request.res, 200, body);
};

/** The gaps handler, for the route table. */
export const gapHandlers = { list: listGaps } as const satisfies Record<string, Handler>;

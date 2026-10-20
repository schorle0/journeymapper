import type {
  BoardNarrative,
  Decision,
  GapLabel,
  Investigation,
  Proposal,
} from '@journeymapper/model';

import type { Handler } from './api.js';
import { sendJson } from './respond.js';

// The decision flow route (DECISION-CONTRACT 4.1, B56). The app reads the whole flow, or one
// journey's, in one request and refetches it when the `flow` live event says the rev has moved on.
// Any client may read it; nothing in it is private, since proposals only name branches that are
// shared.

export interface FlowResponse {
  /** The flow's rev when it was read: 0 when nothing in it was ever written. */
  rev: number;
  /** Newest first, as the store lists them. */
  proposals: Proposal[];
  decisions: Decision[];
  investigations: Investigation[];
  narratives: BoardNarrative[];
  gapLabels: GapLabel[];
}

/** `GET /api/flow?journeyId=`: the decision flow, narrowed to one journey when `journeyId` is given. */
const getFlow: Handler = ({ context, res, query }) => {
  const journeyId = query.get('journeyId') ?? '';
  const { store } = context;
  const filter = journeyId === '' ? {} : { journeyId };
  // The rev first: if another process writes in between, the lists are newer than the rev and
  // the client only refetches once more, rather than missing the write.
  const rev = store.flowRev();
  const body: FlowResponse = {
    rev,
    proposals: store.listProposals(filter),
    decisions: store.listDecisions(filter),
    investigations: store.listInvestigations(filter),
    narratives: store
      .listNarratives()
      .filter((narrative) => journeyId === '' || narrative.journeyId === journeyId),
    gapLabels: store.listGapLabels(journeyId === '' ? undefined : journeyId),
  };
  sendJson(res, 200, body);
};

/** The flow handler, for the route table. */
export const flowHandlers = { list: getFlow } as const satisfies Record<string, Handler>;
